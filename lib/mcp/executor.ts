import type { SupabaseClient } from "@supabase/supabase-js";
import { executeTelegramOutbox } from "@/lib/adapters/telegram";
import type { OutboxItem } from "@/lib/types/database";
import { emitEvent } from "@/lib/events";

async function dispatchOutboxAndMaybeRunTelegram(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    communityId: string;
    platform: string;
    channelId: string | null;
    kind: "send" | "delete" | "ban" | "mute";
    payload: Record<string, unknown>;
    actorUserId?: string | null;
  }
): Promise<{ outboxId: string; status: string; error?: string }> {
  const { data: outboxItem, error } = await admin
    .from("outbox")
    .insert({
      community_id: input.communityId,
      channel_id: input.channelId,
      kind: input.kind,
      payload: input.payload,
      status: "pending",
      created_by: input.actorUserId ?? null,
    })
    .select("*")
    .single();

  if (error || !outboxItem) {
    throw new Error(error?.message || "Falha ao gravar no outbox.");
  }

  let finalStatus = "pending";
  let execError: string | undefined;

  if (input.platform === "telegram") {
    const res = await executeTelegramOutbox(admin, outboxItem as OutboxItem);
    finalStatus = res.success ? "sent" : "failed";
    execError = res.error;

    await admin
      .from("outbox")
      .update({
        status: finalStatus,
        error: res.error ?? null,
        processed_at: new Date().toISOString(),
      })
      .eq("id", outboxItem.id);

    if (res.success && input.kind === "send" && res.externalMessageId) {
      await admin.from("messages").upsert(
        {
          community_id: input.communityId,
          channel_id: input.channelId,
          identity_id: null,
          external_message_id: res.externalMessageId,
          content: String(input.payload.content ?? ""),
          attachments: [],
          direction: "out",
          created_at: new Date().toISOString(),
        },
        { onConflict: "community_id,external_message_id" }
      );
    }
  }

  if (input.kind !== "send") {
    await emitEvent(admin, {
      workspaceId: input.workspaceId,
      communityId: input.communityId,
      type: "moderation.action",
      payload: {
        kind: input.kind,
        channel_id: input.channelId,
        external_user_id: input.payload.external_user_id ?? null,
        reason: input.payload.reason ?? null,
        source: "mcp",
      },
    });
  }

  return { outboxId: outboxItem.id, status: finalStatus, error: execError };
}

export async function executeSensitiveAction(
  admin: SupabaseClient,
  workspaceId: string,
  toolName: string,
  params: Record<string, unknown>,
  actorUserId?: string | null
): Promise<Record<string, unknown>> {
  if (toolName === "send_message") {
    const channelId = String(params.channel_id ?? "");
    const content = String(params.content ?? "").trim();
    if (!channelId || !content) {
      throw new Error("channel_id e content são obrigatórios.");
    }

    const { data: ch } = await admin
      .from("channels")
      .select("id, community_id, external_id, communities!inner(workspace_id, platform)")
      .eq("id", channelId)
      .eq("communities.workspace_id", workspaceId)
      .maybeSingle();

    if (!ch) throw new Error("Canal não encontrado neste workspace.");

    const commRaw = ch.communities as
      | { platform: string }
      | Array<{ platform: string }>
      | null;
    const platform = (Array.isArray(commRaw) ? commRaw[0] : commRaw)?.platform ?? "discord";

    return dispatchOutboxAndMaybeRunTelegram(admin, {
      workspaceId,
      communityId: ch.community_id,
      platform,
      channelId: ch.id,
      kind: "send",
      payload: {
        content,
        channel_external_id: ch.external_id,
      },
      actorUserId,
    });
  }

  if (toolName === "mute_member" || toolName === "ban_member") {
    const personId = String(params.member_id ?? params.person_id ?? "");
    const communityId = params.community_id ? String(params.community_id) : "";
    const reason = params.reason ? String(params.reason) : "Ação via MCP";
    const durationMinutes = Number(params.duration_minutes ?? 10);

    let identQuery = admin
      .from("identities")
      .select("id, community_id, external_user_id, communities!inner(workspace_id, platform)")
      .eq("communities.workspace_id", workspaceId)
      .limit(1);

    if (personId) {
      identQuery = identQuery.eq("person_id", personId);
    }
    if (communityId) {
      identQuery = identQuery.eq("community_id", communityId);
    }

    const { data: idents } = await identQuery;
    const ident = idents?.[0];

    const targetCommunityId = ident?.community_id ?? communityId;
    const targetExtUserId =
      ident?.external_user_id ?? String(params.external_user_id ?? "");

    if (!targetCommunityId || !targetExtUserId) {
      throw new Error("Membro ou identidade não encontrada para moderação.");
    }

    const { data: comm } = await admin
      .from("communities")
      .select("id, platform")
      .eq("id", targetCommunityId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (!comm) throw new Error("Comunidade não encontrada.");

    let channelId: string | null = params.channel_id
      ? String(params.channel_id)
      : null;
    let channelExtId: string | undefined;

    if (!channelId && comm.platform === "telegram" && ident?.id) {
      const { data: lastMsg } = await admin
        .from("messages")
        .select("channel_id, channels(external_id)")
        .eq("identity_id", ident.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      channelId = lastMsg?.channel_id ?? null;
      const chRaw = lastMsg?.channels as
        | { external_id?: string }
        | Array<{ external_id?: string }>
        | null
        | undefined;
      channelExtId = (Array.isArray(chRaw) ? chRaw[0] : chRaw)?.external_id;
    }

    return dispatchOutboxAndMaybeRunTelegram(admin, {
      workspaceId,
      communityId: comm.id,
      platform: comm.platform,
      channelId,
      kind: toolName === "ban_member" ? "ban" : "mute",
      payload: {
        identity_id: ident?.id ?? null,
        external_user_id: targetExtUserId,
        channel_external_id: channelExtId,
        reason,
        duration_minutes: durationMinutes,
      },
      actorUserId,
    });
  }

  if (toolName === "delete_message") {
    const messageId = String(params.message_id ?? "");
    if (!messageId) throw new Error("message_id é obrigatório.");

    const { data: msg } = await admin
      .from("messages")
      .select(
        "id, community_id, channel_id, external_message_id, channels(external_id), communities!inner(workspace_id, platform)"
      )
      .eq("id", messageId)
      .eq("communities.workspace_id", workspaceId)
      .maybeSingle();

    if (!msg) throw new Error("Mensagem não encontrada neste workspace.");

    const commRaw = msg.communities as
      | { platform: string }
      | Array<{ platform: string }>
      | null;
    const platform = (Array.isArray(commRaw) ? commRaw[0] : commRaw)?.platform ?? "discord";
    const chRaw = msg.channels as
      | { external_id?: string }
      | Array<{ external_id?: string }>
      | null;
    const channelExtId = (Array.isArray(chRaw) ? chRaw[0] : chRaw)?.external_id;

    return dispatchOutboxAndMaybeRunTelegram(admin, {
      workspaceId,
      communityId: msg.community_id,
      platform,
      channelId: msg.channel_id,
      kind: "delete",
      payload: {
        message_id: msg.id,
        external_message_id: msg.external_message_id,
        channel_external_id: channelExtId,
      },
      actorUserId,
    });
  }

  throw new Error(`Ação desconhecida: ${toolName}`);
}
