import crypto from "node:crypto";

export const QUEUE_SCHEMA_VERSION = "1.0" as const;

export type QueueJobType =
  | "webhook.delivery"
  | "telegram.outbox"
  | "server_builder.notify"
  | "automation.external_http"
  | "ai.byok_job";

export interface QueueJobEnvelope {
  schemaVersion: typeof QUEUE_SCHEMA_VERSION;
  eventId: string;
  jobId: string;
  jobType: QueueJobType;
  workspaceId: string;
  communityId: string | null;
  createdAt: string;
  attempt: number;
  payloadRef: Record<string, unknown>;
}

export interface QueuePublishResult {
  published: boolean;
  reason?: string;
  status?: number;
}

export function isWebhookQueueEnabled(env = process.env): boolean {
  return env.PAINEFY_QUEUE_WEBHOOKS_ENABLED?.trim().toLowerCase() === "true";
}

export function isTelegramQueueEnabled(env = process.env): boolean {
  return env.PAINEFY_QUEUE_TELEGRAM_ENABLED?.trim().toLowerCase() === "true";
}

export function isBackgroundQueueEnabled(env = process.env): boolean {
  return env.PAINEFY_QUEUE_BACKGROUND_ENABLED?.trim().toLowerCase() === "true";
}

export type BackgroundTaskKind =
  | "discord.blueprint_apply"
  | "discord.blueprint_undo"
  | "discord.moderation"
  | "discord.slash_sync"
  | "discord.voice_lobby"
  | "webhook.delivery"
  | "telegram.outbox"
  | "automation.external_http"
  | "ai.byok_job"
  | "server_builder.notify";

/**
 * Classificação estrita de runtime: tarefas que dependem de sessão Discord Gateway
 * DEVEM permanecer no worker Node.js persistente; nunca migram para Cloudflare Workers.
 */
export function classifyBackgroundTaskRuntime(
  kind: BackgroundTaskKind
): "nodejs_gateway" | "cloudflare_queue" {
  switch (kind) {
    case "discord.blueprint_apply":
    case "discord.blueprint_undo":
    case "discord.moderation":
    case "discord.slash_sync":
    case "discord.voice_lobby":
      return "nodejs_gateway";
    case "webhook.delivery":
    case "telegram.outbox":
    case "automation.external_http":
    case "ai.byok_job":
    case "server_builder.notify":
      return "cloudflare_queue";
  }
}

export function signQueueRequestNode(
  secret: string,
  timestampSec: string,
  nonce: string,
  bodyText: string
): string {
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${timestampSec}.${nonce}.${bodyText}`)
    .digest("hex");
  return `sha256=${sig}`;
}

export async function publishJobToCloudflareQueue(
  envelope: QueueJobEnvelope,
  options?: {
    workerUrl?: string;
    sharedSecret?: string;
    delaySeconds?: number;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  }
): Promise<QueuePublishResult> {
  const workerUrl = (
    options?.workerUrl ?? process.env.CLOUDFLARE_QUEUE_WORKER_URL ?? ""
  )
    .trim()
    .replace(/\/+$/, "");
  const sharedSecret = (
    options?.sharedSecret ?? process.env.PAINEFY_QUEUE_SHARED_SECRET ?? ""
  ).trim();

  if (!workerUrl || !sharedSecret) {
    return { published: false, reason: "cloudflare_not_configured" };
  }

  const bodyText = JSON.stringify(
    options?.delaySeconds && options.delaySeconds > 0
      ? { envelope, delaySeconds: Math.floor(options.delaySeconds) }
      : { envelope }
  );
  const timestampSec = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomBytes(16).toString("hex");
  const signature = signQueueRequestNode(
    sharedSecret,
    timestampSec,
    nonce,
    bodyText
  );

  const doFetch = options?.fetchImpl ?? fetch;
  try {
    const res = await doFetch(`${workerUrl}/v1/enqueue`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Painefy-Timestamp": timestampSec,
        "X-Painefy-Nonce": nonce,
        "X-Painefy-Signature": signature,
      },
      body: bodyText,
      signal: AbortSignal.timeout(options?.timeoutMs ?? 5_000),
    });

    if (res.ok) {
      return { published: true, status: res.status };
    }
    return {
      published: false,
      status: res.status,
      reason: `cloudflare_http_${res.status}`,
    };
  } catch (err) {
    return {
      published: false,
      reason: err instanceof Error ? err.message : "cloudflare_network_error",
    };
  }
}

export async function enqueueWebhookDeliveryViaCloudflare(
  input: {
    workspaceId: string;
    communityId: string | null;
    deliveryId: string;
    endpointId: string;
    eventId: string;
    attempt?: number;
  },
  options?: {
    workerUrl?: string;
    sharedSecret?: string;
    fetchImpl?: typeof fetch;
    forceEnabled?: boolean;
  }
): Promise<QueuePublishResult> {
  if (!options?.forceEnabled && !isWebhookQueueEnabled()) {
    return { published: false, reason: "feature_flag_disabled" };
  }

  return publishJobToCloudflareQueue(
    {
      schemaVersion: QUEUE_SCHEMA_VERSION,
      eventId: input.eventId,
      jobId: input.deliveryId,
      jobType: "webhook.delivery",
      workspaceId: input.workspaceId,
      communityId: input.communityId,
      createdAt: new Date().toISOString(),
      attempt: input.attempt ?? 0,
      payloadRef: {
        deliveryId: input.deliveryId,
        endpointId: input.endpointId,
        eventId: input.eventId,
      },
    },
    options
  );
}

/**
 * Adaptador preparado para Outbox Telegram (desligado por padrão via PAINEFY_QUEUE_TELEGRAM_ENABLED=false).
 * Mantém `conversationKey` para preservar ordenação por conversa via drenagem ordenada no backend.
 */
export async function enqueueTelegramOutboxViaCloudflare(
  input: {
    workspaceId: string;
    communityId: string;
    outboxId: string;
    channelId: string | null;
  },
  options?: {
    workerUrl?: string;
    sharedSecret?: string;
    fetchImpl?: typeof fetch;
    forceEnabled?: boolean;
  }
): Promise<QueuePublishResult> {
  if (!options?.forceEnabled && !isTelegramQueueEnabled()) {
    return { published: false, reason: "feature_flag_disabled" };
  }

  return publishJobToCloudflareQueue(
    {
      schemaVersion: QUEUE_SCHEMA_VERSION,
      eventId: input.outboxId,
      jobId: input.outboxId,
      jobType: "telegram.outbox",
      workspaceId: input.workspaceId,
      communityId: input.communityId,
      createdAt: new Date().toISOString(),
      attempt: 0,
      payloadRef: {
        outboxId: input.outboxId,
        conversationKey: `${input.communityId}:${input.channelId ?? "default"}`,
      },
    },
    options
  );
}

export async function enqueueBackgroundJobViaCloudflare(
  input: {
    workspaceId: string;
    communityId: string | null;
    eventId: string;
    jobId: string;
    jobType: Exclude<QueueJobType, "webhook.delivery" | "telegram.outbox">;
    payloadRef: Record<string, unknown>;
  },
  options?: {
    workerUrl?: string;
    sharedSecret?: string;
    fetchImpl?: typeof fetch;
    forceEnabled?: boolean;
  }
): Promise<QueuePublishResult> {
  if (!options?.forceEnabled && !isBackgroundQueueEnabled()) {
    return { published: false, reason: "feature_flag_disabled" };
  }

  return publishJobToCloudflareQueue(
    {
      schemaVersion: QUEUE_SCHEMA_VERSION,
      eventId: input.eventId,
      jobId: input.jobId,
      jobType: input.jobType,
      workspaceId: input.workspaceId,
      communityId: input.communityId,
      createdAt: new Date().toISOString(),
      attempt: 0,
      payloadRef: input.payloadRef,
    },
    options
  );
}
