import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { sortInboxChannels } from "@/lib/inbox/reconcile";
import type { InboxChannelListItem } from "@/components/inbox/types";
import type { Channel } from "@/lib/types/database";

const querySchema = z
  .object({
    channelId: z.string().uuid().optional(),
    before: z.string().datetime().optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
    syncSidebar: z.enum(["0", "1"]).optional().default("0"),
  })
  .refine((v) => Boolean(v.channelId) || v.syncSidebar === "1", {
    message: "Informe channelId ou syncSidebar=1.",
  });

const MESSAGE_SELECT = `
  id,
  community_id,
  channel_id,
  identity_id,
  external_message_id,
  content,
  attachments,
  embeds,
  direction,
  reply_to,
  created_at,
  edited_at,
  deleted_at,
  identities (
    id,
    person_id,
    platform,
    external_user_id,
    username,
    avatar_url,
    first_seen_at,
    last_seen_at,
    people ( id, display_name, avatar_url, notes, tags )
  )
`;

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const parsed = querySchema.safeParse({
    channelId: searchParams.get("channelId") || undefined,
    before: searchParams.get("before") || undefined,
    limit: searchParams.get("limit") || undefined,
    syncSidebar: searchParams.get("syncSidebar") || undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Parâmetros inválidos." },
      { status: 400 }
    );
  }

  const { channelId, before, limit, syncSidebar } = parsed.data;
  const admin = createAdminClient();

  let workspaceId: string | undefined;
  let channelExists = false;

  if (channelId) {
    const { data: channel } = await admin
      .from("channels")
      .select("id, community_id, communities!inner(workspace_id)")
      .eq("id", channelId)
      .maybeSingle();

    if (channel) {
      channelExists = true;
      const commRaw = channel.communities as
        | { workspace_id?: string }
        | Array<{ workspace_id?: string }>
        | null;
      workspaceId = Array.isArray(commRaw)
        ? commRaw[0]?.workspace_id
        : commRaw?.workspace_id;
    } else if (syncSidebar !== "1") {
      return NextResponse.json(
        { error: "Canal não encontrado." },
        { status: 404 }
      );
    }
  }

  if (!workspaceId) {
    const ctx = await getActiveWorkspaceContext();
    workspaceId = ctx?.workspace.id;
  }

  if (!workspaceId) {
    return NextResponse.json(
      { error: "Workspace não encontrado." },
      { status: 404 }
    );
  }

  const role = await verifyWorkspacePermission(
    workspaceId,
    user.id,
    "messages:read"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Sem permissão para ler mensagens." },
      { status: 403 }
    );
  }

  let rows: Array<Record<string, unknown>> = [];
  let ascRows: Array<Record<string, unknown>> = [];
  const queuedRows: Array<Record<string, unknown>> = [];

  if (channelId && channelExists) {
    let msgQuery = admin
      .from("messages")
      .select(MESSAGE_SELECT)
      .eq("channel_id", channelId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (before) {
      msgQuery = msgQuery.lt("created_at", before);
    }

    const { data: descRows, error: msgError } = await msgQuery;
    if (msgError) {
      return NextResponse.json(
        { error: "Erro ao consultar mensagens." },
        { status: 500 }
      );
    }

    rows = (descRows ?? []) as Array<Record<string, unknown>>;
    ascRows = [...rows].reverse();

    if (!before) {
      const tenMinAgoIso = new Date(Date.now() - 10 * 60_000).toISOString();
      const { data: recentOutbox } = await admin
        .from("outbox")
        .select("id, community_id, channel_id, payload, status, error, created_at")
        .eq("channel_id", channelId)
        .eq("kind", "send")
        .in("status", ["pending", "processing", "sent"])
        .gte("created_at", tenMinAgoIso)
        .order("created_at", { ascending: true });

      const outboxMetaBySavedMsgId = new Map<
        string,
        { outboxId: string; clientMessageId?: string }
      >();

      for (const ob of recentOutbox ?? []) {
        const pl = (ob.payload as Record<string, unknown>) ?? {};
        const savedId =
          typeof pl.saved_message_id === "string" ? pl.saved_message_id : null;
        const clientMessageId =
          typeof pl.client_message_id === "string"
            ? pl.client_message_id
            : undefined;
        if (savedId) {
          outboxMetaBySavedMsgId.set(savedId, {
            outboxId: ob.id as string,
            clientMessageId,
          });
        }
      }

      ascRows = ascRows.map((m) => {
        const meta = outboxMetaBySavedMsgId.get(String(m.id));
        if (!meta) return m;
        return {
          ...m,
          outboxId: meta.outboxId,
          ...(meta.clientMessageId
            ? { clientMessageId: meta.clientMessageId }
            : {}),
        };
      });

      const persistedIds = new Set(ascRows.map((m) => String(m.id)));

      for (const ob of recentOutbox ?? []) {
        if (ob.status !== "pending" && ob.status !== "processing") {
          continue;
        }
        const pl = (ob.payload as Record<string, unknown>) ?? {};
        const savedId =
          typeof pl.saved_message_id === "string" ? pl.saved_message_id : null;
        if (savedId && persistedIds.has(savedId)) {
          continue;
        }

        const obContent = String(pl.content ?? "");
        const obAttachments = Array.isArray(pl.attachments) ? pl.attachments : [];
        const clientMessageId =
          typeof pl.client_message_id === "string"
            ? pl.client_message_id
            : undefined;

        const alreadyPersisted = !savedId && ascRows.some((m) => {
          if (m.direction !== "out") return false;
          if (String(m.content ?? "").trim() !== obContent.trim()) return false;
          const mAttCount = Array.isArray(m.attachments) ? m.attachments.length : 0;
          if (mAttCount !== obAttachments.length) return false;
          return (
            Math.abs(
              new Date(String(m.created_at)).getTime() -
                new Date(String(ob.created_at)).getTime()
            ) < 15_000
          );
        });

        if (!alreadyPersisted) {
          queuedRows.push({
            id: `outbox-${ob.id}`,
            outboxId: ob.id,
            ...(clientMessageId ? { clientMessageId } : {}),
            community_id: ob.community_id,
            channel_id: ob.channel_id ?? channelId,
            identity_id: null,
            external_message_id: null,
            content: obContent,
            attachments: obAttachments,
            direction: "out",
            reply_to: typeof pl.reply_to === "string" ? pl.reply_to : null,
            created_at: ob.created_at,
            deleted_at: null,
            identities: null,
            deliveryStatus: ob.status,
            deliveryError: ob.error ?? null,
          });
        }
      }
    }
  }

  let channelSummaries:
    | Array<{
        id: string;
        lastMessageAuthor: string | null;
        lastMessagePreview: string | null;
        lastActivityAt: string | null;
        unreadCount: number;
      }>
    | undefined;
  let sidebarChannels: InboxChannelListItem[] | undefined;

  if (syncSidebar === "1") {
    const { data: comms } = await admin
      .from("communities")
      .select("id")
      .eq("workspace_id", workspaceId);
    const commIds = (comms ?? []).map((c) => c.id as string);

    if (commIds.length > 0) {
      const { data: wsChannels } = await admin
        .from("channels")
        .select("*")
        .in("community_id", commIds)
        .order("name", { ascending: true });

      const rawChannels = (wsChannels ?? []) as Channel[];
      const wsChannelIds = rawChannels.map((c) => c.id);

      if (wsChannelIds.length > 0) {
        const readMap = new Map<string, number>();
        try {
          const { data: reads } = await admin
            .from("channel_reads")
            .select("channel_id, last_read_at")
            .eq("user_id", user.id)
            .in("channel_id", wsChannelIds);
          for (const r of reads ?? []) {
            readMap.set(r.channel_id, new Date(r.last_read_at).getTime());
          }
        } catch {
          // ignora se channel_reads não existir
        }

        const { data: recentMsgs } = await admin
          .from("messages")
          .select(
            `
            channel_id,
            content,
            attachments,
            direction,
            created_at,
            identities ( username, people ( display_name ) )
          `
          )
          .in("channel_id", wsChannelIds)
          .order("created_at", { ascending: false })
          .limit(300);

        const lastMap = new Map<
          string,
          { author: string; preview: string; createdAt: string }
        >();
        const unreadMap = new Map<string, number>();

        for (const r of recentMsgs ?? []) {
          const chId = r.channel_id as string;
          if (!lastMap.has(chId)) {
            const idObj = r.identities as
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
              r.direction === "out"
                ? "Você"
                : pName || identity?.username || "Membro";

            const atts = Array.isArray(r.attachments) ? r.attachments : [];
            const contentText = String(r.content ?? "").trim();
            const preview =
              contentText ||
              (atts.length > 0
                ? `📎 ${(atts[0] as { name?: string })?.name || "Anexo"}`
                : "");

            lastMap.set(chId, {
              author,
              preview,
              createdAt: r.created_at as string,
            });
          }

          if (r.direction === "in" && chId !== channelId) {
            const lastReadMs = readMap.get(chId) ?? 0;
            const msgMs = new Date(r.created_at as string).getTime();
            if (msgMs > lastReadMs) {
              unreadMap.set(chId, (unreadMap.get(chId) ?? 0) + 1);
            }
          }
        }

        channelSummaries = wsChannelIds.map((id) => {
          const last = lastMap.get(id);
          return {
            id,
            lastMessageAuthor: last?.author ?? null,
            lastMessagePreview: last?.preview ?? null,
            lastActivityAt: last?.createdAt ?? null,
            unreadCount: unreadMap.get(id) ?? 0,
          };
        });

        sidebarChannels = sortInboxChannels(
          rawChannels.map((ch) => {
            const last = lastMap.get(ch.id);
            return {
              ...ch,
              lastMessageAuthor: last?.author ?? null,
              lastMessagePreview: last?.preview ?? null,
              lastActivityAt: last?.createdAt ?? null,
              unreadCount: unreadMap.get(ch.id) ?? 0,
            };
          })
        );
      } else {
        channelSummaries = [];
        sidebarChannels = [];
      }
    } else {
      channelSummaries = [];
      sidebarChannels = [];
    }
  }

  return NextResponse.json({
    messages: [...ascRows, ...queuedRows],
    hasMore: rows.length === limit,
    ...(channelId && !channelExists ? { channelDeleted: true } : {}),
    ...(channelSummaries ? { channelSummaries } : {}),
    ...(sidebarChannels ? { channels: sidebarChannels } : {}),
  });
}
