import type { MessageAttachment } from "../types/database";
import type { NormalizedInboundMessage } from "./types";

export const TELEGRAM_ALLOWED_UPDATES = [
  "message",
  "edited_message",
  "channel_post",
  "edited_channel_post",
  "callback_query",
  "chat_member",
  "my_chat_member",
] as const;

export const MAX_TELEGRAM_BOT_FILE_BYTES = 20 * 1024 * 1024;

export interface TelegramUpdateMessage {
  message_id: number;
  message_thread_id?: number;
  is_topic_message?: boolean;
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
  sender_chat?: {
    id: number;
    type: "private" | "group" | "supergroup" | "channel";
    title?: string;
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

export function formatTelegramExternalMessageId(
  chatId: string | number,
  messageId: string | number
): string {
  return `${chatId}:${messageId}`;
}

export function parseTelegramNumericMessageId(
  externalMessageId: string | null | undefined
): number | undefined {
  if (!externalMessageId) return undefined;
  const tail = String(externalMessageId).split(":").pop();
  if (!tail || !/^\d+$/.test(tail)) return undefined;
  const parsed = Number(tail);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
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
    msg.sender_chat?.title ||
    msg.sender_chat?.username ||
    msg.chat.title ||
    msg.chat.username ||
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
    externalMessageId: formatTelegramExternalMessageId(
      msg.chat.id,
      msg.message_id
    ),
    externalUserId: String(
      msg.from?.id ?? msg.sender_chat?.id ?? msg.chat.id
    ),
    username:
      msg.from?.username ??
      msg.sender_chat?.username ??
      msg.chat.username ??
      null,
    displayName: senderName,
    avatarUrl: null,
    authorIsBot: Boolean(msg.from?.is_bot),
    content,
    attachments,
    replyToExternalId: msg.reply_to_message
      ? formatTelegramExternalMessageId(
          msg.chat.id,
          msg.reply_to_message.message_id
        )
      : null,
    editedAt: isEdited
      ? new Date((msg.edit_date ?? msg.date) * 1000).toISOString()
      : null,
    createdAt: new Date(msg.date * 1000).toISOString(),
  };
}
