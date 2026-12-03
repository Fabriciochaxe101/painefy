import type { SupabaseClient } from "@supabase/supabase-js";
import type { HealthIssue } from "@/lib/types/database";
import { dispatchWorkspaceNotification } from "@/lib/notifications/server";

const REQUIRED_DISCORD_PERMS = [
  { flag: BigInt(1024), name: "Ver canais" },
  { flag: BigInt(2048), name: "Enviar mensagens e criar postagens" },
  { flag: BigInt(65536), name: "Ver histórico de mensagens" },
  { flag: BigInt(8192), name: "Gerenciar mensagens" },
  { flag: BigInt(2), name: "Expulsar, aprovar e rejeitar membros" },
  { flag: BigInt(4), name: "Banir membros" },
  { flag: BigInt(1099511627776), name: "Membros de castigo" },
  { flag: BigInt(268435456), name: "Gerenciar cargos" },
  { flag: BigInt(1), name: "Criar convite" },
] as const;

const ADMINISTRATOR_BIT = BigInt(8);

/**
 * Calcula as permissões efetivas e hierarquia de cargos do bot no Discord via REST API.
 */
export async function checkDiscordBotHealthRest(
  guildId: string,
  botToken: string,
  admin?: SupabaseClient,
  communityId?: string
): Promise<HealthIssue[]> {
  const issues: HealthIssue[] = [];

  try {
    const meRes = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bot ${botToken}` },
      cache: "no-store",
    });
    if (!meRes.ok) {
      if (meRes.status === 401 && admin && communityId) {
        const { data: comm } = await admin
          .from("communities")
          .select("workspace_id, name")
          .eq("id", communityId)
          .maybeSingle();
        if (comm) {
          await dispatchWorkspaceNotification(admin, {
            workspaceId: comm.workspace_id,
            communityId,
            type: "token_invalid",
            severity: "critical",
            title: `Token do bot Discord inválido (${comm.name})`,
            body: "A API do Discord recusou a autenticação (HTTP 401). Atualize DISCORD_BOT_TOKEN no servidor/worker.",
            dedupKey: `discord-token-invalid-${communityId}`,
          });
        }
      }
      issues.push({
        code: "discord_auth_failed",
        severity: "critical",
        message: "Não foi possível autenticar o bot Discord com o token atual.",
        fixHint: "Confira DISCORD_BOT_TOKEN nas variáveis de ambiente do servidor e do worker.",
      });
      return issues;
    }

    const me = (await meRes.json()) as { id: string };

    const [memberRes, rolesRes] = await Promise.all([
      fetch(
        `https://discord.com/api/v10/guilds/${guildId}/members/${me.id}`,
        {
          headers: { Authorization: `Bot ${botToken}` },
          cache: "no-store",
        }
      ),
      fetch(`https://discord.com/api/v10/guilds/${guildId}/roles`, {
        headers: { Authorization: `Bot ${botToken}` },
        cache: "no-store",
      }),
    ]);

    if (!memberRes.ok || !rolesRes.ok) {
      issues.push({
        code: "discord_guild_unreachable",
        severity: "critical",
        message: "O bot não está presente ou não tem acesso a este servidor Discord.",
        fixHint: "Reenvie o convite oficial do bot pela aba Comunidades.",
      });
      return issues;
    }

    const member = (await memberRes.json()) as { roles?: string[] };
    const roles = (await rolesRes.json()) as Array<{
      id: string;
      name: string;
      position: number;
      managed?: boolean;
      permissions: string;
    }>;

    const memberRoleIds = new Set(member.roles ?? []);
    memberRoleIds.add(guildId);

    let effectivePerms = BigInt(0);
    let highestBotPos = 0;

    for (const r of roles) {
      if (memberRoleIds.has(r.id)) {
        effectivePerms |= BigInt(r.permissions);
        if (r.position > highestBotPos) {
          highestBotPos = r.position;
        }
      }
    }

    const isAdmin = (effectivePerms & ADMINISTRATOR_BIT) === ADMINISTRATOR_BIT;
    if (!isAdmin) {
      const missing = REQUIRED_DISCORD_PERMS.filter(
        (p) => (effectivePerms & p.flag) !== p.flag
      ).map((p) => p.name);

      if (missing.length > 0) {
        issues.push({
          code: "discord_missing_permissions",
          severity:
            missing.includes("Ver canais") ||
            missing.includes("Enviar mensagens e criar postagens")
              ? "critical"
              : "warning",
          message: `Permissões ausentes no servidor Discord: ${missing.join(", ")}.`,
          fixHint:
            "Acesse Configurações do Servidor → Cargos no Discord, selecione o cargo do bot e ative as permissões pendentes.",
        });
      }
    }

    // Verifica hierarquia de cargos (se o cargo do bot está acima dos cargos gerenciados por automações e inbound hooks)
    if (admin && communityId) {
      const { data: commRow } = await admin
        .from("communities")
        .select("workspace_id")
        .eq("id", communityId)
        .maybeSingle();

      const managedRoles = new Map<string, string>();
      if (commRow?.workspace_id) {
        const [{ data: automations }, { data: hooks }] = await Promise.all([
          admin
            .from("automations")
            .select("name, community_id, actions")
            .eq("workspace_id", commRow.workspace_id)
            .eq("enabled", true),
          admin
            .from("inbound_hooks")
            .select("name, action")
            .eq("workspace_id", commRow.workspace_id)
            .eq("enabled", true),
        ]);

        for (const auto of automations ?? []) {
          if (auto.community_id && auto.community_id !== communityId) continue;
          const actions = Array.isArray(auto.actions)
            ? (auto.actions as Array<{ type?: string; role_id?: string }>)
            : [];
          for (const act of actions) {
            if (
              (act.type === "add_role" || act.type === "remove_role") &&
              typeof act.role_id === "string" &&
              act.role_id.trim()
            ) {
              if (!managedRoles.has(act.role_id.trim())) {
                managedRoles.set(act.role_id.trim(), `automação "${auto.name}"`);
              }
            }
          }
        }

        for (const hook of hooks ?? []) {
          const act = hook.action as
            | { type?: string; community_id?: string; role_id?: string }
            | null;
          if (!act) continue;
          if (act.community_id && act.community_id !== communityId) continue;
          if (
            (act.type === "add_role" || act.type === "remove_role") &&
            typeof act.role_id === "string" &&
            act.role_id.trim()
          ) {
            if (!managedRoles.has(act.role_id.trim())) {
              managedRoles.set(act.role_id.trim(), `hook "${hook.name}"`);
            }
          }
        }
      }

      const blockedRoles: string[] = [];
      for (const [roleId, sourceLabel] of managedRoles.entries()) {
        const targetRole = roles.find((r) => r.id === roleId);
        if (targetRole && targetRole.position >= highestBotPos) {
          blockedRoles.push(`${targetRole.name} (${sourceLabel})`);
        }
      }

      if (blockedRoles.length > 0) {
        issues.push({
          code: "role_hierarchy",
          severity: "critical",
          message: `O cargo do bot está abaixo dos cargos que precisa gerenciar: ${blockedRoles.join(", ")}.`,
          fixHint:
            "Em Configurações do Servidor → Cargos no Discord, arraste o cargo do bot para cima dos cargos usados em automações e hooks.",
        });
      }
    }
  } catch {
    // Falha transitória de rede não bloqueia sincronização
  }

  return issues;
}

export interface DiscordGuildChannelRaw {
  id: string;
  name: string;
  type: number;
  parent_id?: string | null;
  position?: number;
}

export interface DiscordChannelHierarchyMeta {
  categoryName: string | null;
  categoryPosition: number | null;
  position: number | null;
  parentId: string | null;
}

export function buildDiscordChannelHierarchyMap(
  discordChannels: DiscordGuildChannelRaw[]
): {
  categoryById: Map<string, { name: string; position: number }>;
  byExternalId: Map<string, DiscordChannelHierarchyMeta>;
} {
  const categoryById = new Map<string, { name: string; position: number }>();
  for (const c of discordChannels) {
    if (c.type === 4) {
      categoryById.set(c.id, {
        name: c.name,
        position: typeof c.position === "number" ? c.position : 0,
      });
    }
  }

  const byExternalId = new Map<string, DiscordChannelHierarchyMeta>();
  for (const c of discordChannels) {
    if (c.type === 4) continue;
    const cat = c.parent_id ? categoryById.get(c.parent_id) : undefined;
    byExternalId.set(c.id, {
      parentId: c.parent_id ?? null,
      categoryName: cat?.name ?? null,
      categoryPosition: cat?.position ?? null,
      position: typeof c.position === "number" ? c.position : null,
    });
  }

  return { categoryById, byExternalId };
}

export async function fetchDiscordGuildCategoryMeta(
  guildId: string,
  botToken: string
): Promise<
  | (ReturnType<typeof buildDiscordChannelHierarchyMap> & {
      liveTextChannelIds: Set<string>;
      channels: DiscordGuildChannelRaw[];
    })
  | null
> {
  try {
    const res = await fetch(
      `https://discord.com/api/v10/guilds/${guildId}/channels`,
      {
        headers: { Authorization: `Bot ${botToken}` },
        cache: "no-store",
        signal: AbortSignal.timeout(2500),
      }
    );
    if (!res.ok) return null;
    const raw = (await res.json()) as DiscordGuildChannelRaw[];
    const liveTextChannelIds = new Set<string>();
    for (const c of raw) {
      if (c.type === 0 || c.type === 5 || c.type === 15 || c.type === 16) {
        liveTextChannelIds.add(c.id);
      }
    }
    return {
      ...buildDiscordChannelHierarchyMap(raw),
      liveTextChannelIds,
      channels: raw,
    };
  } catch {
    return null;
  }
}

async function pruneDeletedDiscordChannels(
  admin: SupabaseClient,
  communityId: string,
  liveTextChannelIds: Set<string>,
  liveThreadIds: Set<string> | null
): Promise<void> {
  const { data: existing } = await admin
    .from("channels")
    .select("id, external_id, type")
    .eq("community_id", communityId);

  if (!existing || existing.length === 0) return;

  const staleIds = existing
    .filter((row) => {
      if (row.type === "thread") {
        return liveThreadIds !== null && !liveThreadIds.has(row.external_id);
      }
      return !liveTextChannelIds.has(row.external_id);
    })
    .map((row) => row.id as string);

  if (staleIds.length > 0) {
    await admin.from("channels").delete().in("id", staleIds);
  }
}

/**
 * Sincroniza canais (texto, anúncio, fórum e threads ativas) + permissões/hierarquia do bot via REST.
 */
export async function syncDiscordChannelsAndHealthRest(
  admin: SupabaseClient,
  communityId: string,
  guildId: string,
  botToken: string
): Promise<{ healthIssues: HealthIssue[] }> {
  const [channelsRes, activeThreadsRes, healthIssues] = await Promise.all([
    fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
      headers: { Authorization: `Bot ${botToken}` },
      cache: "no-store",
    }),
    fetch(`https://discord.com/api/v10/guilds/${guildId}/threads/active`, {
      headers: { Authorization: `Bot ${botToken}` },
      cache: "no-store",
    }),
    checkDiscordBotHealthRest(guildId, botToken, admin, communityId),
  ]);

  const channelRows: Array<{
    community_id: string;
    external_id: string;
    parent_id: string | null;
    parent_external_id: string | null;
    category_name: string | null;
    position: number | null;
    name: string;
    type: string;
  }> = [];

  let hierarchy = {
    categoryById: new Map<string, { name: string; position: number }>(),
    byExternalId: new Map<string, DiscordChannelHierarchyMeta>(),
  };
  const liveTextChannelIds = new Set<string>();
  let liveThreadIds: Set<string> | null = null;

  if (channelsRes.ok) {
    const discordChannels = (await channelsRes.json()) as DiscordGuildChannelRaw[];
    hierarchy = buildDiscordChannelHierarchyMap(discordChannels);

    for (const c of discordChannels) {
      if (c.type === 0 || c.type === 5 || c.type === 15 || c.type === 16) {
        liveTextChannelIds.add(c.id);
        const meta = hierarchy.byExternalId.get(c.id);
        channelRows.push({
          community_id: communityId,
          external_id: c.id,
          parent_id: c.parent_id ?? null,
          parent_external_id: c.parent_id ?? null,
          category_name: meta?.categoryName ?? null,
          position: meta?.position ?? null,
          name: c.name,
          type:
            c.type === 5
              ? "announcement"
              : c.type === 15 || c.type === 16
                ? "forum"
                : "text",
        });
      }
    }
  }

  if (activeThreadsRes.ok) {
    liveThreadIds = new Set<string>();
    const threadsJson = (await activeThreadsRes.json()) as {
      threads?: Array<{ id: string; name: string; parent_id?: string | null }>;
    };
    for (const th of threadsJson.threads ?? []) {
      liveThreadIds.add(th.id);
      const parentMeta = th.parent_id
        ? hierarchy.byExternalId.get(th.parent_id)
        : undefined;
      channelRows.push({
        community_id: communityId,
        external_id: th.id,
        parent_id: th.parent_id ?? null,
        parent_external_id: th.parent_id ?? null,
        category_name: parentMeta?.categoryName ?? null,
        position: null,
        name: th.name,
        type: "thread",
      });
    }
  }

  if (channelRows.length > 0) {
    const { error: upsertErr } = await admin
      .from("channels")
      .upsert(channelRows, { onConflict: "community_id,external_id" });

    if (upsertErr && /category_name|position/i.test(upsertErr.message)) {
      await admin.from("channels").upsert(
        channelRows.map((row) => ({
          community_id: row.community_id,
          external_id: row.external_id,
          parent_id: row.parent_id,
          parent_external_id: row.parent_external_id,
          name: row.name,
          type: row.type,
        })),
        { onConflict: "community_id,external_id" }
      );
    }
  }

  if (channelsRes.ok) {
    await pruneDeletedDiscordChannels(
      admin,
      communityId,
      liveTextChannelIds,
      liveThreadIds
    );
  }

  const nowIso = new Date().toISOString();
  const hasCritical = healthIssues.some((i) => i.severity === "critical");

  await admin
    .from("communities")
    .update({
      health_issues: healthIssues,
      last_health_check_at: nowIso,
      ...(hasCritical ? {} : { bot_offline_since: null }),
    })
    .eq("id", communityId);

  return { healthIssues };
}
