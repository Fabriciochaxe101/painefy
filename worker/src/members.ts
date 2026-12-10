import type { SupabaseClient } from "@supabase/supabase-js";
import type { Client, GuildMember, PartialGuildMember, User } from "discord.js";
import { workerCaches } from "./cache.js";
import { emitEvent } from "./events.js";
import {
  getRemainingMemberMonitoringSlots,
  reserveMonitoringSlotsInCache,
} from "./quota.js";

export interface DiscordMemberInput {
  externalUserId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

const BATCH_SIZE = 200;

export function normalizeGuildMember(
  member: GuildMember | PartialGuildMember,
  nowIso = new Date().toISOString()
): DiscordMemberInput {
  const user = member.user;
  return {
    externalUserId: user.id,
    username: user.username,
    displayName: member.displayName || user.globalName || user.username,
    avatarUrl: user.displayAvatarURL({ size: 128 }),
    firstSeenAt: member.joinedAt?.toISOString() ?? nowIso,
    lastSeenAt: nowIso,
  };
}

export function normalizeMessageAuthor(
  user: User,
  member: GuildMember | null,
  createdAtIso: string
): DiscordMemberInput {
  return {
    externalUserId: user.id,
    username: user.username,
    displayName: member?.displayName ?? user.globalName ?? user.username,
    avatarUrl: user.displayAvatarURL({ size: 128 }),
    firstSeenAt: createdAtIso,
    lastSeenAt: createdAtIso,
  };
}

/**
 * Cria ou atualiza um único membro em `people` e `identities`.
 * Reutilizado por ingest.ts, syncGuildMembers (fallback) e listeners GuildMemberAdd/Update.
 */
export async function upsertDiscordIdentity(
  admin: SupabaseClient,
  community: { id: string; workspace_id: string },
  input: DiscordMemberInput
): Promise<string | null> {
  const cacheKey = `${community.id}:${input.externalUserId}`;
  const nowMs = Date.now();
  const cached = workerCaches.identities.get(cacheKey, nowMs);

  if (
    cached &&
    cached.username === input.username &&
    cached.displayName === input.displayName &&
    cached.avatarUrl === input.avatarUrl &&
    nowMs - cached.lastSyncedAtMs < 5 * 60_000
  ) {
    return cached.identityId;
  }

  let existingId = cached?.identityId ?? null;
  let existingPersonId = cached?.personId ?? null;

  if (!existingId || !existingPersonId) {
    const { data: existingIdentity } = await admin
      .from("identities")
      .select("id, person_id")
      .eq("community_id", community.id)
      .eq("external_user_id", input.externalUserId)
      .maybeSingle();

    if (existingIdentity) {
      existingId = existingIdentity.id;
      existingPersonId = existingIdentity.person_id;
    }
  }

  if (existingId && existingPersonId) {
    const profileChanged =
      !cached ||
      cached.username !== input.username ||
      cached.displayName !== input.displayName ||
      cached.avatarUrl !== input.avatarUrl;

    const updates: Array<PromiseLike<{ error: { message: string } | null }>> = [
      admin
        .from("identities")
        .update({
          username: input.username,
          avatar_url: input.avatarUrl,
          last_seen_at: input.lastSeenAt,
        })
        .eq("id", existingId),
    ];

    if (profileChanged) {
      updates.push(
        admin
          .from("people")
          .update({
            display_name: input.displayName,
            avatar_url: input.avatarUrl,
          })
          .eq("id", existingPersonId)
      );
    }

    const results = await Promise.all(updates);
    if (results[0]?.error) {
      console.warn(
        `[Worker] Falha ao atualizar identidade ${input.externalUserId}:`,
        results[0].error.message
      );
    }
    if (results[1]?.error) {
      console.warn(
        `[Worker] Falha ao atualizar pessoa ${existingPersonId}:`,
        results[1].error.message
      );
    }

    workerCaches.identities.set(cacheKey, {
      identityId: existingId,
      personId: existingPersonId,
      username: input.username,
      displayName: input.displayName,
      avatarUrl: input.avatarUrl,
      lastSyncedAtMs: nowMs,
    });

    return existingId;
  }

  // Verifica capacidade contratada sem expulsar nem modificar o servidor Discord
  const remainingSlots = await getRemainingMemberMonitoringSlots(
    admin,
    community.workspace_id
  );
  if (remainingSlots <= 0) {
    return null;
  }

  const { data: person, error: personError } = await admin
    .from("people")
    .insert({
      workspace_id: community.workspace_id,
      display_name: input.displayName,
      avatar_url: input.avatarUrl,
      notes: "",
      tags: [],
    })
    .select("id")
    .single();

  if (personError || !person) {
    console.error(
      `[Worker] Erro ao criar pessoa para ${input.externalUserId}:`,
      personError?.message
    );
    return null;
  }

  const { data: newIdentity, error: identityError } = await admin
    .from("identities")
    .upsert(
      {
        person_id: person.id,
        community_id: community.id,
        platform: "discord",
        external_user_id: input.externalUserId,
        username: input.username,
        avatar_url: input.avatarUrl,
        first_seen_at: input.firstSeenAt,
        last_seen_at: input.lastSeenAt,
      },
      { onConflict: "community_id,external_user_id" }
    )
    .select("id")
    .single();

  if (identityError || !newIdentity) {
    console.error(
      `[Worker] Erro ao criar identidade para ${input.externalUserId}:`,
      identityError?.message
    );
    return null;
  }

  reserveMonitoringSlotsInCache(community.workspace_id, 1);

  return newIdentity.id;
}

async function syncMemberBatch(
  admin: SupabaseClient,
  community: { id: string; workspace_id: string },
  batch: DiscordMemberInput[]
): Promise<number> {
  const userIds = batch.map((m) => m.externalUserId);

  const { data: existingRows, error: fetchErr } = await admin
    .from("identities")
    .select("id, person_id, external_user_id")
    .eq("community_id", community.id)
    .in("external_user_id", userIds);

  if (fetchErr) {
    throw new Error(fetchErr.message);
  }

  const existingByExternalId = new Map<
    string,
    { id: string; person_id: string }
  >();
  for (const row of existingRows ?? []) {
    existingByExternalId.set(row.external_user_id, {
      id: row.id,
      person_id: row.person_id,
    });
  }

  const toUpdate = batch.filter((m) =>
    existingByExternalId.has(m.externalUserId)
  );
  const toInsert = batch.filter(
    (m) => !existingByExternalId.has(m.externalUserId)
  );

  let synced = 0;

  // 1. Atualiza existentes (sem tocar em first_seen_at) tolerando falhas parciais
  if (toUpdate.length > 0) {
    const results = await Promise.allSettled(
      toUpdate.map(async (m) => {
        const ref = existingByExternalId.get(m.externalUserId)!;
        const [{ error: idErr }, { error: pErr }] = await Promise.all([
          admin
            .from("identities")
            .update({
              username: m.username,
              avatar_url: m.avatarUrl,
              last_seen_at: m.lastSeenAt,
            })
            .eq("id", ref.id),
          admin
            .from("people")
            .update({
              display_name: m.displayName,
              avatar_url: m.avatarUrl,
            })
            .eq("id", ref.person_id),
        ]);
        if (idErr) throw new Error(idErr.message);
        if (pErr) throw new Error(pErr.message);
      })
    );
    synced += results.filter((r) => r.status === "fulfilled").length;
  }

  // 2. Insere novos membros respeitando a capacidade restante de monitoramento do plano
  if (toInsert.length > 0) {
    const remainingSlots = await getRemainingMemberMonitoringSlots(
      admin,
      community.workspace_id
    );
    const allowedInserts =
      remainingSlots > 0 ? toInsert.slice(0, remainingSlots) : [];

    if (allowedInserts.length === 0) {
      return synced;
    }

    const { data: insertedPeople, error: peopleInsertErr } = await admin
      .from("people")
      .insert(
        allowedInserts.map((m) => ({
          workspace_id: community.workspace_id,
          display_name: m.displayName,
          avatar_url: m.avatarUrl,
          notes: "",
          tags: [],
        }))
      )
      .select("id");

    if (
      !peopleInsertErr &&
      insertedPeople &&
      insertedPeople.length === allowedInserts.length
    ) {
      const identityRows = allowedInserts.map((m, idx) => ({
        person_id: insertedPeople[idx].id,
        community_id: community.id,
        platform: "discord" as const,
        external_user_id: m.externalUserId,
        username: m.username,
        avatar_url: m.avatarUrl,
        first_seen_at: m.firstSeenAt,
        last_seen_at: m.lastSeenAt,
      }));

      const { error: idUpsertErr } = await admin
        .from("identities")
        .upsert(identityRows, { onConflict: "community_id,external_user_id" });

      if (!idUpsertErr) {
        reserveMonitoringSlotsInCache(
          community.workspace_id,
          allowedInserts.length
        );
        synced += allowedInserts.length;
      } else {
        const fallbackResults = await Promise.allSettled(
          allowedInserts.map((m) => upsertDiscordIdentity(admin, community, m))
        );
        synced += fallbackResults.filter(
          (r) => r.status === "fulfilled" && r.value !== null
        ).length;
      }
    } else {
      const fallbackResults = await Promise.allSettled(
        allowedInserts.map((m) => upsertDiscordIdentity(admin, community, m))
      );
      synced += fallbackResults.filter(
        (r) => r.status === "fulfilled" && r.value !== null
      ).length;
    }
  }

  return synced;
}

/**
 * Sincroniza todos os membros humanos de um servidor Discord em páginas REST (1000 por página)
 * e lotes de 200 no Supabase para não travar servidores grandes.
 */
export async function syncGuildMembers(
  admin: SupabaseClient,
  client: Client,
  guildId: string
): Promise<void> {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) {
    console.warn(`[Worker] Servidor ${guildId} não encontrado no cache do bot.`);
    return;
  }

  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("platform", "discord")
    .eq("external_id", guild.id)
    .maybeSingle();

  if (!community) {
    console.warn(
      `[Worker] Aviso: servidor "${guild.name}" (${guild.id}) não cadastrado em communities.`
    );
    return;
  }

  try {
    const nowIso = new Date().toISOString();
    let after: string | undefined = undefined;
    let syncedTotal = 0;

    while (true) {
      const page = await guild.members.list({
        limit: 1000,
        ...(after ? { after } : {}),
      });

      if (page.size === 0) break;

      const humans = Array.from(page.values())
        .filter((m) => !m.user.bot)
        .map((m) => normalizeGuildMember(m, nowIso));

      for (let i = 0; i < humans.length; i += BATCH_SIZE) {
        const batch = humans.slice(i, i + BATCH_SIZE);
        try {
          syncedTotal += await syncMemberBatch(admin, community, batch);
        } catch (batchErr) {
          console.warn(
            `[Worker] Erro parcial no lote de membros em ${guild.name}; tentando item a item:`,
            batchErr
          );
          const settled = await Promise.allSettled(
            batch.map((m) => upsertDiscordIdentity(admin, community, m))
          );
          syncedTotal += settled.filter(
            (r) => r.status === "fulfilled" && r.value !== null
          ).length;
        }
      }

      if (page.size < 1000) break;
      await admin
        .from("communities")
        .update({ members_total: syncedTotal })
        .eq("id", community.id);
      const lastKey = page.lastKey();
      if (!lastKey || lastKey === after) break;
      after = lastKey;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    await admin
      .from("communities")
      .update({
        members_synced_at: new Date().toISOString(),
        members_total: syncedTotal,
      })
      .eq("id", community.id);

    console.log(
      `[Worker] Membros sincronizados: ${syncedTotal} em ${guild.name}`
    );
  } catch (err) {
    console.error(
      `[Worker] Falha ao buscar membros de ${guild.name} (${guild.id}):`,
      err
    );
  }
}

export async function handleGuildMemberUpsert(
  admin: SupabaseClient,
  member: GuildMember | PartialGuildMember,
  eventType: "member.joined" | "member.updated"
): Promise<void> {
  if (member.user.bot) return;

  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("platform", "discord")
    .eq("external_id", member.guild.id)
    .maybeSingle();

  if (!community) {
    console.warn(
      `[Worker] Aviso: servidor "${member.guild.name}" (${member.guild.id}) não cadastrado em communities.`
    );
    return;
  }

  const normalized = normalizeGuildMember(member);
  const identityId = await upsertDiscordIdentity(admin, community, normalized);

  await emitEvent(admin, {
    workspaceId: community.workspace_id,
    communityId: community.id,
    type: eventType,
    payload: {
      platform: "discord",
      identity_id: identityId,
      external_user_id: normalized.externalUserId,
      username: normalized.username,
      display_name: normalized.displayName,
      roles:
        "roles" in member && member.roles?.cache
          ? Array.from(member.roles.cache.keys())
          : [],
    },
  });
}

export async function handleGuildMemberRemove(
  admin: SupabaseClient,
  member: GuildMember | PartialGuildMember
): Promise<void> {
  if (member.user.bot) return;

  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("platform", "discord")
    .eq("external_id", member.guild.id)
    .maybeSingle();

  if (!community) {
    console.warn(
      `[Worker] Aviso: servidor "${member.guild.name}" (${member.guild.id}) não cadastrado em communities.`
    );
    return;
  }

  const { data: existingIdentity } = await admin
    .from("identities")
    .select("id, person_id")
    .eq("community_id", community.id)
    .eq("external_user_id", member.user.id)
    .maybeSingle();

  await emitEvent(admin, {
    workspaceId: community.workspace_id,
    communityId: community.id,
    type: "member.left",
    payload: {
      platform: "discord",
      identity_id: existingIdentity?.id ?? null,
      person_id: existingIdentity?.person_id ?? null,
      external_user_id: member.user.id,
      username: member.user.username,
      display_name:
        member.displayName ?? member.user.globalName ?? member.user.username,
    },
  });
}
