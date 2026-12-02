import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { fetchDiscordGuildCategoryMeta } from "@/lib/adapters/discord-health";
import { InboxClient } from "@/components/inbox/InboxClient";
import type {
  CommunitySummaryStats,
  InboxChannelListItem,
} from "@/components/inbox/types";
import type { Channel, Community } from "@/lib/types/database";

export const dynamic = "force-dynamic";

export default async function InboxPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  const admin = createAdminClient();
  const { data: communities } = await admin
    .from("communities")
    .select("*")
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: true });

  const commList = (communities ?? []) as Community[];
  const communityIds = commList.map((c) => c.id);

  let channelList: Channel[] = [];
  if (communityIds.length > 0) {
    const { data: channels } = await admin
      .from("channels")
      .select("*")
      .in("community_id", communityIds)
      .order("name", { ascending: true });
    channelList = (channels ?? []) as Channel[];
  }

  // Sincroniza canais ao vivo do Discord usando o bot correto (oficial ou próprio) para remover canais apagados no servidor e preencher categorias
  const { resolveDiscordBotTokenForCommunity } = await import(
    "@/lib/discord/bot-token"
  );
  const discordHierarchyByCommunity = new Map<
    string,
    NonNullable<Awaited<ReturnType<typeof fetchDiscordGuildCategoryMeta>>>
  >();

  const discordComms = commList.filter((c) => c.platform === "discord");
  if (discordComms.length > 0) {
    await Promise.all(
      discordComms.map(async (c) => {
        const resolved = await resolveDiscordBotTokenForCommunity(
          admin,
          c.id,
          ctx.workspace.id
        );
        if (!resolved) return;
        const meta = await fetchDiscordGuildCategoryMeta(
          c.external_id,
          resolved.token
        );
        if (meta) discordHierarchyByCommunity.set(c.id, meta);
      })
    );

    const staleChannelIds: string[] = [];
    const existingExternalByComm = new Map<string, Set<string>>();

    for (const ch of channelList) {
      let set = existingExternalByComm.get(ch.community_id);
      if (!set) {
        set = new Set();
        existingExternalByComm.set(ch.community_id, set);
      }
      set.add(ch.external_id);
    }

    const missingRows: Array<{
      community_id: string;
      external_id: string;
      parent_id: string | null;
      parent_external_id: string | null;
      category_name: string | null;
      position: number | null;
      name: string;
      type: string;
    }> = [];

    for (const comm of discordComms) {
      const meta = discordHierarchyByCommunity.get(comm.id);
      if (!meta) continue;
      const existingExt = existingExternalByComm.get(comm.id) ?? new Set();

      for (const rawCh of meta.channels) {
        if (
          (rawCh.type === 0 ||
            rawCh.type === 5 ||
            rawCh.type === 15 ||
            rawCh.type === 16) &&
          !existingExt.has(rawCh.id)
        ) {
          const chMeta = meta.byExternalId.get(rawCh.id);
          missingRows.push({
            community_id: comm.id,
            external_id: rawCh.id,
            parent_id: rawCh.parent_id ?? null,
            parent_external_id: rawCh.parent_id ?? null,
            category_name: chMeta?.categoryName ?? null,
            position: chMeta?.position ?? null,
            name: rawCh.name,
            type:
              rawCh.type === 5
                ? "announcement"
                : rawCh.type === 15 || rawCh.type === 16
                  ? "forum"
                  : "text",
          });
        }
      }
    }

    if (missingRows.length > 0) {
      const { error: upsertErr } = await admin
        .from("channels")
        .upsert(missingRows, { onConflict: "community_id,external_id" });
      if (upsertErr && /category_name|position/i.test(upsertErr.message)) {
        await admin.from("channels").upsert(
          missingRows.map((row) => ({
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
      const { data: refreshedChannels } = await admin
        .from("channels")
        .select("*")
        .in("community_id", communityIds)
        .order("name", { ascending: true });
      if (refreshedChannels) {
        channelList = refreshedChannels as Channel[];
      }
    }

    channelList = channelList.filter((ch) => {
      const meta = discordHierarchyByCommunity.get(ch.community_id);
      if (!meta || ch.type === "thread") return true;
      const existsInGuild = meta.liveTextChannelIds.has(ch.external_id);
      if (!existsInGuild) staleChannelIds.push(ch.id);
      return existsInGuild;
    });

    if (staleChannelIds.length > 0) {
      await admin.from("channels").delete().in("id", staleChannelIds);
    }
  }

  const channelIds = channelList.map((c) => c.id);

  // Busca leituras salvas (tolera caso migration 0005 ainda não tenha rodado)
  const readMap = new Map<string, number>();
  if (channelIds.length > 0) {
    try {
      const { data: reads } = await admin
        .from("channel_reads")
        .select("channel_id, last_read_at")
        .eq("user_id", ctx.userId)
        .in("channel_id", channelIds);

      for (const r of reads ?? []) {
        readMap.set(r.channel_id, new Date(r.last_read_at).getTime());
      }
    } catch {
      // Ignora se tabela channel_reads ainda não existir
    }
  }

  // Últimas mensagens para prévia, ordenação por atividade e contagem de não lidas
  const lastMsgMap = new Map<
    string,
    { author: string; content: string; createdAt: string }
  >();
  const unreadMap = new Map<string, number>();

  if (channelIds.length > 0) {
    const { data: recentMsgs } = await admin
      .from("messages")
      .select(
        `
        channel_id,
        content,
        direction,
        created_at,
        identities ( username, people ( display_name ) )
      `
      )
      .in("channel_id", channelIds)
      .order("created_at", { ascending: false })
      .limit(500);

    for (const row of recentMsgs ?? []) {
      if (!lastMsgMap.has(row.channel_id)) {
        const idObj = row.identities as
          | {
              username?: string | null;
              people?:
                | { display_name?: string }
                | Array<{ display_name?: string }>
                | null;
            }
          | Array<{
              username?: string | null;
              people?:
                | { display_name?: string }
                | Array<{ display_name?: string }>
                | null;
            }>
          | null;

        const identity = Array.isArray(idObj) ? idObj[0] : idObj;
        const pRaw = identity?.people;
        const pName = Array.isArray(pRaw)
          ? pRaw[0]?.display_name
          : pRaw?.display_name;

        const author =
          row.direction === "out"
            ? "Você"
            : pName || identity?.username || "Membro";

        lastMsgMap.set(row.channel_id, {
          author,
          content: row.content,
          createdAt: row.created_at,
        });
      }

      if (row.direction === "in") {
        const lastReadMs = readMap.get(row.channel_id) ?? 0;
        const msgMs = new Date(row.created_at).getTime();
        if (msgMs > lastReadMs) {
          unreadMap.set(
            row.channel_id,
            (unreadMap.get(row.channel_id) ?? 0) + 1
          );
        }
      }
    }
  }

  const enrichedChannels: InboxChannelListItem[] = channelList
    .map((ch) => {
      const last = lastMsgMap.get(ch.id);
      const hierarchy = discordHierarchyByCommunity.get(ch.community_id);
      const directMeta = hierarchy?.byExternalId.get(ch.external_id);
      const parentId = ch.parent_external_id ?? ch.parent_id ?? null;
      const parentChannelMeta = parentId
        ? hierarchy?.byExternalId.get(parentId)
        : undefined;
      const parentCatMeta = parentId
        ? hierarchy?.categoryById.get(parentId)
        : undefined;

      const resolvedCategoryName =
        ch.category_name ??
        directMeta?.categoryName ??
        parentChannelMeta?.categoryName ??
        parentCatMeta?.name ??
        null;
      const resolvedCategoryPos =
        directMeta?.categoryPosition ??
        parentChannelMeta?.categoryPosition ??
        parentCatMeta?.position ??
        null;
      const resolvedPosition = ch.position ?? directMeta?.position ?? null;

      return {
        ...ch,
        category_name: resolvedCategoryName,
        position: resolvedPosition,
        categoryPosition: resolvedCategoryPos,
        lastMessageAuthor: last?.author ?? null,
        lastMessagePreview: last?.content ?? null,
        lastActivityAt: last?.createdAt ?? null,
        unreadCount: unreadMap.get(ch.id) ?? 0,
      };
    })
    .sort((a, b) => {
      const ta = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
      const tb = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
      if (tb !== ta) return tb - ta;
      const posA = a.position ?? Number.MAX_SAFE_INTEGER;
      const posB = b.position ?? Number.MAX_SAFE_INTEGER;
      if (posA !== posB) return posA - posB;
      return a.name.localeCompare(b.name, "pt-BR");
    });

  // Estatísticas para o resumo do canal no painel direito
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startIso = startOfToday.toISOString();

  const communityStats: CommunitySummaryStats[] = await Promise.all(
    commList.map(async (c) => {
      const [{ count: memberCount }, { count: messagesToday }] =
        await Promise.all([
          admin
            .from("identities")
            .select("id", { count: "exact", head: true })
            .eq("community_id", c.id),
          admin
            .from("messages")
            .select("id", { count: "exact", head: true })
            .eq("community_id", c.id)
            .gte("created_at", startIso),
        ]);

      return {
        communityId: c.id,
        memberCount: memberCount ?? 0,
        messagesToday: messagesToday ?? 0,
      };
    })
  );

  return (
    <InboxClient
      userId={ctx.userId}
      workspaceId={ctx.workspace.id}
      communities={commList}
      initialChannels={enrichedChannels}
      communityStats={communityStats}
    />
  );
}
