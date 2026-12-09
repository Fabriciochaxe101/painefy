import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { InlineKeyboard } from "grammy";
import { z } from "zod";
import {
  formatRichCommandAsTelegramHtml,
  type CommandComponentsConfig,
  type CommandEmbedConfig,
} from "@/lib/commands/schema";
import { createAdminClient } from "@/lib/supabase/server";
import { hashSecretSha256, timingSafeEqualStr } from "@/lib/security/crypto";
import { ingestInboundMessage } from "@/lib/adapters/ingest";
import { analyzeInboundWithAi } from "@/lib/ai/moderation";
import {
  handleTelegramCaptchaCallback,
  runTelegramAutomations,
} from "@/lib/automations/telegram";
import { emitEvent } from "@/lib/events";
import {
  formatTelegramExternalMessageId,
  getTelegramBotForCommunity,
  hydrateTelegramMessageMedia,
  inspectTelegramCommunityHealth,
  normalizeTelegramMessage,
  parseTelegramChannelRef,
  parseTelegramNumericMessageId,
  withTelegramRetry,
  type TelegramUpdateMessage,
} from "@/lib/adapters/telegram";
import { recordAuditLog } from "@/lib/audit";
import { canMonitorNewMemberInWorkspace } from "@/lib/billing/usage";
import { dispatchWorkspaceNotification } from "@/lib/notifications/server";
import { ROUTES } from "@/lib/routes";
import {
  handleTelegramFlowCallback,
  handleTelegramPrivateFlowMessage,
  maybeSendTelegramGroupFlowTrigger,
} from "@/lib/flows/telegram";
import type { HealthIssue } from "@/lib/types/database";
import { isDuplicateTelegramUpdateDistributed } from "@/lib/adapters/telegram-dedup";

const paramsSchema = z.object({
  communityId: z.string().uuid(),
});

const telegramUserSchema = z.object({
  id: z.number(),
  is_bot: z.boolean().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
});

const telegramChatSchema = z.object({
  id: z.number(),
  type: z.enum(["private", "group", "supergroup", "channel"]),
  title: z.string().optional(),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});

const telegramMessageSchema = z
  .object({
    message_id: z.number(),
    message_thread_id: z.number().optional(),
    is_topic_message: z.boolean().optional(),
    date: z.number(),
    edit_date: z.number().optional(),
    text: z.string().optional(),
    caption: z.string().optional(),
    migrate_to_chat_id: z.number().optional(),
    migrate_from_chat_id: z.number().optional(),
    from: telegramUserSchema.optional(),
    sender_chat: telegramChatSchema.optional(),
    chat: telegramChatSchema,
    reply_to_message: z
      .object({
        message_id: z.number(),
      })
      .optional(),
    photo: z
      .array(
        z.object({
          file_id: z.string(),
          file_size: z.number().optional(),
        })
      )
      .max(20)
      .optional(),
    document: z
      .object({
        file_id: z.string(),
        file_name: z.string().optional(),
        mime_type: z.string().optional(),
        file_size: z.number().optional(),
      })
      .optional(),
    video: z
      .object({
        file_id: z.string(),
        file_name: z.string().optional(),
        mime_type: z.string().optional(),
        file_size: z.number().optional(),
      })
      .optional(),
    audio: z
      .object({
        file_id: z.string(),
        file_name: z.string().optional(),
        title: z.string().optional(),
        mime_type: z.string().optional(),
        file_size: z.number().optional(),
      })
      .optional(),
    voice: z
      .object({
        file_id: z.string(),
        mime_type: z.string().optional(),
        file_size: z.number().optional(),
      })
      .optional(),
    video_note: z
      .object({
        file_id: z.string(),
        file_size: z.number().optional(),
      })
      .optional(),
    animation: z
      .object({
        file_id: z.string(),
        file_name: z.string().optional(),
        mime_type: z.string().optional(),
        file_size: z.number().optional(),
      })
      .optional(),
    sticker: z
      .object({
        file_id: z.string(),
        emoji: z.string().optional(),
      })
      .optional(),
  })
  .passthrough();

const chatMemberEntrySchema = z
  .object({
    status: z.string(),
    user: telegramUserSchema,
    can_delete_messages: z.boolean().optional(),
    can_restrict_members: z.boolean().optional(),
    can_invite_users: z.boolean().optional(),
  })
  .passthrough();

const telegramUpdateSchema = z
  .object({
    update_id: z.number(),
    message: telegramMessageSchema.optional(),
    edited_message: telegramMessageSchema.optional(),
    channel_post: telegramMessageSchema.optional(),
    edited_channel_post: telegramMessageSchema.optional(),
    chat_member: z
      .object({
        chat: telegramChatSchema,
        from: telegramUserSchema,
        date: z.number(),
        old_chat_member: chatMemberEntrySchema,
        new_chat_member: chatMemberEntrySchema,
      })
      .passthrough()
      .optional(),
    my_chat_member: z
      .object({
        chat: telegramChatSchema,
        from: telegramUserSchema,
        date: z.number(),
        old_chat_member: chatMemberEntrySchema,
        new_chat_member: chatMemberEntrySchema,
      })
      .passthrough()
      .optional(),
    callback_query: z
      .object({
        id: z.string(),
        from: telegramUserSchema,
        data: z.string().optional(),
        message: telegramMessageSchema.optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

async function ensureTelegramPersonIdentity(
  admin: SupabaseClient,
  communityId: string,
  workspaceId: string,
  user: z.infer<typeof telegramUserSchema>,
  seenAtIso: string
): Promise<{ personId: string; identityId: string } | null> {
  if (user.is_bot) return null;

  const displayName =
    [user.first_name, user.last_name].filter(Boolean).join(" ").trim() ||
    user.username ||
    "Usuário Telegram";

  const { data: existing } = await admin
    .from("identities")
    .select("id, person_id")
    .eq("community_id", communityId)
    .eq("external_user_id", String(user.id))
    .maybeSingle();

  if (existing) {
    await Promise.all([
      admin
        .from("identities")
        .update({
          username: user.username ?? null,
          last_seen_at: seenAtIso,
        })
        .eq("id", existing.id),
      admin
        .from("people")
        .update({ display_name: displayName })
        .eq("id", existing.person_id),
    ]);
    return { personId: existing.person_id, identityId: existing.id };
  }

  const memberAllowance = await canMonitorNewMemberInWorkspace(admin, workspaceId);
  if (!memberAllowance.allowed) {
    return null;
  }

  const { data: person } = await admin
    .from("people")
    .insert({
      workspace_id: workspaceId,
      display_name: displayName,
      avatar_url: null,
      notes: "",
      tags: [],
    })
    .select("id")
    .single();

  if (!person) return null;

  const { data: identity } = await admin
    .from("identities")
    .upsert(
      {
        person_id: person.id,
        community_id: communityId,
        platform: "telegram",
        external_user_id: String(user.id),
        username: user.username ?? null,
        avatar_url: null,
        first_seen_at: seenAtIso,
        last_seen_at: seenAtIso,
      },
      { onConflict: "community_id,external_user_id" }
    )
    .select("id, person_id")
    .single();

  if (!identity) return null;
  return { personId: identity.person_id, identityId: identity.id };
}

export async function POST(
  request: Request,
  context: { params: Promise<{ communityId: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const { communityId } = parsedParams.data;
  const headerSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!headerSecret) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  const admin = createAdminClient();

  const { data: secretRow } = await admin
    .from("community_secrets")
    .select("webhook_secret_hash")
    .eq("community_id", communityId)
    .maybeSingle();

  const headerHash = hashSecretSha256(headerSecret);
  if (
    !secretRow?.webhook_secret_hash ||
    !timingSafeEqualStr(headerHash, String(secretRow.webhook_secret_hash))
  ) {
    return NextResponse.json({ error: "Token secreto inválido." }, { status: 401 });
  }

  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id, platform, external_id, name")
    .eq("id", communityId)
    .eq("platform", "telegram")
    .maybeSingle();

  if (!community) {
    return NextResponse.json({ error: "Comunidade não encontrada." }, { status: 404 });
  }

  let bodyJson: unknown;
  try {
    bodyJson = await request.json();
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  const parsedUpdate = telegramUpdateSchema.safeParse(bodyJson);
  if (!parsedUpdate.success) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const dedup = await isDuplicateTelegramUpdateDistributed(
    admin,
    community.id,
    parsedUpdate.data.update_id
  );
  if (dedup.duplicate) {
    return NextResponse.json({ ok: true, deduplicated: true });
  }

  try {
    // 1. Atualizações de status do próprio bot (my_chat_member)
    if (parsedUpdate.data.my_chat_member) {
      const mcm = parsedUpdate.data.my_chat_member;
      const newMember = mcm.new_chat_member;
      const status = newMember.status;

      // Chat privado: usuário bloqueou o bot → marca dm_blocked = true para parar DMs de renovação
      if (mcm.chat.type === "private") {
        if (status === "kicked" || status === "left") {
          await admin
            .from("identities")
            .update({ dm_blocked: true })
            .eq("community_id", community.id)
            .eq("external_user_id", String(mcm.chat.id));
        } else if (status === "member") {
          await admin
            .from("identities")
            .update({ dm_blocked: false })
            .eq("community_id", community.id)
            .eq("external_user_id", String(mcm.chat.id));
        }
        return NextResponse.json({ ok: true });
      }

      // Garante canal conhecido do chat para inspeção completa
      const chatTitle =
        mcm.chat.title || mcm.chat.username || `Chat ${mcm.chat.id}`;
      await admin.from("channels").upsert(
        {
          community_id: community.id,
          external_id: String(mcm.chat.id),
          name: chatTitle,
          type: mcm.chat.type,
        },
        { onConflict: "community_id,external_id" }
      );

      if (status === "left" || status === "kicked") {
        const issues: HealthIssue[] = [
          {
            code: "bot_removed",
            severity: "critical",
            message: `O bot foi removido ou expulso de "${chatTitle}".`,
            fixHint:
              "Adicione o bot novamente ao grupo/canal e promova-o a administrador.",
          },
        ];
        await admin
          .from("communities")
          .update({
            bot_status: "removed",
            health_issues: issues,
            last_health_check_at: new Date().toISOString(),
          })
          .eq("id", community.id);

        await dispatchWorkspaceNotification(admin, {
          workspaceId: community.workspace_id,
          communityId: community.id,
          type: "bot_offline",
          severity: "critical",
          title: `Bot Telegram removido de "${chatTitle}"`,
          body: `O bot da comunidade "${community.name}" foi removido ou expulso. Readicione-o como administrador.`,
          linkHref: ROUTES.comunidades,
          dedupKey: `tg-removed-${community.id}-${mcm.chat.id}`,
        });
      } else {
        await inspectTelegramCommunityHealth(admin, community.id).catch(
          () => undefined
        );
      }
      return NextResponse.json({ ok: true });
    }

    // 2. Atualizações de membros (chat_member)
    if (parsedUpdate.data.chat_member) {
      const cm = parsedUpdate.data.chat_member;
      const seenAt = new Date(cm.date * 1000).toISOString();
      const targetUser = cm.new_chat_member.user;
      const oldStatus = cm.old_chat_member.status;
      const newStatus = cm.new_chat_member.status;

      const ids = await ensureTelegramPersonIdentity(
        admin,
        community.id,
        community.workspace_id,
        targetUser,
        seenAt
      );

      const inactiveStatuses = new Set(["left", "kicked"]);
      const wasInactive = inactiveStatuses.has(oldStatus);
      const isNowInactive = inactiveStatuses.has(newStatus);

      const eventType =
        wasInactive && !isNowInactive
          ? "member.joined"
          : !wasInactive && isNowInactive
            ? "member.left"
            : "member.updated";

      await emitEvent(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        type: eventType,
        payload: {
          platform: "telegram",
          chat_id: String(cm.chat.id),
          external_user_id: String(targetUser.id),
          username: targetUser.username ?? null,
          person_id: ids?.personId ?? null,
          identity_id: ids?.identityId ?? null,
          old_status: oldStatus,
          new_status: newStatus,
        },
      });

      if (eventType === "member.joined" && !targetUser.is_bot) {
        await runTelegramAutomations(admin, {
          workspaceId: community.workspace_id,
          communityId: community.id,
          triggerEvent: "member.joined",
          chatExternalId: String(cm.chat.id),
          userExternalId: String(targetUser.id),
          username: targetUser.username ?? null,
        });
      }
    }

    // 2b. Callback query (fluxos de conversa ou botão de captcha)
    if (parsedUpdate.data.callback_query) {
      const cq = parsedUpdate.data.callback_query;
      if (cq.data) {
        const handledFlowCb = await handleTelegramFlowCallback(admin, community, {
          id: cq.id,
          data: cq.data,
          fromUserId: cq.from.id,
          username: cq.from.username ?? null,
        });
        if (handledFlowCb) {
          return NextResponse.json({ ok: true, flow: true });
        }
      }
      if (cq.data?.startsWith("cmdb:")) {
        const [, cmdId, btnIdxStr] = cq.data.split(":");
        const btnIdx = Number(btnIdxStr ?? -1);
        const bot = await getTelegramBotForCommunity(admin, community.id);
        if (cmdId && Number.isInteger(btnIdx) && btnIdx >= 0) {
          const { data: cmdRow } = await admin
            .from("commands")
            .select("*")
            .eq("id", cmdId)
            .eq("community_id", community.id)
            .maybeSingle();
          const comps = (cmdRow?.components_config ?? null) as CommandComponentsConfig | null;
          const btn = comps?.buttons?.[btnIdx];
          if (btn?.reply_text) {
            await bot.api
              .answerCallbackQuery(cq.id, {
                text: btn.reply_text.slice(0, 190),
                show_alert: btn.reply_text.length > 60,
              })
              .catch(() => undefined);
            if (cq.message?.chat?.id && btn.reply_text.length > 190) {
              await withTelegramRetry(
                () =>
                  bot.api.sendMessage(cq.message!.chat.id, btn.reply_text!, {
                    reply_parameters: cq.message?.message_id
                      ? { message_id: cq.message.message_id }
                      : undefined,
                  }),
                { rateLimitKey: String(cq.message.chat.id) }
              ).catch(() => undefined);
            }
            return NextResponse.json({ ok: true, command_button: true });
          }
        }
        await bot.api.answerCallbackQuery(cq.id).catch(() => undefined);
        return NextResponse.json({ ok: true });
      }
      if (cq.data?.startsWith("captcha:")) {
        await handleTelegramCaptchaCallback(
          admin,
          community.id,
          cq.data.slice(8),
          cq.from.id,
          cq.id
        );
      }
      return NextResponse.json({ ok: true });
    }

    // 3. Mensagens (novas ou editadas, inclusive channel_post e edited_channel_post) e migração de grupo -> supergrupo
    const isEdited = Boolean(
      !parsedUpdate.data.message &&
        !parsedUpdate.data.channel_post &&
        (parsedUpdate.data.edited_message || parsedUpdate.data.edited_channel_post)
    );
    const rawMsg =
      parsedUpdate.data.message ??
      parsedUpdate.data.channel_post ??
      parsedUpdate.data.edited_message ??
      parsedUpdate.data.edited_channel_post;

    if (!rawMsg) {
      await admin
        .from("communities")
        .update({ bot_status: "online" })
        .eq("id", community.id);
      return NextResponse.json({ ok: true });
    }

    // Fluxos no privado com o bot NÃO são salvos no Inbox
    if (!isEdited && rawMsg.chat.type === "private" && rawMsg.from && !rawMsg.from.is_bot) {
      const handledPrivate = await handleTelegramPrivateFlowMessage(
        admin,
        community,
        {
          chatId: String(rawMsg.chat.id),
          userId: String(rawMsg.from.id),
          username: rawMsg.from.username ?? null,
          text: rawMsg.text ?? rawMsg.caption ?? "",
        }
      );
      if (handledPrivate) {
        return NextResponse.json({ ok: true, flow_private: true });
      }
    }

    // Migração automática de chat_id quando grupo comum vira supergrupo
    if (rawMsg.migrate_to_chat_id || rawMsg.migrate_from_chat_id) {
      const oldChatId = rawMsg.migrate_from_chat_id
        ? String(rawMsg.migrate_from_chat_id)
        : String(rawMsg.chat.id);
      const newChatId = rawMsg.migrate_to_chat_id
        ? String(rawMsg.migrate_to_chat_id)
        : String(rawMsg.chat.id);

      await admin
        .from("channels")
        .update({
          external_id: newChatId,
          type: "supergroup",
        })
        .eq("community_id", community.id)
        .eq("external_id", oldChatId);

      // Atualiza também tópicos vinculados ao grupo migrado ("oldChatId:threadId" → "newChatId:threadId")
      const { data: topicChannels } = await admin
        .from("channels")
        .select("id, external_id")
        .eq("community_id", community.id)
        .like("external_id", `${oldChatId}:%`);

      for (const tch of topicChannels ?? []) {
        const suffix = tch.external_id.slice(oldChatId.length);
        await admin
          .from("channels")
          .update({
            external_id: `${newChatId}${suffix}`,
            parent_id: newChatId,
            parent_external_id: newChatId,
          })
          .eq("id", tch.id);
      }

      if (community.external_id === oldChatId) {
        await admin
          .from("communities")
          .update({ external_id: newChatId })
          .eq("id", community.id);
      }

      await recordAuditLog(admin, {
        workspaceId: community.workspace_id,
        actorId: "telegram-webhook",
        actorType: "system",
        action: "community.telegram_migrated",
        targetType: "community",
        targetId: community.id,
        metadata: { old_chat_id: oldChatId, new_chat_id: newChatId },
      });

      await dispatchWorkspaceNotification(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        type: "system",
        severity: "info",
        title: `Grupo "${community.name}" migrado para supergrupo`,
        body: `O ID do grupo mudou de ${oldChatId} para ${newChatId}. Canais, tópicos e planos foram atualizados.`,
        linkHref: ROUTES.comunidades,
        dedupKey: `tg-migrated-${community.id}-${newChatId}`,
      });

      return NextResponse.json({ ok: true, migrated_to: newChatId });
    }

    const normalized = normalizeTelegramMessage(
      community.external_id,
      rawMsg as TelegramUpdateMessage,
      isEdited
    );

    if (!normalized) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    const ingestResult = await ingestInboundMessage(
      admin,
      community.id,
      community.workspace_id,
      normalized
    );

    // Garante criação do tópico "Geral" caso cheguem tópicos no mesmo supergrupo
    if (normalized.threadExternalId && normalized.parentExternalId) {
      await admin
        .from("channels")
        .upsert(
          {
            community_id: community.id,
            external_id: normalized.parentExternalId,
            name: `${rawMsg.chat.title || "Grupo"} · Geral`,
            type: rawMsg.chat.type,
          },
          { onConflict: "community_id,external_id", ignoreDuplicates: true }
        );
    }

    // Download assíncrono para o bucket privado 'message-media': mensagem já aparece no Inbox imediatamente
    if (normalized.attachments.some((a) => a.url.startsWith("tg://file/"))) {
      void hydrateTelegramMessageMedia(
        admin,
        community.workspace_id,
        community.id,
        ingestResult.messageId,
        normalized.attachments
      );
    }

    await admin
      .from("communities")
      .update({ bot_status: "online" })
      .eq("id", community.id);

    // Se for edição de mensagem, apenas atualiza no banco sem re-executar comandos/automações
    if (isEdited) {
      return NextResponse.json({ ok: true, edited: true });
    }

    const replyTarget = parseTelegramChannelRef(normalized.channelExternalId);

    // Executa comando automático caso tenha dado match
    if (ingestResult.matchedCommand) {
      const matchedCmd = ingestResult.matchedCommand;
      const bot = await getTelegramBotForCommunity(admin, community.id);
      const replyNumId = parseTelegramNumericMessageId(
        normalized.externalMessageId
      );
      const embedCfg = (matchedCmd.embed_config ?? null) as CommandEmbedConfig | null;
      const compsCfg = (matchedCmd.components_config ?? null) as CommandComponentsConfig | null;
      const messageText = embedCfg
        ? formatRichCommandAsTelegramHtml({
            response_text: matchedCmd.response_text,
            embed_config: embedCfg,
          })
        : matchedCmd.response_text;

      let replyKb: InlineKeyboard | undefined;
      if (compsCfg?.buttons && compsCfg.buttons.length > 0) {
        const kb = new InlineKeyboard();
        const cols = Math.max(1, Math.min(5, Number(compsCfg.colunas ?? 2)));
        compsCfg.buttons.forEach((b, idx) => {
          if (idx > 0 && idx % cols === 0) kb.row();
          const lbl = `${b.emoji ? `${b.emoji} ` : ""}${b.label}`.slice(0, 64);
          if (b.style === "link" && b.url) {
            kb.url(lbl, b.url);
          } else {
            kb.text(lbl, `cmdb:${matchedCmd.id}:${idx}`);
          }
        });
        replyKb = kb;
      }

      const sent = await withTelegramRetry(
        () =>
          bot.api.sendMessage(
            replyTarget.chatId,
            messageText,
            {
              ...(embedCfg ? { parse_mode: "HTML" as const } : {}),
              ...(replyKb ? { reply_markup: replyKb } : {}),
              ...(replyTarget.threadId
                ? { message_thread_id: replyTarget.threadId }
                : {}),
              ...(replyNumId !== undefined
                ? { reply_parameters: { message_id: replyNumId } }
                : {}),
            }
          ),
        {
          rateLimitKey: replyTarget.chatId,
          isGroup: replyTarget.chatId.startsWith("-"),
        }
      );

      await admin.rpc("increment_command_uses", {
        cmd_id: ingestResult.matchedCommand.id,
      });

      const cmdOutExtId = formatTelegramExternalMessageId(
        replyTarget.chatId,
        sent.message_id
      );

      const { data: replySaved } = await admin
        .from("messages")
        .upsert(
          {
            community_id: community.id,
            channel_id: ingestResult.channelId,
            identity_id: null,
            external_message_id: cmdOutExtId,
            thread_external_id: replyTarget.threadId
              ? String(replyTarget.threadId)
              : null,
            content: ingestResult.matchedCommand.response_text,
            attachments: [],
            embeds: [],
            direction: "out",
            reply_to: ingestResult.messageId,
            created_at: new Date(sent.date * 1000).toISOString(),
          },
          { onConflict: "community_id,external_message_id" }
        )
        .select("id")
        .single();

      await emitEvent(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        type: "command.used",
        payload: {
          command_id: ingestResult.matchedCommand.id,
          trigger: ingestResult.matchedCommand.trigger,
          channel_id: ingestResult.channelId,
          identity_id: ingestResult.identityId,
          platform: "telegram",
        },
      });

      await emitEvent(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        type: "message.created",
        payload: {
          message_id: replySaved?.id ?? null,
          channel_id: ingestResult.channelId,
          platform: "telegram",
          direction: "out",
          content: ingestResult.matchedCommand.response_text,
          external_message_id: String(sent.message_id),
        },
      });
    }

    // Executa gatilhos de fluxo em grupo/supergrupo/canal (inclusive channel_post sem from)
    if (!rawMsg.from?.is_bot && rawMsg.chat.type !== "private" && normalized.content.trim()) {
      try {
        await maybeSendTelegramGroupFlowTrigger(admin, community, {
          chatExternalId: normalized.channelExternalId,
          messageExternalId: normalized.externalMessageId,
          content: normalized.content,
        });
      } catch (flowErr) {
        await recordAuditLog(admin, {
          workspaceId: community.workspace_id,
          actorId: "telegram-webhook",
          actorType: "system",
          action: "flow.trigger_error",
          targetType: "channel",
          targetId: ingestResult.channelId,
          metadata: {
            platform: "telegram",
            error:
              flowErr instanceof Error
                ? flowErr.message
                : "Erro ao disparar fluxo",
          },
        }).catch(() => undefined);
      }
    }

    // Executa automações no Telegram
    if (rawMsg.from && !rawMsg.from.is_bot) {

      await runTelegramAutomations(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        triggerEvent: "message.created",
        chatExternalId: normalized.channelExternalId,
        userExternalId: normalized.externalUserId,
        username: normalized.username ?? null,
        messageExternalId: normalized.externalMessageId,
        messageId: ingestResult.messageId,
        content: normalized.content,
      });

      if (!ingestResult.matchedCommand && normalized.content.trim()) {
        const aiResult = await analyzeInboundWithAi(admin, {
          workspaceId: community.workspace_id,
          communityId: community.id,
          channelId: ingestResult.channelId,
          messageId: ingestResult.messageId,
          externalUserId: normalized.externalUserId,
          content: normalized.content,
        });

        if (aiResult.faqAnswer) {
          const bot = await getTelegramBotForCommunity(admin, community.id);
          const faqReplyNumId = parseTelegramNumericMessageId(
            normalized.externalMessageId
          );
          const sentFaq = await withTelegramRetry(
            () =>
              bot.api.sendMessage(replyTarget.chatId, aiResult.faqAnswer!, {
                ...(replyTarget.threadId
                  ? { message_thread_id: replyTarget.threadId }
                  : {}),
                ...(faqReplyNumId !== undefined
                  ? { reply_parameters: { message_id: faqReplyNumId } }
                  : {}),
              }),
            {
              rateLimitKey: replyTarget.chatId,
              isGroup: replyTarget.chatId.startsWith("-"),
            }
          );

          await admin.from("messages").upsert(
            {
              community_id: community.id,
              channel_id: ingestResult.channelId,
              identity_id: null,
              external_message_id: formatTelegramExternalMessageId(
                replyTarget.chatId,
                sentFaq.message_id
              ),
              thread_external_id: replyTarget.threadId
                ? String(replyTarget.threadId)
                : null,
              content: aiResult.faqAnswer,
              attachments: [],
              embeds: [],
              direction: "out",
              reply_to: ingestResult.messageId,
              created_at: new Date(sentFaq.date * 1000).toISOString(),
            },
            { onConflict: "community_id,external_message_id" }
          );
        }
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[Telegram Webhook Error]", err);
    return NextResponse.json(
      { error: "Falha ao processar atualização." },
      { status: 500 }
    );
  }
}
