import type { SupabaseClient } from "@supabase/supabase-js";
import { computeAdaptivePollDelayMs, WORKER_POLL_INTERVALS } from "./consumption.js";
import { decryptWorkerSecret } from "./crypto.js";
import { emitEvent } from "./events.js";
import {
  computeJitteredDelayMs,
  type WorkerRuntimeState,
} from "./runtime-state.js";
import { reportWorkerError } from "./sentry.js";

interface TelegramOutboxRow {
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
    | "role_remove";
  payload: Record<string, unknown>;
  status: string;
  attempts?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const inFlight = new Set<string>();

class LocalRateLimitError extends Error {
  retryAfterSec: number;
  constructor(sec: number) {
    super(`Telegram 429 retry_after=${sec}s`);
    this.retryAfterSec = sec;
  }
}

async function callTelegramApi(
  token: string,
  method: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await res.json()) as {
    ok: boolean;
    result?: Record<string, unknown>;
    error_code?: number;
    description?: string;
    parameters?: { retry_after?: number };
  };

  if (data.ok) {
    return data.result ?? {};
  }

  if (data.error_code === 429) {
    throw new LocalRateLimitError(
      Math.max(1, data.parameters?.retry_after ?? 5)
    );
  }

  throw new Error(data.description || `Telegram API erro ${res.status}`);
}

async function processTelegramOutboxItem(
  admin: SupabaseClient,
  item: TelegramOutboxRow,
  encryptionKey: string
): Promise<void> {
  if (inFlight.has(item.id)) return;
  inFlight.add(item.id);

  try {
    const [{ data: comm }, { data: secret }] = await Promise.all([
      admin
        .from("communities")
        .select("id, workspace_id, platform")
        .eq("id", item.community_id)
        .maybeSingle(),
      admin
        .from("community_secrets")
        .select("encrypted_bot_token")
        .eq("community_id", item.community_id)
        .maybeSingle(),
    ]);

    if (!comm || comm.platform !== "telegram") return;
    if (!secret?.encrypted_bot_token) {
      throw new Error("Token do bot Telegram não encontrado.");
    }

    const token = decryptWorkerSecret(secret.encrypted_bot_token, encryptionKey);

    let rawChannelExtId =
      typeof item.payload.channel_external_id === "string"
        ? item.payload.channel_external_id
        : null;

    if (!rawChannelExtId && item.channel_id) {
      const { data: ch } = await admin
        .from("channels")
        .select("external_id")
        .eq("id", item.channel_id)
        .maybeSingle();
      rawChannelExtId = ch?.external_id ?? null;
    }

    if (!rawChannelExtId) {
      throw new Error("Chat do Telegram não identificado para ação.");
    }

    const [chatId, rawThread] = rawChannelExtId.split(":");
    const threadId = rawThread && /^\d+$/.test(rawThread) ? Number(rawThread) : undefined;
    const isGroup = chatId.startsWith("-");

    const { data: slotData } = await admin.rpc("reserve_telegram_send_slot", {
      p_community_id: item.community_id,
      p_chat_id: chatId,
      p_is_group: isGroup,
    });
    const slotRow = Array.isArray(slotData) ? slotData[0] : slotData;
    if (slotRow && slotRow.allowed === false) {
      await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          attempts: Math.max(0, (item.attempts ?? 1) - 1),
          next_attempt_at: String(slotRow.next_available_at),
        })
        .eq("id", item.id);
      return;
    }

    if (item.kind === "send") {
      const content = String(item.payload.content ?? "").trim();
      if (!content) throw new Error("Mensagem vazia.");

      const sent = await callTelegramApi(token, "sendMessage", {
        chat_id: chatId,
        text: content,
        ...(threadId ? { message_thread_id: threadId } : {}),
      });

      await emitEvent(admin, {
        workspaceId: comm.workspace_id,
        communityId: comm.id,
        type: "message.created",
        payload: {
          channel_id: item.channel_id,
          platform: "telegram",
          direction: "out",
          external_message_id: String(sent.message_id ?? ""),
        },
      });
    } else if (item.kind === "delete") {
      const externalMessageId = Number(item.payload.external_message_id);
      if (Number.isNaN(externalMessageId)) {
        throw new Error("ID da mensagem inválido.");
      }
      await callTelegramApi(token, "deleteMessage", {
        chat_id: chatId,
        message_id: externalMessageId,
      });
    } else {
      const userId = Number(item.payload.external_user_id);
      if (Number.isNaN(userId)) {
        throw new Error("ID do usuário Telegram inválido.");
      }

      if (item.kind === "ban") {
        await callTelegramApi(token, "banChatMember", {
          chat_id: chatId,
          user_id: userId,
        });
      } else if (item.kind === "unban") {
        await callTelegramApi(token, "unbanChatMember", {
          chat_id: chatId,
          user_id: userId,
          only_if_banned: true,
        });
      } else if (item.kind === "kick") {
        await callTelegramApi(token, "banChatMember", {
          chat_id: chatId,
          user_id: userId,
        });
        await sleep(300);
        await callTelegramApi(token, "unbanChatMember", {
          chat_id: chatId,
          user_id: userId,
          only_if_banned: true,
        });
      } else if (item.kind === "mute") {
        const mins = Number(item.payload.duration_minutes ?? 10);
        const untilDate = Math.floor(Date.now() / 1000) + Math.max(1, mins) * 60;
        await callTelegramApi(token, "restrictChatMember", {
          chat_id: chatId,
          user_id: userId,
          permissions: { can_send_messages: false },
          until_date: untilDate,
        });
      }

      await emitEvent(admin, {
        workspaceId: comm.workspace_id,
        communityId: comm.id,
        type: "moderation.action",
        payload: {
          action: item.kind,
          platform: "telegram",
          external_user_id: String(userId),
          reason: item.payload.reason ?? null,
        },
      });
    }

    await admin
      .from("outbox")
      .update({
        status: "sent",
        error: null,
        locked_at: null,
      })
      .eq("id", item.id);
  } catch (err) {
    if (err instanceof LocalRateLimitError) {
      await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          attempts: Math.max(0, (item.attempts ?? 1) - 1),
          next_attempt_at: new Date(
            Date.now() + err.retryAfterSec * 1000
          ).toISOString(),
          error: err.message,
        })
        .eq("id", item.id);
      return;
    }

    const attempts = item.attempts ?? 1;
    const message =
      err instanceof Error ? err.message : "Erro no outbox Telegram.";

    if (attempts < 5) {
      const backoffSec = Math.pow(2, attempts) * 5;
      await admin
        .from("outbox")
        .update({
          status: "pending",
          locked_at: null,
          next_attempt_at: new Date(Date.now() + backoffSec * 1000).toISOString(),
          error: message,
        })
        .eq("id", item.id);
    } else {
      await admin
        .from("outbox")
        .update({
          status: "failed",
          locked_at: null,
          error: message,
        })
        .eq("id", item.id);
      await reportWorkerError(admin, "Telegram outbox falhou após 5 tentativas", err, {
        outboxId: item.id,
      });
    }
  } finally {
    inFlight.delete(item.id);
  }
}

/**
 * Aciona imediatamente a rota interna /api/internal/outbox/drain quando configurada.
 */
export async function triggerTelegramOutboxDrain(): Promise<{
  ok: boolean;
  hadWork: boolean;
}> {
  const appBase = process.env.APP_BASE_URL?.trim()?.replace(/\/+$/, "");
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!appBase || !cronSecret) return { ok: false, hadWork: false };

  try {
    const res = await fetch(`${appBase}/api/internal/outbox/drain`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cronSecret}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { ok: false, hadWork: false };
    const json = (await res.json().catch(() => null)) as {
      processed?: number;
      failed?: number;
    } | null;
    const hadWork =
      ((json?.processed ?? 0) + (json?.failed ?? 0)) > 0;
    return { ok: true, hadWork };
  } catch {
    return { ok: false, hadWork: false };
  }
}

async function flushTelegramOutbox(admin: SupabaseClient): Promise<boolean> {
  // Caminho principal: chama POST /api/internal/outbox/drain com CRON_SECRET
  const drainedViaHttp = await triggerTelegramOutboxDrain();
  if (drainedViaHttp.ok) return drainedViaHttp.hadWork;

  // Fallback local se APP_BASE_URL/CRON_SECRET não estiverem setados e BOT_TOKENS_ENCRYPTION_KEY existir
  const encryptionKey = process.env.BOT_TOKENS_ENCRYPTION_KEY?.trim();
  if (!encryptionKey) return false;

  const { data: pending } = await admin.rpc("claim_outbox_items", {
    p_platform: "telegram",
    p_limit: 20,
  });

  const rows = (pending ?? []) as unknown as TelegramOutboxRow[];
  for (const row of rows) {
    await processTelegramOutboxItem(admin, row, encryptionKey);
  }
  return rows.length > 0;
}

export async function notifyTelegramOutboxPending(
  admin: SupabaseClient
): Promise<void> {
  await flushTelegramOutbox(admin);
}

export function startTelegramOutboxProcessor(
  admin: SupabaseClient,
  runtimeState?: WorkerRuntimeState
): void {
  const scheduleNext = async (runNow = false) => {
    const realtimeDegraded = runtimeState ? runtimeState.realtime.isDegraded() : false;
    const hasTelegram = !runtimeState || runtimeState.activeTelegramCommunities > 0;
    const hadWork =
      runNow && (hasTelegram || realtimeDegraded)
        ? await flushTelegramOutbox(admin)
        : false;
    const baseDelay = computeAdaptivePollDelayMs(
      hadWork,
      WORKER_POLL_INTERVALS.telegramOutboxActiveMs,
      WORKER_POLL_INTERVALS.telegramOutboxIdleMs,
      realtimeDegraded,
      WORKER_POLL_INTERVALS.telegramOutboxRecoveringMs
    );
    const delayMs = computeJitteredDelayMs(baseDelay, 0.1);
    const timer = setTimeout(() => {
      void scheduleNext(true);
    }, delayMs);
    timer.unref?.();
  };

  void scheduleNext(true);
}
