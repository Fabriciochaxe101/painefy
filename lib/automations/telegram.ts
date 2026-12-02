import type { SupabaseClient } from "@supabase/supabase-js";
import { InlineKeyboard } from "grammy";
import {
  getTelegramBotForCommunity,
  parseTelegramChannelRef,
  withTelegramRetry,
} from "@/lib/adapters/telegram";
import { emitEvent } from "@/lib/events";
import {
  REACTIVE_AUTOMATION_ACTION_TYPES,
  canonicalizeActionType,
} from "@/lib/automations/actions";
import { validateSafeWebhookUrl } from "@/lib/security/ssrf";

export const TELEGRAM_REACTIVE_ACTION_TYPES = REACTIVE_AUTOMATION_ACTION_TYPES;

interface AutomationAction {
  type: string;
  channel_id?: string;
  text?: string;
  role_id?: string;
  duration_minutes?: number;
  url?: string;
}

interface AutomationRow {
  id: string;
  name: string;
  trigger_event: string;
  conditions: Record<string, unknown>;
  actions: AutomationAction[];
}

const URL_REGEX = /https?:\/\/([^\s/]+)/gi;

function hasDisallowedLink(text: string, allowedDomains: string[]): boolean {
  const matches = Array.from(text.matchAll(URL_REGEX));
  if (matches.length === 0) return false;
  const normalizedAllowed = allowedDomains.map((d) => d.trim().toLowerCase()).filter(Boolean);
  if (normalizedAllowed.length === 0) return true;

  return matches.some((m) => {
    const host = (m[1] ?? "").toLowerCase();
    return !normalizedAllowed.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`)
    );
  });
}

export async function runTelegramAutomations(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    communityId: string;
    triggerEvent: "member.joined" | "message.created";
    chatExternalId: string;
    userExternalId: string;
    username?: string | null;
    messageExternalId?: string;
    messageId?: string;
    content?: string;
  }
): Promise<void> {
  const { data: automations } = await admin
    .from("automations")
    .select("id, name, trigger_event, conditions, actions")
    .eq("workspace_id", input.workspaceId)
    .eq("trigger_event", input.triggerEvent)
    .eq("enabled", true)
    .or(`community_id.eq.${input.communityId},community_id.is.null`);

  if (!automations || automations.length === 0) return;

  for (const auto of automations as AutomationRow[]) {
    const cond = auto.conditions ?? {};

    if (input.triggerEvent === "message.created" && cond.kind === "anti_link") {
      const allowed = Array.isArray(cond.allowed_domains)
        ? (cond.allowed_domains as string[])
        : [];
      if (!input.content || !hasDisallowedLink(input.content, allowed)) {
        continue;
      }
    }

    if (input.triggerEvent === "message.created" && cond.kind === "contains_text") {
      const needle = String(cond.text ?? "").trim().toLowerCase();
      if (!needle || !input.content?.toLowerCase().includes(needle)) {
        continue;
      }
    }

    if (input.triggerEvent === "message.created" && cond.kind === "anti_spam") {
      // Lista de isentos configurável (user IDs / cargos de confiança) + admins do grupo
      const exemptUsers = Array.isArray(cond.exempt_user_ids)
        ? (cond.exempt_user_ids as string[])
        : [];
      if (exemptUsers.includes(input.userExternalId)) {
        continue;
      }

      const windowSec = Number(cond.window_seconds ?? 10);
      const threshold = Number(cond.repeat_count ?? 4);
      const sinceIso = new Date(Date.now() - windowSec * 1000).toISOString();

      const { data: recentMsgs } = await admin
        .from("messages")
        .select("id, external_message_id, content, identities!inner(external_user_id)")
        .eq("community_id", input.communityId)
        .eq("identities.external_user_id", input.userExternalId)
        .gte("created_at", sinceIso)
        .limit(20);

      const currentNorm = (input.content ?? "").trim().toLowerCase();
      const list = recentMsgs ?? [];
      const sameCount = currentNorm
        ? list.filter((m) => m.content.trim().toLowerCase() === currentNorm)
            .length
        : 0;

      if (sameCount < threshold && list.length < threshold + 2) {
        continue;
      }

      // Isenta automaticamente administradores do chat no Telegram
      try {
        const botCheck = await getTelegramBotForCommunity(admin, input.communityId);
        const { chatId: parsedChat } = parseTelegramChannelRef(input.chatExternalId);
        const member = await botCheck.api.getChatMember(
          parsedChat,
          Number(input.userExternalId)
        );
        if (member.status === "creator" || member.status === "administrator") {
          continue;
        }
      } catch {
        // Prossegue se getChatMember falhar
      }
    }

    try {
      const bot = await getTelegramBotForCommunity(admin, input.communityId);
      const { chatId, threadId } = parseTelegramChannelRef(input.chatExternalId);
      const isGroup = chatId.startsWith("-");

      for (const action of auto.actions ?? []) {
        const canonicalType = canonicalizeActionType(action.type);
        if (!canonicalType) continue;

        if (canonicalType === "delete_message" && input.messageExternalId) {
          await withTelegramRetry(
            () =>
              bot.api.deleteMessage(chatId, Number(input.messageExternalId)),
            { rateLimitKey: chatId, isGroup }
          ).catch(() => undefined);
        }

        if (canonicalType === "send_message" && action.text) {
          const rendered = action.text
            .replace(/\{user\}|\{\{usuario\}\}/gi, input.username ? `@${input.username}` : "membro");
          await withTelegramRetry(
            () =>
              bot.api.sendMessage(chatId, rendered, {
                ...(threadId ? { message_thread_id: threadId } : {}),
              }),
            { rateLimitKey: chatId, isGroup }
          ).catch(() => undefined);
        }

        if (canonicalType === "send_dm" && action.text && input.userExternalId) {
          const rendered = action.text
            .replace(/\{user\}|\{\{usuario\}\}/gi, input.username ? `@${input.username}` : "membro");
          await withTelegramRetry(
            () => bot.api.sendMessage(input.userExternalId, rendered),
            { rateLimitKey: input.userExternalId, isGroup: false }
          ).catch(() => undefined);
        }

        if (canonicalType === "mute" && input.userExternalId) {
          const mins = Number(action.duration_minutes ?? 10);
          const untilDate = Math.floor(Date.now() / 1000) + mins * 60;
          await withTelegramRetry(
            () =>
              bot.api.restrictChatMember(
                chatId,
                Number(input.userExternalId),
                { can_send_messages: false },
                { until_date: untilDate }
              ),
            { rateLimitKey: chatId, isGroup }
          ).catch(() => undefined);
        }

        if (canonicalType === "kick" && input.userExternalId) {
          await withTelegramRetry(
            async () => {
              await bot.api.banChatMember(chatId, Number(input.userExternalId));
              await bot.api.unbanChatMember(chatId, Number(input.userExternalId), {
                only_if_banned: true,
              });
            },
            { rateLimitKey: chatId, isGroup }
          ).catch(() => undefined);
        }

        if (canonicalType === "ban" && input.userExternalId) {
          await withTelegramRetry(
            () => bot.api.banChatMember(chatId, Number(input.userExternalId)),
            { rateLimitKey: chatId, isGroup }
          ).catch(() => undefined);
        }

        if (canonicalType === "call_webhook" && action.url) {
          const safeCheck = await validateSafeWebhookUrl(action.url);
          if (safeCheck.safe) {
            await fetch(safeCheck.url.toString(), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                automation_id: auto.id,
                trigger_event: input.triggerEvent,
                community_id: input.communityId,
                platform: "telegram",
                user_external_id: input.userExternalId,
              }),
              signal: AbortSignal.timeout(5000),
            }).catch(() => undefined);
          }
        }

        if (canonicalType === "telegram_captcha") {
          const expiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
          await withTelegramRetry(
            () =>
              bot.api.restrictChatMember(chatId, Number(input.userExternalId), {
                can_send_messages: false,
                can_send_audios: false,
                can_send_documents: false,
                can_send_photos: false,
                can_send_videos: false,
                can_send_other_messages: false,
              }),
            { rateLimitKey: chatId, isGroup }
          ).catch(() => undefined);

          const { data: captchaRow } = await admin
            .from("telegram_captchas")
            .insert({
              community_id: input.communityId,
              chat_external_id: chatId,
              user_external_id: input.userExternalId,
              status: "pending",
              expires_at: expiresAt,
            })
            .select("id")
            .single();

          if (captchaRow) {
            const kb = new InlineKeyboard().text(
              "Sou humano · Liberar acesso",
              `captcha:${captchaRow.id}`
            );
            const sent = await withTelegramRetry(
              () =>
                bot.api.sendMessage(
                  chatId,
                  `Olá${input.username ? ` @${input.username}` : ""}! Clique no botão abaixo em até 2 minutos para confirmar que não é um robô.`,
                  {
                    ...(threadId ? { message_thread_id: threadId } : {}),
                    reply_markup: kb,
                  }
                ),
              { rateLimitKey: chatId, isGroup }
            ).catch(() => null);

            if (sent) {
              await admin
                .from("telegram_captchas")
                .update({ message_external_id: String(sent.message_id) })
                .eq("id", captchaRow.id);
            }
          }
        }
      }

      await admin.rpc("increment_automation_runs", { auto_id: auto.id });
      await emitEvent(admin, {
        workspaceId: input.workspaceId,
        communityId: input.communityId,
        type: "automation.ran",
        payload: {
          automation_id: auto.id,
          name: auto.name,
          trigger_event: auto.trigger_event,
          platform: "telegram",
        },
      });
    } catch (err) {
      console.warn("[Telegram Automations Error]", err);
    }
  }
}

export async function handleTelegramCaptchaCallback(
  admin: SupabaseClient,
  communityId: string,
  captchaId: string,
  fromUserId: number,
  callbackQueryId: string
): Promise<void> {
  const bot = await getTelegramBotForCommunity(admin, communityId);

  const { data: captcha } = await admin
    .from("telegram_captchas")
    .select("*")
    .eq("id", captchaId)
    .eq("community_id", communityId)
    .eq("status", "pending")
    .maybeSingle();

  if (!captcha) {
    await bot.api
      .answerCallbackQuery(callbackQueryId, {
        text: "Esta verificação já foi concluída ou expirou.",
        show_alert: true,
      })
      .catch(() => undefined);
    return;
  }

  if (String(fromUserId) !== captcha.user_external_id) {
    await bot.api
      .answerCallbackQuery(callbackQueryId, {
        text: "Este botão pertence a outro membro.",
        show_alert: true,
      })
      .catch(() => undefined);
    return;
  }

  await withTelegramRetry(() =>
    bot.api.restrictChatMember(captcha.chat_external_id, fromUserId, {
      can_send_messages: true,
      can_send_audios: true,
      can_send_documents: true,
      can_send_photos: true,
      can_send_videos: true,
      can_send_polls: true,
      can_send_other_messages: true,
    })
  );

  await admin
    .from("telegram_captchas")
    .update({ status: "verified" })
    .eq("id", captcha.id);

  await bot.api
    .answerCallbackQuery(callbackQueryId, {
      text: "Verificação confirmada! Bem-vindo ao grupo.",
    })
    .catch(() => undefined);

  if (captcha.message_external_id) {
    await bot.api
      .deleteMessage(
        captcha.chat_external_id,
        Number(captcha.message_external_id)
      )
      .catch(() => undefined);
  }
}
