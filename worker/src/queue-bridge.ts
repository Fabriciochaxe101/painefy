import crypto from "node:crypto";

export const WORKER_QUEUE_SCHEMA_VERSION = "1.0" as const;

export interface WorkerQueueEnvelope {
  schemaVersion: typeof WORKER_QUEUE_SCHEMA_VERSION;
  eventId: string;
  jobId: string;
  jobType:
    | "webhook.delivery"
    | "telegram.outbox"
    | "server_builder.notify"
    | "automation.external_http"
    | "ai.byok_job";
  workspaceId: string;
  communityId: string | null;
  createdAt: string;
  attempt: number;
  payloadRef: Record<string, unknown>;
}

export function isWorkerWebhookQueueEnabled(env = process.env): boolean {
  return env.PAINEFY_QUEUE_WEBHOOKS_ENABLED?.trim().toLowerCase() === "true";
}

export function isWorkerTelegramQueueEnabled(env = process.env): boolean {
  return env.PAINEFY_QUEUE_TELEGRAM_ENABLED?.trim().toLowerCase() === "true";
}

export async function publishWorkerJobToCloudflare(
  envelope: WorkerQueueEnvelope,
  options?: {
    workerUrl?: string;
    sharedSecret?: string;
    delaySeconds?: number;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  }
): Promise<{ published: boolean; reason?: string; status?: number }> {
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
  const signature =
    "sha256=" +
    crypto
      .createHmac("sha256", sharedSecret)
      .update(`${timestampSec}.${nonce}.${bodyText}`)
      .digest("hex");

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
