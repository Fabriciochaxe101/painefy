import { Bot, GrammyError, InputFile } from "grammy";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  HealthIssue,
  MessageAttachment,
  OutboxItem,
} from "@/lib/types/database";
import type {
  NormalizedInboundMessage,
  OutboxExecutionResult,
} from "@/lib/adapters/types";
import { decryptSecret } from "@/lib/security/crypto";
import { formatPlatformError } from "@/lib/security/errors";
import { emitEvent } from "@/lib/events";
import { dispatchWorkspaceNotification } from "@/lib/notifications/server";
import { reportError } from "@/lib/observability/sentry";
import { ROUTES } from "@/lib/routes";

export const TELEGRAM_ALLOWED_UPDATES = [
  "message",
  "edited_message",
  "channel_post",
  "callback_query",
  "chat_member",
  "my_chat_member",
] as const;

export interface TelegramUpdateMessage {
  message_id: number;
  message_thread_id?: number;
  date: number;
  edit_date?: number;
  text?: string;
  caption?: string;
  migrate_to_chat_id?: number;
  migrate_from_chat_id?: number;
  forum_topic_created?: { name?: string };
  forum_topic_edited?: { name?: string };
  from?: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  chat: {
    id: number;
    type: "private" | "group" | "supergroup" | "channel";
    title?: string;
    username?: string;
    first_name?: string;
    last_name?: string;
  };
  reply_to_message?: {
    message_id: number;
  };
  photo?: Array<{ file_id: string; file_size?: number }>;
  document?: {
    file_id: string;
    file_name?: string;
    mime_type?: string;
    file_size?: number;
  };
  video?: {
    file_id: string;
    file_name?: string;
    mime_type?: string;
    file_size?: number;
  };
  audio?: {
    file_id: string;
    file_name?: string;
    title?: string;
    mime_type?: string;
    file_size?: number;
  };
  voice?: {
    file_id: string;
    mime_type?: string;
    file_size?: number;
  };
  video_note?: {
    file_id: string;
    file_size?: number;
  };
  animation?: {
    file_id: string;
    file_name?: string;
    mime_type?: string;
    file_size?: number;
  };
  sticker?: {
    file_id: string;
    emoji?: string;
    is_animated?: boolean;
    is_video?: boolean;
  };
}

const SLEEP_MS = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

const MAX_TELEGRAM_BOT_FILE_BYTES = 20 * 1024 * 1024;
const MESSAGE_MEDIA_BUCKET = "message-media";
const TG_COMMAND_REGEX = /^[a-z0-9_]{1,32}$/;

export function parseTelegramChannelRef(externalId: string): {
  chatId: string;
  threadId?: number;
} {
  const [chatId, rawThread] = externalId.split(":");
  if (rawThread && /^\d+$/.test(rawThread)) {
    return { chatId, threadId: Number(rawThread) };
  }
  return { chatId };
}

/**
 * Reserva slot distribuído no Postgres (30/s global, 1/s chat, 20/min grupo).
 * Caso ainda não tenha sido aplicada a migration 0020, permite prosseguir graciosamente.
 */
export async function reserveTelegramRateSlot(
  admin: SupabaseClient,
  communityId: string,
  chatId: string,
  isGroup: boolean
): Promise<{ allowed: boolean; nextAvailableAt: string }> {
  try {
    const { data, error } = await admin.rpc("reserve_telegram_send_slot", {
      p_community_id: communityId,
      p_chat_id: chatId,
      p_is_group: isGroup,
    });
    if (error || !data) {
      return { allowed: true, nextAvailableAt: new Date().toISOString() };
    }
    const row = Array.isArray(data) ? data[0] : data;
    return {
      allowed: Boolean(row?.allowed ?? true),
      nextAvailableAt: String(
        row?.next_available_at ?? new Date().toISOString()
      ),
    };
  } catch {
    return { allowed: true, nextAvailableAt: new Date().toISOString() };
  }
}

export class TelegramRateLimitError extends Error {
  retryAfterSec: number;
  constructor(retryAfterSec: number) {
    super(`Telegram 429 retry_after=${retryAfterSec}s`);
    this.retryAfterSec = retryAfterSec;
  }
}

/**
 * Executa chamadas da API do Telegram propagando `TelegramRateLimitError` em HTTP 429
 * sem teto artificial para que o processador reagende `next_attempt_at` sem queimar tentativas.
 */
export async function withTelegramRetry<T>(
  fn: () => Promise<T>,
  options?: {
    maxAttempts?: number;
    rateLimitKey?: string;
    isGroup?: boolean;
  }
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 2;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (err instanceof GrammyError && err.error_code === 429) {
        const retryAfterSec = Math.max(1, err.parameters?.retry_after ?? 5);
        throw new TelegramRateLimitError(retryAfterSec);
      }
      if (
        attempt < maxAttempts &&
        err instanceof Error &&
        /timeout|network|fetch/i.test(err.message)
      ) {
        await SLEEP_MS(attempt * 800);
        continue;
      }
      break;
    }
  }
  throw lastError;
}

export async function getTelegramTokenForCommunity(
  admin: SupabaseClient,
  communityId: string
): Promise<string> {
  const { data: secret, error } = await admin
    .from("community_secrets")
    .select("encrypted_bot_token")
    .eq("community_id", communityId)
    .single();

  if (error || !secret) {
    throw new Error(
      "Token do bot do Telegram não encontrado. Reconecte o bot em Comunidades."
    );
  }

  return decryptSecret(secret.encrypted_bot_token);
}

export async function getTelegramBotForCommunity(
  admin: SupabaseClient,
  communityId: string
): Promise<Bot> {
  const token = await getTelegramTokenForCommunity(admin, communityId);
  return new Bot(token);
}

function buildPendingMediaAttachment(
  fileId: string,
  name: string,
  contentType: string,
  size?: number,
  extra?: Partial<MessageAttachment>
): MessageAttachment {
  if (size && size > MAX_TELEGRAM_BOT_FILE_BYTES) {
    return {
      url: `tg://too-large/${fileId}`,
      name: `${name} (> 20 MB, abrir no Telegram)`,
      contentType,
      size,
      tooLarge: true,
      ...extra,
    };
  }
  return {
    url: `tg://file/${fileId}`,
    name,
    contentType,
    size,
    pendingMedia: true,
    ...extra,
  };
}

export function normalizeTelegramMessage(
  communityExternalId: string,
  msg: TelegramUpdateMessage,
  isEdited = false
): NormalizedInboundMessage | null {
  if (msg.from?.is_bot) return null;

  const attachments: MessageAttachment[] = [];
  let fallbackLabel = "";

  if (msg.photo && msg.photo.length > 0) {
    const largest = msg.photo[msg.photo.length - 1];
    attachments.push(
      buildPendingMediaAttachment(
        largest.file_id,
        "imagem.jpg",
        "image/jpeg",
        largest.file_size
      )
    );
    if (!msg.caption && !msg.text) fallbackLabel = "[Imagem]";
  } else if (msg.document) {
    attachments.push(
      buildPendingMediaAttachment(
        msg.document.file_id,
        msg.document.file_name || "Documento",
        msg.document.mime_type || "application/octet-stream",
        msg.document.file_size
      )
    );
    if (!msg.caption && !msg.text) {
      fallbackLabel = `[Arquivo: ${msg.document.file_name || "documento"}]`;
    }
  } else if (msg.video) {
    attachments.push(
      buildPendingMediaAttachment(
        msg.video.file_id,
        msg.video.file_name || "video.mp4",
        msg.video.mime_type || "video/mp4",
        msg.video.file_size
      )
    );
    if (!msg.caption && !msg.text) fallbackLabel = "[Vídeo]";
  } else if (msg.audio) {
    attachments.push(
      buildPendingMediaAttachment(
        msg.audio.file_id,
        msg.audio.file_name || msg.audio.title || "audio.mp3",
        msg.audio.mime_type || "audio/mpeg",
        msg.audio.file_size
      )
    );
    if (!msg.caption && !msg.text) fallbackLabel = "[Áudio]";
  } else if (msg.voice) {
    attachments.push(
      buildPendingMediaAttachment(
        msg.voice.file_id,
        "mensagem-de-voz.ogg",
        msg.voice.mime_type || "audio/ogg",
        msg.voice.file_size
      )
    );
    if (!msg.caption && !msg.text) fallbackLabel = "[Mensagem de voz]";
  } else if (msg.video_note) {
    attachments.push(
      buildPendingMediaAttachment(
        msg.video_note.file_id,
        "video_recado.mp4",
        "video/mp4",
        msg.video_note.file_size
      )
    );
    if (!msg.caption && !msg.text) fallbackLabel = "[Vídeo curto]";
  } else if (msg.animation) {
    attachments.push(
      buildPendingMediaAttachment(
        msg.animation.file_id,
        msg.animation.file_name || "animacao.mp4",
        msg.animation.mime_type || "video/mp4",
        msg.animation.file_size,
        { animated: true }
      )
    );
    if (!msg.caption && !msg.text) fallbackLabel = "[GIF]";
  } else if (msg.sticker) {
    const isAnimated = Boolean(msg.sticker.is_animated || msg.sticker.is_video);
    attachments.push(
      buildPendingMediaAttachment(
        msg.sticker.file_id,
        isAnimated ? "sticker-animado.tgs" : "sticker.webp",
        isAnimated ? "application/x-tgsticker" : "image/webp",
        undefined,
        { animated: isAnimated }
      )
    );
    fallbackLabel = msg.sticker.emoji
      ? `[Sticker ${msg.sticker.emoji}]`
      : "[Sticker]";
  }

  const topicEventName =
    msg.forum_topic_edited?.name || msg.forum_topic_created?.name || null;

  const content =
    msg.text ??
    msg.caption ??
    (topicEventName ? `[Tópico: ${topicEventName}]` : fallbackLabel);
  if (!content && attachments.length === 0) return null;

  const senderName =
    [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") ||
    msg.from?.username ||
    "Usuário Telegram";

  const baseChatName =
    msg.chat.title ||
    [msg.chat.first_name, msg.chat.last_name].filter(Boolean).join(" ") ||
    msg.chat.username ||
    `Chat ${msg.chat.id}`;

  const threadId = msg.message_thread_id ? String(msg.message_thread_id) : null;
  const channelExternalId = threadId
    ? `${msg.chat.id}:${threadId}`
    : String(msg.chat.id);
  const channelName = threadId
    ? topicEventName || `Tópico #${threadId}`
    : baseChatName;

  return {
    platform: "telegram",
    communityExternalId,
    channelExternalId,
    parentExternalId: threadId ? String(msg.chat.id) : null,
    threadExternalId: threadId,
    channelName,
    channelType: threadId ? "thread" : msg.chat.type,
    externalMessageId: String(msg.message_id),
    externalUserId: String(msg.from?.id ?? msg.chat.id),
    username: msg.from?.username ?? null,
    displayName: senderName,
    avatarUrl: null,
    authorIsBot: Boolean(msg.from?.is_bot),
    content,
    attachments,
    replyToExternalId: msg.reply_to_message
      ? String(msg.reply_to_message.message_id)
      : null,
    editedAt: isEdited
      ? new Date((msg.edit_date ?? msg.date) * 1000).toISOString()
      : null,
    createdAt: new Date(msg.date * 1000).toISOString(),
  };
}

/**
 * Baixa arquivos do Telegram (`getFile`) de forma assíncrona após a mensagem ser exibida no Inbox
 * e salva no bucket PRIVADO `message-media` com caminho `workspace/community/message/arquivo`.
 */
export async function hydrateTelegramMessageMedia(
  admin: SupabaseClient,
  workspaceId: string,
  communityId: string,
  messageId: string,
  attachments: MessageAttachment[]
): Promise<void> {
  const hasPending = attachments.some(
    (a) => a.url.startsWith("tg://file/") && !a.tooLarge
  );
  if (!hasPending) return;

  let token: string;
  try {
    token = await getTelegramTokenForCommunity(admin, communityId);
  } catch {
    return;
  }
  const bot = new Bot(token);

  const updated: MessageAttachment[] = [];
  for (const att of attachments) {
    if (!att.url.startsWith("tg://file/") || att.tooLarge) {
      updated.push({ ...att, pendingMedia: false });
      continue;
    }

    const fileId = att.url.slice("tg://file/".length);
    try {
      const fileInfo = await bot.api.getFile(fileId);
      if (!fileInfo.file_path) {
        updated.push({ ...att, pendingMedia: false });
        continue;
      }

      if (fileInfo.file_size && fileInfo.file_size > MAX_TELEGRAM_BOT_FILE_BYTES) {
        updated.push({
          ...att,
          url: `tg://too-large/${fileId}`,
          name: `${att.name ?? "Arquivo"} (> 20 MB, abrir no Telegram)`,
          size: fileInfo.file_size,
          tooLarge: true,
          pendingMedia: false,
        });
        continue;
      }

      const fileUrl = `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}`;
      const res = await fetch(fileUrl, { signal: AbortSignal.timeout(25_000) });
      if (!res.ok) {
        updated.push({ ...att, pendingMedia: false });
        continue;
      }

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > MAX_TELEGRAM_BOT_FILE_BYTES) {
        updated.push({
          ...att,
          url: `tg://too-large/${fileId}`,
          name: `${att.name ?? "Arquivo"} (> 20 MB, abrir no Telegram)`,
          size: buf.byteLength,
          tooLarge: true,
          pendingMedia: false,
        });
        continue;
      }

      const extMatch = fileInfo.file_path.match(/\.([a-zA-Z0-9]{1,8})$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : "bin";
      const safeFileId = fileId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
      const storagePath = `${workspaceId}/${communityId}/${messageId}/${safeFileId}.${ext}`;

      const { error: uploadErr } = await admin.storage
        .from(MESSAGE_MEDIA_BUCKET)
        .upload(storagePath, buf, {
          contentType: att.contentType || "application/octet-stream",
          upsert: true,
        });

      if (uploadErr) {
        updated.push({ ...att, pendingMedia: false });
        continue;
      }

      updated.push({
        ...att,
        url: `/api/media/${storagePath}`,
        size: buf.byteLength,
        pendingMedia: false,
      });
    } catch {
      updated.push({ ...att, pendingMedia: false });
    }
  }

  await admin
    .from("messages")
    .update({ attachments: updated })
    .eq("id", messageId);
}

/**
 * Sincroniza comandos válidos do Telegram (somente [a-z0-9_], 1..32 chars, descrição 1..256, máx 100)
 * retornando eventuais triggers ignorados para exibir aviso claro na UI.
 */
export async function syncTelegramBotCommands(
  admin: SupabaseClient,
  communityId: string
): Promise<{
  synced: number;
  skipped: Array<{ trigger: string; reason: string }>;
}> {
  const bot = await getTelegramBotForCommunity(admin, communityId);

  const { data: rows } = await admin
    .from("commands")
    .select("trigger, response_text")
    .eq("community_id", communityId)
    .eq("enabled", true)
    .in("platform_scope", ["all", "telegram"])
    .order("created_at", { ascending: true });

  const seen = new Set<string>();
  const tgCommands: Array<{ command: string; description: string }> = [];
  const skipped: Array<{ trigger: string; reason: string }> = [];

  for (const row of rows ?? []) {
    const raw = row.trigger.trim();
    const cleaned = raw.replace(/^\/+/, "").split("@")[0].trim();

    if (!TG_COMMAND_REGEX.test(cleaned)) {
      skipped.push({
        trigger: raw,
        reason:
          "Use apenas letras minúsculas, números e underline (_), de 1 a 32 caracteres, sem '!' ou espaços.",
      });
      continue;
    }

    if (seen.has(cleaned)) continue;
    seen.add(cleaned);

    const desc = row.response_text
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 256);

    if (!desc) {
      skipped.push({
        trigger: raw,
        reason: "Descrição vazia (exige 1 a 256 caracteres).",
      });
      continue;
    }

    tgCommands.push({ command: cleaned, description: desc });
    if (tgCommands.length >= 100) break;
  }

  await bot.api.setMyCommands(tgCommands);
  return { synced: tgCommands.length, skipped };
}

/**
 * Inspeciona saúde e permissões do bot Telegram (getMe + getWebhookInfo + admin nos chats)
 * e emite alertas deduplicados no sino quando houver problemas.
 */
export async function inspectTelegramCommunityHealth(
  admin: SupabaseClient,
  communityId: string
): Promise<{
  bot_status: "online" | "offline" | "error";
  health_issues: HealthIssue[];
}> {
  const issues: HealthIssue[] = [];
  const { data: commInfo } = await admin
    .from("communities")
    .select("workspace_id, name")
    .eq("id", communityId)
    .maybeSingle();

  const bot = await getTelegramBotForCommunity(admin, communityId);

  let me;
  try {
    me = await bot.api.getMe();
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Erro ao validar bot";
    const isInvalidToken = /401|unauthorized/i.test(errMsg);

    issues.push({
      code: isInvalidToken ? "token_invalid" : "telegram_api_error",
      severity: "critical",
      message: isInvalidToken
        ? "Token do bot Telegram inválido ou revogado pelo @BotFather."
        : `Falha ao consultar API do Telegram: ${errMsg}`,
      fixHint: isInvalidToken
        ? "Gere um novo token no @BotFather (/revoke) e atualize a conexão da comunidade."
        : "Tente verificar novamente em alguns segundos.",
    });

    await admin
      .from("communities")
      .update({
        bot_status: "error",
        health_issues: issues,
        last_health_check_at: new Date().toISOString(),
      })
      .eq("id", communityId);

    if (isInvalidToken && commInfo) {
      await dispatchWorkspaceNotification(admin, {
        workspaceId: commInfo.workspace_id,
        communityId,
        type: "token_invalid",
        severity: "critical",
        title: `Token inválido no Telegram (${commInfo.name})`,
        body: "O token do bot foi recusado pelo Telegram (401 Unauthorized). Reconecte a comunidade com um token válido.",
        linkHref: ROUTES.comunidades,
        dedupKey: `telegram-token-invalid-${communityId}`,
      });
    }

    return { bot_status: "error", health_issues: issues };
  }

  if (me.can_read_all_group_messages === false) {
    issues.push({
      code: "privacy_mode_enabled",
      severity: "warning",
      message: "Privacy Mode está ativo no @BotFather.",
      fixHint:
        "Envie /setprivacy → Disable no @BotFather. Importante: depois remova e adicione o bot novamente no grupo para o Telegram aplicar a mudança.",
    });
  }

  const webhookInfo = await bot.api.getWebhookInfo().catch(() => null);
  if (!webhookInfo?.url) {
    issues.push({
      code: "webhook_not_registered",
      severity: "critical",
      message: "Webhook do Telegram não está registrado.",
      fixHint: "Clique em Atualizar webhook em Comunidades.",
    });
  }
  if (webhookInfo?.last_error_message) {
    issues.push({
      code: "webhook_delivery_error",
      severity: "warning",
      message: `Último erro de entrega do webhook: ${webhookInfo.last_error_message}`,
      fixHint:
        "Verifique se NEXT_PUBLIC_APP_URL aponta para HTTPS público e clique em Atualizar webhook.",
    });
  }
  if ((webhookInfo?.pending_update_count ?? 0) > 15) {
    issues.push({
      code: "webhook_pending_backlog",
      severity: "warning",
      message: `Há ${webhookInfo?.pending_update_count} atualizações pendentes no Telegram.`,
      fixHint: "Confirme se o endpoint /api/telegram está respondendo HTTP 200.",
    });
  }

  const { data: groupChannels } = await admin
    .from("channels")
    .select("external_id, name, type")
    .eq("community_id", communityId)
    .in("type", ["group", "supergroup"]);

  const checkedChats = new Set<string>();
  for (const ch of groupChannels ?? []) {
    const { chatId } = parseTelegramChannelRef(ch.external_id);
    if (checkedChats.has(chatId)) continue;
    checkedChats.add(chatId);

    try {
      const member = await bot.api.getChatMember(chatId, me.id);
      if (member.status === "left" || member.status === "kicked") {
        issues.push({
          code: "bot_not_in_chat",
          severity: "critical",
          message: `O bot foi removido do grupo "${ch.name}".`,
          fixHint:
            "Adicione o bot novamente ao grupo e promova-o a administrador.",
        });
      } else if (
        member.status !== "administrator" &&
        member.status !== "creator"
      ) {
        issues.push({
          code: "bot_not_admin",
          severity: "critical",
          message: `O bot não é administrador em "${ch.name}".`,
          fixHint:
            "Promova o bot a administrador no grupo para moderar mensagens, aplicar captcha e criar links de convite.",
        });
      } else if (member.status === "administrator") {
        const missingRights: string[] = [];
        if (member.can_delete_messages === false) {
          missingRights.push("Apagar mensagens");
        }
        if (member.can_restrict_members === false) {
          missingRights.push("Banir/Silenciar membros");
        }
        if (member.can_invite_users === false) {
          missingRights.push("Convidar usuários");
        }
        if (member.can_manage_topics === false) {
          missingRights.push("Gerenciar tópicos");
        }
        if (missingRights.length > 0) {
          issues.push({
            code: "bot_missing_rights",
            severity: "warning",
            message: `Permissões faltando em "${ch.name}": ${missingRights.join(", ")}.`,
            fixHint:
              "Edite as permissões do bot nas configurações de administradores do grupo.",
          });
        }
      }
    } catch {
      // Chat pode ter migrado ou ficado temporariamente inacessível
    }
  }

  const hasCritical = issues.some((i) => i.severity === "critical");
  const nextStatus: "online" | "offline" | "error" =
    !webhookInfo?.url ? "offline" : hasCritical ? "error" : "online";

  const nowIso = new Date().toISOString();
  await admin
    .from("communities")
    .update({
      bot_status: nextStatus,
      bot_username: me.username ?? null,
      health_issues: issues,
      last_health_check_at: nowIso,
      ...(nextStatus === "online" ? { bot_offline_since: null } : {}),
    })
    .eq("id", communityId);

  if (issues.length > 0 && commInfo) {
    const first = issues[0];
    await dispatchWorkspaceNotification(admin, {
      workspaceId: commInfo.workspace_id,
      communityId,
      type: "health_warning",
      severity: hasCritical ? "critical" : "warning",
      title: `Saúde Telegram (${commInfo.name}): ${first.message}`,
      body: first.fixHint || first.message,
      linkHref: ROUTES.comunidades,
      dedupKey: `tg-health-${communityId}-${first.code}`,
    });
  }

  return { bot_status: nextStatus, health_issues: issues };
}

/**
 * Executa um item do outbox no Telegram.
 */
export async function executeTelegramOutbox(
  admin: SupabaseClient,
  item: OutboxItem
): Promise<OutboxExecutionResult> {
  try {
    const bot = await getTelegramBotForCommunity(admin, item.community_id);

    const { data: communityRow } = await admin
      .from("communities")
      .select("workspace_id")
      .eq("id", item.community_id)
      .maybeSingle();

    const workspaceId = communityRow?.workspace_id ?? null;

    let rawChannelExtId =
      typeof item.payload.channel_external_id === "string"
        ? item.payload.channel_external_id
        : null;
    let channelType = "group";

    if (item.channel_id) {
      const { data: channel } = await admin
        .from("channels")
        .select("external_id, type")
        .eq("id", item.channel_id)
        .maybeSingle();
      if (channel) {
        if (!rawChannelExtId) rawChannelExtId = channel.external_id;
        channelType = channel.type;
      }
    }

    const parsedRef = rawChannelExtId
      ? parseTelegramChannelRef(rawChannelExtId)
      : null;
    const chatExternalId = parsedRef?.chatId ?? null;
    const threadId = parsedRef?.threadId;
    const isGroup =
      channelType === "group" ||
      channelType === "supergroup" ||
      channelType === "thread" ||
      (chatExternalId ? chatExternalId.startsWith("-") : false);

    if (item.kind === "send") {
      if (!chatExternalId) {
        throw new Error("Canal de destino não encontrado para envio.");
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
        throw new Error("Mensagem vazia não pode ser enviada.");
      }

      const replyToExternalId = item.payload.reply_to_external_id
        ? Number(item.payload.reply_to_external_id)
        : undefined;

      const commonReplyOpts = {
        ...(threadId ? { message_thread_id: threadId } : {}),
        ...(replyToExternalId && !Number.isNaN(replyToExternalId)
          ? { reply_parameters: { message_id: replyToExternalId } }
          : {}),
      };

      let sent: { message_id: number; date: number };
      const savedAttachments: MessageAttachment[] = [];

      if (rawAttachments.length === 0) {
        sent = await withTelegramRetry(() =>
          bot.api.sendMessage(chatExternalId, content, commonReplyOpts)
        );
      } else {
        const expectedPrefix =
          workspaceId ? `${workspaceId}/${item.community_id}/` : null;
        let firstSent: { message_id: number; date: number } | null = null;

        for (let i = 0; i < rawAttachments.slice(0, 5).length; i++) {
          const att = rawAttachments[i];
          if (
            !att.storagePath ||
            att.storagePath.includes("..") ||
            att.storagePath.includes("\\") ||
            (expectedPrefix && !att.storagePath.startsWith(expectedPrefix))
          ) {
            throw new Error("Caminho de anexo inválido.");
          }

          const { data: blob, error: dlErr } = await admin.storage
            .from(MESSAGE_MEDIA_BUCKET)
            .download(att.storagePath);
          if (dlErr || !blob) {
            throw new Error(
              `Falha ao baixar anexo "${att.name || "arquivo"}" para envio.`
            );
          }

          const buf = Buffer.from(await blob.arrayBuffer());
          const fileName = (att.name || "anexo").slice(0, 140);
          const inputFile = new InputFile(buf, fileName);
          const mime = (att.contentType || "").toLowerCase();
          const captionOpt =
            i === 0 && content ? { caption: content.slice(0, 1024) } : {};
          const mediaOpts = {
            ...(i === 0 ? commonReplyOpts : threadId ? { message_thread_id: threadId } : {}),
            ...captionOpt,
          };

          let sentMedia: { message_id: number; date: number };
          if (
            mime.startsWith("image/") &&
            !mime.includes("svg") &&
            !/\.gif$/i.test(fileName)
          ) {
            sentMedia = await withTelegramRetry(() =>
              bot.api.sendPhoto(chatExternalId, inputFile, mediaOpts)
            );
          } else if (mime.startsWith("video/")) {
            sentMedia = await withTelegramRetry(() =>
              bot.api.sendVideo(chatExternalId, inputFile, mediaOpts)
            );
          } else if (mime.startsWith("audio/")) {
            sentMedia = await withTelegramRetry(() =>
              bot.api.sendAudio(chatExternalId, inputFile, mediaOpts)
            );
          } else {
            sentMedia = await withTelegramRetry(() =>
              bot.api.sendDocument(chatExternalId, inputFile, mediaOpts)
            );
          }

          if (!firstSent) firstSent = sentMedia;
          savedAttachments.push({
            url: `/api/media/${att.storagePath}`,
            name: fileName,
            contentType: att.contentType,
            size: att.size ?? buf.byteLength,
          });
        }

        if (!firstSent) {
          throw new Error("Nenhum anexo enviado.");
        }
        sent = firstSent;
      }

      let savedMsgId: string | null = null;
      if (item.channel_id) {
        const { data: savedMsg } = await admin
          .from("messages")
          .upsert(
            {
              community_id: item.community_id,
              channel_id: item.channel_id,
              identity_id: null,
              external_message_id: String(sent.message_id),
              thread_id: threadId ? String(threadId) : null,
              thread_external_id: threadId ? String(threadId) : null,
              content,
              attachments: savedAttachments,
              embeds: [],
              direction: "out",
              reply_to:
                typeof item.payload.reply_to === "string"
                  ? item.payload.reply_to
                  : null,
              created_at: new Date(sent.date * 1000).toISOString(),
            },
            { onConflict: "community_id,external_message_id" }
          )
          .select("id")
          .single();
        savedMsgId = savedMsg?.id ?? null;
      }

      if (workspaceId) {
        await emitEvent(admin, {
          workspaceId,
          communityId: item.community_id,
          type: "message.created",
          payload: {
            message_id: savedMsgId,
            channel_id: item.channel_id,
            platform: "telegram",
            direction: "out",
            content,
            external_message_id: String(sent.message_id),
          },
        });
      }

      return { success: true, externalMessageId: String(sent.message_id) };
    }

    if (item.kind === "delete") {
      const externalMessageId = Number(item.payload.external_message_id);
      if (!chatExternalId || Number.isNaN(externalMessageId)) {
        throw new Error("Dados insuficientes para apagar mensagem no Telegram.");
      }

      await withTelegramRetry(() =>
        bot.api.deleteMessage(chatExternalId, externalMessageId)
      );

      if (typeof item.payload.message_id === "string") {
        await admin
          .from("messages")
          .update({ deleted_at: new Date().toISOString() })
          .eq("id", item.payload.message_id);
      }

      if (workspaceId) {
        await emitEvent(admin, {
          workspaceId,
          communityId: item.community_id,
          type: "message.deleted",
          payload: {
            message_id: item.payload.message_id ?? null,
            channel_id: item.channel_id,
            platform: "telegram",
            external_message_id: String(externalMessageId),
          },
        });
      }

      return { success: true };
    }

    const targetUserId = Number(item.payload.external_user_id);
    if (!chatExternalId || Number.isNaN(targetUserId)) {
      throw new Error("Canal ou usuário alvo inválido para moderação no Telegram.");
    }

    if (item.kind === "ban") {
      await withTelegramRetry(() =>
        bot.api.banChatMember(chatExternalId, targetUserId)
      );
      if (typeof item.payload.identity_id === "string") {
        await admin
          .from("identities")
          .update({ status: "banned" })
          .eq("id", item.payload.identity_id);
      }
      if (workspaceId) {
        await emitEvent(admin, {
          workspaceId,
          communityId: item.community_id,
          type: "moderation.action",
          payload: {
            action: "ban",
            platform: "telegram",
            identity_id: item.payload.identity_id ?? null,
            external_user_id: String(targetUserId),
            reason: item.payload.reason ?? null,
          },
        });
      }
      return { success: true };
    }

    if (item.kind === "unban") {
      await withTelegramRetry(() =>
        bot.api.unbanChatMember(chatExternalId, targetUserId, {
          only_if_banned: true,
        })
      );
      if (typeof item.payload.identity_id === "string") {
        await admin
          .from("identities")
          .update({ status: "active" })
          .eq("id", item.payload.identity_id);
      }
      if (workspaceId) {
        await emitEvent(admin, {
          workspaceId,
          communityId: item.community_id,
          type: "moderation.action",
          payload: {
            action: "unban",
            platform: "telegram",
            identity_id: item.payload.identity_id ?? null,
            external_user_id: String(targetUserId),
            reason: item.payload.reason ?? null,
          },
        });
      }
      return { success: true };
    }

    if (item.kind === "kick") {
      await withTelegramRetry(async () => {
        await bot.api.banChatMember(chatExternalId, targetUserId);
        await bot.api.unbanChatMember(chatExternalId, targetUserId, {
          only_if_banned: true,
        });
      });
      if (typeof item.payload.identity_id === "string") {
        await admin
          .from("identities")
          .update({ status: "kicked" })
          .eq("id", item.payload.identity_id);
      }
      if (workspaceId) {
        await emitEvent(admin, {
          workspaceId,
          communityId: item.community_id,
          type: "moderation.action",
          payload: {
            action: "kick",
            platform: "telegram",
            identity_id: item.payload.identity_id ?? null,
            external_user_id: String(targetUserId),
            reason: item.payload.reason ?? null,
          },
        });
      }
      return { success: true };
    }

    if (item.kind === "mute") {
      const durationMinutes = Number(item.payload.duration_minutes ?? 10);
      const untilDate =
        Math.floor(Date.now() / 1000) + Math.max(1, durationMinutes) * 60;

      await withTelegramRetry(() =>
        bot.api.restrictChatMember(
          chatExternalId,
          targetUserId,
          {
            can_send_messages: false,
            can_send_audios: false,
            can_send_documents: false,
            can_send_photos: false,
            can_send_videos: false,
            can_send_video_notes: false,
            can_send_voice_notes: false,
            can_send_polls: false,
            can_send_other_messages: false,
          },
          { until_date: untilDate }
        )
      );
      if (workspaceId) {
        await emitEvent(admin, {
          workspaceId,
          communityId: item.community_id,
          type: "moderation.action",
          payload: {
            action: "mute",
            platform: "telegram",
            identity_id: item.payload.identity_id ?? null,
            external_user_id: String(targetUserId),
            duration_minutes: durationMinutes,
            reason: item.payload.reason ?? null,
          },
        });
      }
      return { success: true };
    }

    return {
      success: false,
      error: `Ação "${item.kind}" não suportada no Telegram.`,
    };
  } catch (err) {
    if (err instanceof TelegramRateLimitError) {
      return {
        success: false,
        retryAfterSec: err.retryAfterSec,
        error: err.message,
      };
    }
    return {
      success: false,
      error: formatPlatformError("telegram", err),
    };
  }
}

/**
 * Drena itens da fila outbox Telegram usando claim atômico (`claim_outbox_items`),
 * rate limit distribuído em SQL (`reserve_telegram_send_slot`), backoff até 5 tentativas
 * e reagendamento fiel a `retry_after` (429) sem queimar tentativas.
 */
export async function processPendingTelegramOutbox(
  admin: SupabaseClient,
  limit = 20
): Promise<{ processed: number; sent: number; failed: number; rescheduled: number }> {
  const { data: claimed, error: claimErr } = await admin.rpc(
    "claim_outbox_items",
    {
      p_platform: "telegram",
      p_limit: limit,
    }
  );

  if (claimErr) {
    await reportError(
      {
        source: "cron",
        message: "Erro ao executar claim_outbox_items para Telegram",
        error: claimErr,
      },
      admin
    );
    return { processed: 0, sent: 0, failed: 0, rescheduled: 0 };
  }

  const rows = (claimed ?? []) as OutboxItem[];
  let sent = 0;
  let failed = 0;
  let rescheduled = 0;

  for (const item of rows) {
    const rawExt =
      typeof item.payload.channel_external_id === "string"
        ? item.payload.channel_external_id
        : "";
    const parsedRef = rawExt ? parseTelegramChannelRef(rawExt) : null;
    const chatId = parsedRef?.chatId || item.community_id;
    const isGroup = chatId.startsWith("-");

    const slot = await reserveTelegramRateSlot(
      admin,
      item.community_id,
      chatId,
      isGroup
    );
    if (!slot.allowed) {
      rescheduled += 1;
      await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          attempts: Math.max(0, (item.attempts ?? 1) - 1),
          next_attempt_at: slot.nextAvailableAt,
        })
        .eq("id", item.id);
      continue;
    }

    const res = await executeTelegramOutbox(admin, item);

    if (res.success) {
      sent += 1;
      await admin
        .from("outbox")
        .update({
          status: "sent",
          error: null,
          locked_at: null,
        })
        .eq("id", item.id);
      continue;
    }

    if (res.retryAfterSec) {
      rescheduled += 1;
      const nextAt = new Date(
        Date.now() + res.retryAfterSec * 1000
      ).toISOString();
      await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          attempts: Math.max(0, (item.attempts ?? 1) - 1),
          next_attempt_at: nextAt,
          error: res.error ?? null,
        })
        .eq("id", item.id);
      continue;
    }

    const attempts = item.attempts ?? 1;
    if (attempts < 5) {
      rescheduled += 1;
      const backoffSec = Math.pow(2, attempts) * 5;
      await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          next_attempt_at: new Date(Date.now() + backoffSec * 1000).toISOString(),
          error: res.error ?? "Erro transitório ao enviar ao Telegram.",
        })
        .eq("id", item.id);
      continue;
    }

    failed += 1;
    await admin
      .from("outbox")
      .update({
        status: "failed",
        locked_at: null,
        error: res.error ?? "Falha definitiva após 5 tentativas.",
      })
      .eq("id", item.id);

    const { data: comm } = await admin
      .from("communities")
      .select("workspace_id, name")
      .eq("id", item.community_id)
      .maybeSingle();

    if (comm) {
      await dispatchWorkspaceNotification(admin, {
        workspaceId: comm.workspace_id,
        communityId: item.community_id,
        type: "health_warning",
        severity: "warning",
        title: `Falha ao entregar ação no Telegram (${comm.name})`,
        body: res.error ?? "Ação falhou após 5 tentativas na fila outbox.",
        linkHref: ROUTES.inbox,
        dedupKey: `outbox-failed-${item.id}`,
      });
    }
  }

  return { processed: rows.length, sent, failed, rescheduled };
}
