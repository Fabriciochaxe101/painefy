export const QUEUE_SCHEMA_VERSION = "1.0" as const;

export const MAX_QUEUE_ENVELOPE_BYTES = 16_384;

export const ALLOWED_JOB_TYPES = [
  "webhook.delivery",
  "telegram.outbox",
  "server_builder.notify",
  "automation.external_http",
  "ai.byok_job",
] as const;

export type QueueJobType = (typeof ALLOWED_JOB_TYPES)[number];

export interface WebhookDeliveryPayloadRef {
  deliveryId: string;
  endpointId: string;
  eventId: string;
}

export interface TelegramOutboxPayloadRef {
  outboxId: string;
  conversationKey: string;
}

export interface ServerBuilderPayloadRef {
  runId: string;
  blueprintId?: string;
}

export interface ExternalHttpPayloadRef {
  automationId: string;
  targetUrl: string;
  eventId: string;
}

export interface AiByokPayloadRef {
  jobKind: "summary" | "moderation" | "faq";
  referenceId: string;
}

export type QueuePayloadRef =
  | WebhookDeliveryPayloadRef
  | TelegramOutboxPayloadRef
  | ServerBuilderPayloadRef
  | ExternalHttpPayloadRef
  | AiByokPayloadRef;

export interface QueueJobEnvelope<TPayloadRef = QueuePayloadRef> {
  schemaVersion: typeof QUEUE_SCHEMA_VERSION;
  eventId: string;
  jobId: string;
  jobType: QueueJobType;
  workspaceId: string;
  communityId: string | null;
  createdAt: string;
  attempt: number;
  payloadRef: TPayloadRef;
}

export interface CloudflareWorkerEnv {
  ENVIRONMENT?: string;
  MAX_PAYLOAD_BYTES?: string;
  RATE_LIMIT_PER_MIN?: string;
  WEBHOOK_MAX_CONCURRENCY?: string;
  WEBHOOK_DEST_RATE_PER_MIN?: string;
  PAINEFY_APP_BASE_URL?: string;
  // Secrets configurados via `wrangler secret put` (nunca commitados)
  PAINEFY_QUEUE_SHARED_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  BOT_TOKENS_ENCRYPTION_KEY?: string;
  BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS?: string;
  CRON_SECRET?: string;
  // Bindings Cloudflare Queues
  WEBHOOK_DELIVERIES_QUEUE?: {
    send: (body: unknown, options?: { delaySeconds?: number }) => Promise<void>;
    sendBatch: (
      messages: Array<{ body: unknown; delaySeconds?: number }>
    ) => Promise<void>;
  };
  BACKGROUND_JOBS_QUEUE?: {
    send: (body: unknown, options?: { delaySeconds?: number }) => Promise<void>;
    sendBatch: (
      messages: Array<{ body: unknown; delaySeconds?: number }>
    ) => Promise<void>;
  };
}

const UUID_OR_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

const FORBIDDEN_ENVELOPE_KEYS = new Set([
  "token",
  "bottoken",
  "encrypted_bot_token",
  "encrypted_secret",
  "encrypted_api_key",
  "secret",
  "authorization",
  "apikey",
  "api_key",
  "password",
  "credit_card",
  "card_number",
  "cvv",
]);

function containsForbiddenKey(obj: unknown, depth = 0): string | null {
  if (depth > 4 || !obj || typeof obj !== "object") return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = containsForbiddenKey(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (FORBIDDEN_ENVELOPE_KEYS.has(k.toLowerCase())) {
      return k;
    }
    const nested = containsForbiddenKey(v, depth + 1);
    if (nested) return nested;
  }
  return null;
}

export function validateQueueJobEnvelope(
  raw: unknown,
  maxBytes = MAX_QUEUE_ENVELOPE_BYTES
): { ok: true; envelope: QueueJobEnvelope } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Payload deve ser um objeto JSON." };
  }

  const serialized = JSON.stringify(raw);
  const byteLength = new TextEncoder().encode(serialized).byteLength;
  if (byteLength > maxBytes) {
    return {
      ok: false,
      error: `Payload excede o limite máximo de ${maxBytes} bytes (${byteLength} bytes).`,
    };
  }

  const forbidden = containsForbiddenKey(raw);
  if (forbidden) {
    return {
      ok: false,
      error: `Campo sensível proibido na fila: ${forbidden}.`,
    };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== QUEUE_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `schemaVersion não suportado: esperado ${QUEUE_SCHEMA_VERSION}.`,
    };
  }

  if (
    typeof obj.jobType !== "string" ||
    !(ALLOWED_JOB_TYPES as readonly string[]).includes(obj.jobType)
  ) {
    return { ok: false, error: "jobType inválido." };
  }

  for (const field of ["eventId", "jobId", "workspaceId"] as const) {
    const val = obj[field];
    if (typeof val !== "string" || !UUID_OR_ID_RE.test(val)) {
      return { ok: false, error: `Campo obrigatório inválido: ${field}.` };
    }
  }

  if (
    obj.communityId !== null &&
    obj.communityId !== undefined &&
    (typeof obj.communityId !== "string" || !UUID_OR_ID_RE.test(obj.communityId))
  ) {
    return { ok: false, error: "communityId inválido." };
  }

  if (
    typeof obj.createdAt !== "string" ||
    !Number.isFinite(Date.parse(obj.createdAt))
  ) {
    return { ok: false, error: "createdAt deve ser uma data ISO válida." };
  }

  const attempt = Number(obj.attempt);
  if (!Number.isInteger(attempt) || attempt < 0 || attempt > 100) {
    return { ok: false, error: "attempt inválido." };
  }

  if (!obj.payloadRef || typeof obj.payloadRef !== "object" || Array.isArray(obj.payloadRef)) {
    return { ok: false, error: "payloadRef obrigatório." };
  }

  const ref = obj.payloadRef as Record<string, unknown>;
  if (obj.jobType === "webhook.delivery") {
    if (
      typeof ref.deliveryId !== "string" ||
      typeof ref.endpointId !== "string" ||
      typeof ref.eventId !== "string"
    ) {
      return {
        ok: false,
        error: "webhook.delivery exige deliveryId, endpointId e eventId em payloadRef.",
      };
    }
  } else if (obj.jobType === "telegram.outbox") {
    if (
      typeof ref.outboxId !== "string" ||
      typeof ref.conversationKey !== "string"
    ) {
      return {
        ok: false,
        error: "telegram.outbox exige outboxId e conversationKey em payloadRef.",
      };
    }
  }

  return {
    ok: true,
    envelope: {
      schemaVersion: QUEUE_SCHEMA_VERSION,
      eventId: obj.eventId as string,
      jobId: obj.jobId as string,
      jobType: obj.jobType as QueueJobType,
      workspaceId: obj.workspaceId as string,
      communityId: (obj.communityId as string | null | undefined) ?? null,
      createdAt: obj.createdAt as string,
      attempt,
      payloadRef: ref as unknown as QueuePayloadRef,
    },
  };
}
