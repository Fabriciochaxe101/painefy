import type { SupabaseClient } from "@supabase/supabase-js";
import type { Client, TextBasedChannel } from "discord.js";
import { formatDiscordError } from "./errors.js";
import { emitEvent } from "./events.js";
import type { CommunityTaskQueue } from "./queue.js";
import { reportWorkerError } from "./sentry.js";

export interface OutboxRecord {
  id: string;
  community_id: string;
  channel_id: string | null;
  kind:
    | "send"
    | "delete"
    | "ban"
    | "unban"
    | "kick"
    | "mute"
    | "role_add"
    | "role_remove"
    | "leave_guild";
  payload: Record<string, unknown>;
  status: "pending" | "processing" | "sent" | "failed";
  attempts?: number;
}

function isSendableTextChannel(
  ch: unknown
): ch is TextBasedChannel & { send: (opts: unknown) => Promise<unknown> } {
  return Boolean(
    ch &&
      typeof ch === "object" &&
      "isTextBased" in ch &&
      typeof (ch as { isTextBased: () => boolean }).isTextBased === "function" &&
      (ch as { isTextBased: () => boolean }).isTextBased() &&
      "send" in ch
  );
}

export async function processDiscordOutboxItem(
  admin: SupabaseClient,
  client: Client | null,
  queue: CommunityTaskQueue,
  item: OutboxRecord
): Promise<void> {
  if (item.status !== "pending" && item.status !== "processing") return;

  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id, platform, external_id, discord_bot_mode, bot_username")
    .eq("id", item.community_id)
    .maybeSingle();

  if (!community || community.platform !== "discord") return;

  if (!client || !client.isReady()) {
    const attempts = item.attempts ?? 1;
    const msg =
      community.discord_bot_mode === "custom"
        ? "Bot próprio Discord desconectado no worker (verifique o token ou aguarde reconexão)."
        : "Bot oficial Discord desconectado no worker.";

    if (attempts < 5) {
      const backoffSec = Math.pow(2, attempts) * 5;
      await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          next_attempt_at: new Date(Date.now() + backoffSec * 1000).toISOString(),
          error: msg,
        })
        .eq("id", item.id);
      return;
    }

    await admin
      .from("outbox")
      .update({ status: "failed", locked_at: null, error: msg })
      .eq("id", item.id);

    try {
      await admin.rpc("increment_bot_health_counter", {
        p_community_id: community.id,
        p_fail_delta: 1,
      });
      await admin.from("bot_monitoring_events").insert({
        workspace_id: community.workspace_id,
        community_id: community.id,
        bot_name: community.bot_username ?? null,
        bot_mode: community.discord_bot_mode === "custom" ? "custom" : "official",
        event_type: "outbox.failed",
        status: "error",
        error_code: "bot_disconnected",
        error_summary: msg,
        correlation_id: `obx_${item.id}`,
      });
    } catch {
      // ignora antes da 0033
    }
    return;
  }

  try {
    let sentMessageMeta: { id: string | null; externalId: string; content: string } | null = null;

    await queue.enqueue(community.id, async () => {
      const guild = await client.guilds.fetch(community.external_id);

      let channelExternalId =
        typeof item.payload.channel_external_id === "string"
          ? item.payload.channel_external_id
          : null;

      if (!channelExternalId && item.channel_id) {
        const { data: channel } = await admin
          .from("channels")
          .select("external_id")
          .eq("id", item.channel_id)
          .maybeSingle();
        channelExternalId = channel?.external_id ?? null;
      }

      if (item.kind === "leave_guild") {
        await guild.leave();
        return;
      }

      if (item.kind === "send") {
        if (!channelExternalId) {
          throw new Error("Canal do Discord não encontrado para envio.");
        }

        const content = String(item.payload.content ?? "").trim();
        const rawAttachments = Array.isArray(item.payload.attachments)
          ? (item.payload.attachments as Array<{
              url?: string;
              storagePath?: string;
              name?: string;
              contentType?: string;
              size?: number;
            }>)
          : [];

        if (!content && rawAttachments.length === 0) {
          throw new Error("Conteúdo vazio.");
        }

        const channel = await guild.channels.fetch(channelExternalId);
        if (!isSendableTextChannel(channel)) {
          throw new Error("O canal selecionado não aceita mensagens de texto.");
        }

        const expectedPrefix = `${community.workspace_id}/${community.id}/`;
        const filesToSend: Array<{ attachment: Buffer; name: string }> = [];
        const savedAttachments: Array<{
          url: string;
          name?: string;
          contentType?: string;
          size?: number;
        }> = [];

        for (const att of rawAttachments.slice(0, 5)) {
          if (
            !att.storagePath ||
            att.storagePath.includes("..") ||
            att.storagePath.includes("\\") ||
            !att.storagePath.startsWith(expectedPrefix)
          ) {
            throw new Error("Caminho de anexo inválido.");
          }

          const { data: blob, error: dlErr } = await admin.storage
            .from("message-media")
            .download(att.storagePath);

          if (dlErr || !blob) {
            throw new Error(
              `Falha ao baixar anexo "${att.name || "arquivo"}" para envio.`
            );
          }

          const buf = Buffer.from(await blob.arrayBuffer());
          const fileName = (att.name || "anexo").slice(0, 140);
          filesToSend.push({ attachment: buf, name: fileName });
          savedAttachments.push({
            url: `/api/media/${att.storagePath}`,
            name: fileName,
            contentType: att.contentType,
            size: att.size ?? buf.byteLength,
          });
        }

        const replyExternalId =
          typeof item.payload.reply_to_external_id === "string"
            ? item.payload.reply_to_external_id
            : undefined;

        const sent = (await channel.send({
          ...(content ? { content } : {}),
          ...(filesToSend.length > 0 ? { files: filesToSend } : {}),
          ...(replyExternalId
            ? {
                reply: {
                  messageReference: replyExternalId,
                  failIfNotExists: false,
                },
              }
            : {}),
        })) as { id: string; createdAt: Date };

        let savedId: string | null = null;
        if (item.channel_id) {
          const { data: savedRow } = await admin
            .from("messages")
            .upsert(
              {
                community_id: community.id,
                channel_id: item.channel_id,
                identity_id: null,
                external_message_id: sent.id,
                content,
                attachments: savedAttachments,
                direction: "out",
                reply_to:
                  typeof item.payload.reply_to === "string"
                    ? item.payload.reply_to
                    : null,
                created_at: sent.createdAt.toISOString(),
              },
              { onConflict: "community_id,external_message_id" }
            )
            .select("id")
            .single();
          savedId = savedRow?.id ?? null;
        }
        sentMessageMeta = { id: savedId, externalId: sent.id, content };
        return;
      }

      if (item.kind === "delete") {
        const externalMessageId =
          typeof item.payload.external_message_id === "string"
            ? item.payload.external_message_id
            : null;
        if (!channelExternalId || !externalMessageId) {
          throw new Error("Mensagem alvo inválida para exclusão.");
        }

        const channel = await guild.channels.fetch(channelExternalId);
        if (!channel || !channel.isTextBased()) {
          throw new Error("Canal inválido.");
        }

        const targetMsg = await channel.messages.fetch(externalMessageId);
        await targetMsg.delete();

        if (typeof item.payload.message_id === "string") {
          await admin
            .from("messages")
            .update({ deleted_at: new Date().toISOString() })
            .eq("id", item.payload.message_id);
        }
        return;
      }

      const targetUserId =
        typeof item.payload.external_user_id === "string"
          ? item.payload.external_user_id
          : null;
      if (!targetUserId) {
        throw new Error("ID do usuário alvo ausente.");
      }

      const reason =
        typeof item.payload.reason === "string" && item.payload.reason
          ? item.payload.reason
          : "Ação executada via painel de comunidade";

      if (item.kind === "ban") {
        await guild.members.ban(targetUserId, { reason });
        return;
      }

      if (item.kind === "unban") {
        await guild.bans.remove(targetUserId, reason).catch(() => undefined);
        return;
      }

      const member = await guild.members.fetch(targetUserId);

      if (item.kind === "kick") {
        await member.kick(reason);
        return;
      }

      if (item.kind === "mute") {
        const durationMinutes = Number(item.payload.duration_minutes ?? 10);
        const ms = Math.max(1, durationMinutes) * 60 * 1000;
        await member.timeout(ms, reason);
        return;
      }

      const roleId =
        typeof item.payload.role_id === "string" ? item.payload.role_id : null;
      if (!roleId) {
        throw new Error("ID do cargo não informado.");
      }

      if (item.kind === "role_add") {
        await member.roles.add(roleId, reason);
        return;
      }

      if (item.kind === "role_remove") {
        await member.roles.remove(roleId, reason);
      }
    });

    const sentMeta = sentMessageMeta as {
      id: string | null;
      externalId: string;
      content: string;
    } | null;

    await admin
      .from("outbox")
      .update({
        status: "sent",
        error: null,
        locked_at: null,
        ...(item.kind === "send" && sentMeta?.id
          ? {
              payload: {
                ...(item.payload ?? {}),
                saved_message_id: sentMeta.id,
              },
            }
          : {}),
      })
      .eq("id", item.id);

    try {
      await admin.rpc("increment_bot_health_counter", {
        p_community_id: community.id,
        p_sent_delta: item.kind === "send" ? 1 : 0,
      });
      await admin.from("bot_monitoring_events").insert({
        workspace_id: community.workspace_id,
        community_id: community.id,
        bot_name: community.bot_username ?? null,
        bot_mode: community.discord_bot_mode === "custom" ? "custom" : "official",
        event_type: `outbox.${item.kind}`,
        status: "success",
        correlation_id: `obx_${item.id}`,
      });
    } catch {
      // ignora antes da 0033
    }

    if (
      (item.kind === "ban" || item.kind === "unban") &&
      typeof item.payload.identity_id === "string"
    ) {
      await admin
        .from("identities")
        .update({ status: item.kind === "ban" ? "banned" : "active" })
        .eq("id", item.payload.identity_id);
    }

    if (item.kind === "send" && sentMessageMeta) {
      const meta = sentMessageMeta as {
        id: string | null;
        externalId: string;
        content: string;
      };
      await emitEvent(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        type: "message.created",
        payload: {
          message_id: meta.id,
          channel_id: item.channel_id,
          platform: "discord",
          direction: "out",
          content: meta.content,
          external_message_id: meta.externalId,
        },
      });
    } else if (item.kind === "delete") {
      await emitEvent(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        type: "message.deleted",
        payload: {
          message_id: item.payload.message_id ?? null,
          channel_id: item.channel_id,
          platform: "discord",
          external_message_id: item.payload.external_message_id ?? null,
        },
      });
    } else if (
      item.kind === "ban" ||
      item.kind === "unban" ||
      item.kind === "kick" ||
      item.kind === "mute" ||
      item.kind === "role_add" ||
      item.kind === "role_remove"
    ) {
      await emitEvent(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        type: "moderation.action",
        payload: {
          action: item.kind,
          platform: "discord",
          identity_id: item.payload.identity_id ?? null,
          external_user_id: item.payload.external_user_id ?? null,
          role_id: item.payload.role_id ?? null,
          reason: item.payload.reason ?? null,
        },
      });
    }
  } catch (err) {
    const friendlyError = formatDiscordError(err);
    const attempts = item.attempts ?? 1;

    if (attempts < 5) {
      const backoffSec = Math.pow(2, attempts) * 5;
      await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          next_attempt_at: new Date(Date.now() + backoffSec * 1000).toISOString(),
          error: friendlyError,
        })
        .eq("id", item.id);
      return;
    }

    await admin
      .from("outbox")
      .update({
        status: "failed",
        locked_at: null,
        error: friendlyError,
      })
      .eq("id", item.id);

    try {
      await admin.rpc("increment_bot_health_counter", {
        p_community_id: community.id,
        p_fail_delta: 1,
      });
      await admin.from("bot_monitoring_events").insert({
        workspace_id: community.workspace_id,
        community_id: community.id,
        bot_name: community.bot_username ?? null,
        bot_mode: community.discord_bot_mode === "custom" ? "custom" : "official",
        event_type: `outbox.${item.kind}`,
        status: "error",
        error_code: "outbox_delivery_error",
        error_summary: friendlyError.slice(0, 280),
        correlation_id: `obx_${item.id}`,
      });
    } catch {
      // ignora antes da 0033
    }

    await reportWorkerError(
      admin,
      `Outbox Discord falhou após 5 tentativas (${item.kind})`,
      err,
      { outboxId: item.id, communityId: item.community_id }
    );

    await admin.from("notifications").insert({
      workspace_id: community.workspace_id,
      community_id: community.id,
      type: "health_warning",
      severity: "warning",
      title: "Falha ao entregar ação no Discord",
      body: friendlyError,
      link_href: "/painel/inbox",
      dedup_key: `discord-outbox-failed-${item.id}`,
    });
  }
}
