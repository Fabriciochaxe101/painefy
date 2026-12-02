import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyWorkspacePermission } from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import {
  executeTelegramOutbox,
  parseTelegramChannelRef,
  reserveTelegramRateSlot,
} from "@/lib/adapters/telegram";
import { sendDiscordMessageRest } from "@/lib/adapters/discord-send";
import { resolveDiscordBotForCommunity } from "@/lib/discord/bot-token";
import {
  recordBotCounterDelta,
  recordBotMonitoringEvent,
} from "@/lib/discord/bot-manager";
import type { OutboxItem } from "@/lib/types/database";

const outboxAttachmentSchema = z.object({
  url: z.string().trim().startsWith("/api/media/"),
  storagePath: z.string().trim().min(5).max(500),
  name: z.string().trim().min(1).max(200),
  contentType: z.string().trim().max(150).optional(),
  size: z.number().int().positive().max(10 * 1024 * 1024).optional(),
});

const outboxRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("send"),
    communityId: z.string().uuid(),
    channelId: z.string().uuid(),
    content: z
      .string()
      .trim()
      .max(4096, "Mensagem excede o limite máximo.")
      .optional()
      .default(""),
    attachments: z
      .array(outboxAttachmentSchema)
      .max(5, "Máximo de 5 anexos por mensagem.")
      .optional()
      .default([]),
    replyToId: z.string().uuid().optional().nullable(),
    clientMessageId: z.string().trim().min(1).max(80).optional(),
  }),
  z.object({
    kind: z.literal("delete"),
    communityId: z.string().uuid(),
    channelId: z.string().uuid(),
    messageId: z.string().uuid(),
  }),
  z.object({
    kind: z.enum(["ban", "unban", "kick", "mute"]),
    communityId: z.string().uuid(),
    channelId: z.string().uuid().optional().nullable(),
    identityId: z.string().uuid(),
    reason: z.string().trim().max(300).optional(),
    durationMinutes: z.number().int().min(1).max(40320).optional(),
  }),
  z.object({
    kind: z.enum(["role_add", "role_remove"]),
    communityId: z.string().uuid(),
    channelId: z.string().uuid().optional().nullable(),
    identityId: z.string().uuid(),
    roleId: z.string().trim().min(1, "Informe o ID do cargo."),
  }),
]);

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = outboxRequestSchema.safeParse(json);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return NextResponse.json(
      { error: firstIssue?.message ?? "Dados inválidos para envio." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const admin = createAdminClient();

  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id, platform, external_id")
    .eq("id", data.communityId)
    .maybeSingle();

  if (!community) {
    return NextResponse.json(
      { error: "Comunidade não encontrada." },
      { status: 404 }
    );
  }

  const requiredPermission =
    data.kind === "send"
      ? "messages:reply"
      : data.kind === "delete"
        ? "messages:delete"
        : "members:moderate";

  const role = await verifyWorkspacePermission(
    community.workspace_id,
    user.id,
    requiredPermission
  );
  if (!role) {
    return NextResponse.json(
      { error: "Sem permissão para executar esta ação neste papel." },
      { status: 403 }
    );
  }

  let channelExternalId: string | null = null;
  if ("channelId" in data && data.channelId) {
    const { data: channel } = await admin
      .from("channels")
      .select("id, external_id")
      .eq("id", data.channelId)
      .eq("community_id", community.id)
      .maybeSingle();

    if (!channel) {
      return NextResponse.json(
        { error: "Canal não encontrado nesta comunidade." },
        { status: 404 }
      );
    }
    channelExternalId = channel.external_id;
  }

  const payload: Record<string, unknown> = {
    channel_external_id: channelExternalId,
  };

  if (data.kind === "send") {
    const hasAttachments = (data.attachments?.length ?? 0) > 0;
    if (!data.content && !hasAttachments) {
      return NextResponse.json(
        { error: "Escreva uma mensagem ou anexe um arquivo antes de enviar." },
        { status: 400 }
      );
    }

    if (community.platform === "discord" && data.content.length > 2000) {
      return NextResponse.json(
        { error: "Mensagem no Discord excede o limite de 2000 caracteres." },
        { status: 400 }
      );
    }

    const expectedPrefix = `${community.workspace_id}/${community.id}/`;
    for (const att of data.attachments) {
      if (
        att.storagePath.includes("..") ||
        att.storagePath.includes("\\") ||
        !att.storagePath.startsWith(expectedPrefix) ||
        att.url !== `/api/media/${att.storagePath}`
      ) {
        return NextResponse.json(
          { error: "Referência de anexo inválida para esta comunidade." },
          { status: 403 }
        );
      }
    }

    payload.content = data.content;
    if (data.clientMessageId) {
      payload.client_message_id = data.clientMessageId;
    }
    if (hasAttachments) {
      payload.attachments = data.attachments;
    }
    if (data.replyToId) {
      const { data: replyMsg } = await admin
        .from("messages")
        .select("id, external_message_id")
        .eq("id", data.replyToId)
        .eq("community_id", community.id)
        .maybeSingle();

      if (replyMsg) {
        payload.reply_to = replyMsg.id;
        payload.reply_to_external_id = replyMsg.external_message_id;
      }
    }
  } else if (data.kind === "delete") {
    const { data: targetMsg } = await admin
      .from("messages")
      .select("id, external_message_id")
      .eq("id", data.messageId)
      .eq("community_id", community.id)
      .maybeSingle();

    if (!targetMsg?.external_message_id) {
      return NextResponse.json(
        { error: "Mensagem alvo não encontrada ou sem ID externo." },
        { status: 404 }
      );
    }

    payload.message_id = targetMsg.id;
    payload.external_message_id = targetMsg.external_message_id;
  } else {
    // ban, kick, mute, role_add, role_remove
    const { data: identity } = await admin
      .from("identities")
      .select("id, external_user_id, community_id")
      .eq("id", data.identityId)
      .eq("community_id", community.id)
      .maybeSingle();

    if (!identity) {
      return NextResponse.json(
        { error: "Identidade do membro não encontrada nesta comunidade." },
        { status: 404 }
      );
    }

    // Para Telegram, se nenhum channelId foi enviado, busca o último canal onde o membro enviou mensagem
    if (!channelExternalId && community.platform === "telegram") {
      const { data: lastMsg } = await admin
        .from("messages")
        .select("channel_id, channels(external_id)")
        .eq("identity_id", identity.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const chObj = lastMsg?.channels as
        | { external_id?: string }
        | Array<{ external_id?: string }>
        | null
        | undefined;
      const resolvedExt = Array.isArray(chObj)
        ? chObj[0]?.external_id
        : chObj?.external_id;

      if (resolvedExt) {
        channelExternalId = resolvedExt;
        payload.channel_external_id = resolvedExt;
      }
    }

    payload.identity_id = identity.id;
    payload.external_user_id = identity.external_user_id;

    if (
      data.kind === "ban" ||
      data.kind === "unban" ||
      data.kind === "kick" ||
      data.kind === "mute"
    ) {
      if (data.reason) payload.reason = data.reason;
      if (data.durationMinutes) payload.duration_minutes = data.durationMinutes;
    }

    if (data.kind === "role_add" || data.kind === "role_remove") {
      payload.role_id = data.roleId;
    }
  }

  let discordBotToken: string | null = null;
  let discordBotMode: "official" | "custom" = "official";
  let discordBotName: string | null = null;

  if (community.platform === "discord") {
    const resolved = await resolveDiscordBotForCommunity(
      admin,
      community.id,
      community.workspace_id
    );
    if (!resolved.ok) {
      return NextResponse.json(
        {
          error: resolved.error,
          code: resolved.code,
          botMode: resolved.mode,
        },
        { status: 422 }
      );
    }
    discordBotToken = resolved.token;
    discordBotMode = resolved.mode;
    discordBotName = resolved.botUsername;
  }

  const runImmediateDiscordSend =
    community.platform === "discord" &&
    data.kind === "send" &&
    Boolean(discordBotToken) &&
    Boolean(channelExternalId);
  const runImmediate =
    community.platform === "telegram" || runImmediateDiscordSend;

  const { data: outboxItem, error: insertError } = await admin
    .from("outbox")
    .insert({
      community_id: community.id,
      channel_id: "channelId" in data ? data.channelId ?? null : null,
      kind: data.kind,
      payload,
      status: runImmediate ? "processing" : "pending",
      locked_at: runImmediate ? new Date().toISOString() : null,
      attempts: runImmediate ? 1 : 0,
      priority: data.kind === "send" ? 1 : 10,
      created_by: user.id,
    })
    .select("*")
    .single();

  if (insertError || !outboxItem) {
    return NextResponse.json(
      { error: "Falha ao enfileirar ação no outbox." },
      { status: 500 }
    );
  }

  if (data.kind !== "send") {
    await recordAuditLog(admin, {
      workspaceId: community.workspace_id,
      actorId: user.id,
      actorType: "user",
      action: `moderation.${data.kind}`,
      targetType: data.kind === "delete" ? "message" : "identity",
      targetId:
        data.kind === "delete"
          ? data.messageId
          : "identityId" in data
            ? data.identityId
            : null,
      metadata: {
        community_id: community.id,
        platform: community.platform,
        payload,
      },
      ip: extractRequestIp(request),
    });
  }

  // Telegram: respeita slot distribuído e 429 retry_after (reagenda sem perder se sofrer rate limit)
  if (community.platform === "telegram") {
    const ref = channelExternalId
      ? parseTelegramChannelRef(channelExternalId)
      : { chatId: community.id };
    const slot = await reserveTelegramRateSlot(
      admin,
      community.id,
      ref.chatId,
      ref.chatId.startsWith("-")
    );

    if (!slot.allowed) {
      const { data: queuedOutbox } = await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          attempts: 0,
          next_attempt_at: slot.nextAvailableAt,
        })
        .eq("id", outboxItem.id)
        .select("*")
        .single();

      return NextResponse.json(
        { outbox: queuedOutbox ?? outboxItem },
        { status: 202 }
      );
    }

    const result = await executeTelegramOutbox(admin, outboxItem as OutboxItem);

    if (result.retryAfterSec) {
      const nextAt = new Date(
        Date.now() + result.retryAfterSec * 1000
      ).toISOString();
      const { data: queuedOutbox } = await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          attempts: 0,
          next_attempt_at: nextAt,
          error: result.error ?? null,
        })
        .eq("id", outboxItem.id)
        .select("*")
        .single();

      return NextResponse.json(
        { outbox: queuedOutbox ?? outboxItem },
        { status: 202 }
      );
    }

    const nextStatus = result.success ? "sent" : "failed";
    const savedMsgId =
      result.savedMessage && typeof result.savedMessage.id === "string"
        ? result.savedMessage.id
        : null;
    const { data: updatedOutbox } = await admin
      .from("outbox")
      .update({
        status: nextStatus,
        locked_at: null,
        error: result.error ?? null,
        ...(savedMsgId
          ? { payload: { ...payload, saved_message_id: savedMsgId } }
          : {}),
      })
      .eq("id", outboxItem.id)
      .select("*")
      .single();

    if (!result.success) {
      return NextResponse.json(
        {
          error: result.error ?? "Erro ao executar ação no Telegram.",
          outbox: updatedOutbox ?? outboxItem,
        },
        { status: 422 }
      );
    }

    const resolvedOutbox = updatedOutbox ?? outboxItem;
    const enrichedMessage = result.savedMessage
      ? {
          ...result.savedMessage,
          outboxId: resolvedOutbox.id,
          ...(typeof payload.client_message_id === "string"
            ? { clientMessageId: payload.client_message_id }
            : {}),
        }
      : null;

    return NextResponse.json(
      {
        outbox: resolvedOutbox,
        message: enrichedMessage,
      },
      { status: 201 }
    );
  }

  if (runImmediateDiscordSend && discordBotToken && channelExternalId && data.kind === "send") {
    const discordResult = await sendDiscordMessageRest(admin, {
      workspaceId: community.workspace_id,
      communityId: community.id,
      channelId: data.channelId,
      channelExternalId,
      content: data.content,
      attachments: data.attachments,
      replyToId:
        typeof payload.reply_to === "string" ? payload.reply_to : null,
      replyToExternalId:
        typeof payload.reply_to_external_id === "string"
          ? payload.reply_to_external_id
          : null,
      botToken: discordBotToken,
    });

    if (discordResult.ok) {
      const savedDiscordId =
        discordResult.savedMessage &&
        typeof discordResult.savedMessage.id === "string"
          ? discordResult.savedMessage.id
          : null;
      const { data: updatedOutbox } = await admin
        .from("outbox")
        .update({
          status: "sent",
          locked_at: null,
          error: null,
          ...(savedDiscordId
            ? { payload: { ...payload, saved_message_id: savedDiscordId } }
            : {}),
        })
        .eq("id", outboxItem.id)
        .select("*")
        .single();

      await Promise.all([
        recordBotCounterDelta(admin, community.id, { sent: 1 }),
        recordBotMonitoringEvent(admin, {
          workspaceId: community.workspace_id,
          communityId: community.id,
          botName: discordBotName,
          botMode: discordBotMode,
          eventType: "outbox.sent",
          status: "success",
          metadata: { channel_id: data.channelId, via: "rest_immediate" },
        }),
      ]);

      const resolvedOutbox = updatedOutbox ?? outboxItem;
      const enrichedDiscordMessage = discordResult.savedMessage
        ? {
            ...discordResult.savedMessage,
            outboxId: resolvedOutbox.id,
            ...(typeof payload.client_message_id === "string"
              ? { clientMessageId: payload.client_message_id }
              : {}),
          }
        : null;

      return NextResponse.json(
        {
          outbox: resolvedOutbox,
          message: enrichedDiscordMessage,
        },
        { status: 201 }
      );
    }

    if (discordResult.retryInWorker) {
      await recordBotMonitoringEvent(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        botName: discordBotName,
        botMode: discordBotMode,
        eventType: "outbox.retry_queued",
        status: "warning",
        errorSummary: discordResult.error ?? "Reagendado para fila do worker.",
      });
      const { data: queuedOutbox } = await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          attempts: 0,
          error: discordResult.error ?? null,
        })
        .eq("id", outboxItem.id)
        .select("*")
        .single();

      return NextResponse.json(
        { outbox: queuedOutbox ?? outboxItem },
        { status: 202 }
      );
    }

    await Promise.all([
      recordBotCounterDelta(admin, community.id, { failures: 1 }),
      recordBotMonitoringEvent(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        botName: discordBotName,
        botMode: discordBotMode,
        eventType: "outbox.failed",
        status: "error",
        errorSummary: discordResult.error ?? "Erro ao enviar mensagem no Discord.",
      }),
    ]);

    const { data: failedOutbox } = await admin
      .from("outbox")
      .update({
        status: "failed",
        locked_at: null,
        error: discordResult.error ?? "Erro ao enviar mensagem no Discord.",
      })
      .eq("id", outboxItem.id)
      .select("*")
      .single();

    return NextResponse.json(
      {
        error: discordResult.error ?? "Erro ao enviar mensagem no Discord.",
        outbox: failedOutbox ?? outboxItem,
      },
      { status: 422 }
    );
  }

  // Discord (ações de moderação ou fallback sem token REST): worker separado escuta via Supabase Realtime
  return NextResponse.json({ outbox: outboxItem }, { status: 202 });
}
