import {
  MAX_QUEUE_ENVELOPE_BYTES,
  validateQueueJobEnvelope,
  type CloudflareWorkerEnv,
  type QueueJobEnvelope,
} from "./contracts.ts";
import type { SlidingWindowRateLimiter } from "./auth.ts";
import { logEdge, type EdgeQueueMetrics } from "./observability.ts";

export interface EnqueueResult {
  status: number;
  body: Record<string, unknown>;
}

function resolveTargetQueue(
  env: CloudflareWorkerEnv,
  envelope: QueueJobEnvelope
) {
  if (envelope.jobType === "webhook.delivery") {
    return {
      queueName: "painefy-webhook-deliveries",
      binding: env.WEBHOOK_DELIVERIES_QUEUE,
    };
  }
  return {
    queueName: "painefy-background-jobs",
    binding: env.BACKGROUND_JOBS_QUEUE,
  };
}

export async function handleEnqueueSingle(input: {
  rawPayload: unknown;
  env: CloudflareWorkerEnv;
  rateLimiter: SlidingWindowRateLimiter;
  metrics: EdgeQueueMetrics;
  delaySeconds?: number;
}): Promise<EnqueueResult> {
  const maxBytes = Number(input.env.MAX_PAYLOAD_BYTES ?? MAX_QUEUE_ENVELOPE_BYTES);
  const validated = validateQueueJobEnvelope(input.rawPayload, maxBytes);
  if (!validated.ok) {
    return { status: 400, body: { ok: false, error: validated.error } };
  }

  const envelope = validated.envelope;
  const workspaceLimit = Number(input.env.RATE_LIMIT_PER_MIN ?? 300);
  if (!input.rateLimiter.allow(`ws:${envelope.workspaceId}`, workspaceLimit)) {
    input.metrics.rateLimited += 1;
    return {
      status: 429,
      body: {
        ok: false,
        error: "Limite operacional por workspace excedido. Tente novamente.",
      },
    };
  }

  const { queueName, binding } = resolveTargetQueue(input.env, envelope);
  if (!binding) {
    input.metrics.publishFailed += 1;
    return {
      status: 503,
      body: { ok: false, error: `Binding de fila ausente: ${queueName}` },
    };
  }

  try {
    await binding.send(
      envelope,
      input.delaySeconds && input.delaySeconds > 0
        ? { delaySeconds: Math.min(43_200, Math.floor(input.delaySeconds)) }
        : undefined
    );
    input.metrics.published += 1;
    return {
      status: 202,
      body: {
        ok: true,
        queued: true,
        queue: queueName,
        jobId: envelope.jobId,
        schemaVersion: envelope.schemaVersion,
      },
    };
  } catch (err) {
    input.metrics.publishFailed += 1;
    logEdge("error", "queue_publish_failed", {
      queueName,
      jobId: envelope.jobId,
      jobType: envelope.jobType,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      status: 502,
      body: { ok: false, error: "Falha ao publicar mensagem na fila Cloudflare." },
    };
  }
}

export async function handleEnqueueBatch(input: {
  rawItems: unknown;
  env: CloudflareWorkerEnv;
  rateLimiter: SlidingWindowRateLimiter;
  metrics: EdgeQueueMetrics;
}): Promise<EnqueueResult> {
  if (!Array.isArray(input.rawItems) || input.rawItems.length === 0) {
    return {
      status: 400,
      body: { ok: false, error: "Envie um array não vazio em items." },
    };
  }
  if (input.rawItems.length > 50) {
    return {
      status: 400,
      body: { ok: false, error: "Lote excede o máximo de 50 mensagens." },
    };
  }

  const maxBytes = Number(input.env.MAX_PAYLOAD_BYTES ?? MAX_QUEUE_ENVELOPE_BYTES);
  const webhookBatch: Array<{ body: QueueJobEnvelope }> = [];
  const backgroundBatch: Array<{ body: QueueJobEnvelope }> = [];
  const workspaceLimit = Number(input.env.RATE_LIMIT_PER_MIN ?? 300);

  for (const item of input.rawItems) {
    const validated = validateQueueJobEnvelope(item, maxBytes);
    if (!validated.ok) {
      return { status: 400, body: { ok: false, error: validated.error } };
    }
    if (
      !input.rateLimiter.allow(`ws:${validated.envelope.workspaceId}`, workspaceLimit)
    ) {
      input.metrics.rateLimited += 1;
      return {
        status: 429,
        body: { ok: false, error: "Limite operacional por workspace excedido." },
      };
    }
    if (validated.envelope.jobType === "webhook.delivery") {
      webhookBatch.push({ body: validated.envelope });
    } else {
      backgroundBatch.push({ body: validated.envelope });
    }
  }

  try {
    if (webhookBatch.length > 0) {
      if (!input.env.WEBHOOK_DELIVERIES_QUEUE) {
        return {
          status: 503,
          body: { ok: false, error: "Binding WEBHOOK_DELIVERIES_QUEUE ausente." },
        };
      }
      await input.env.WEBHOOK_DELIVERIES_QUEUE.sendBatch(webhookBatch);
    }
    if (backgroundBatch.length > 0) {
      if (!input.env.BACKGROUND_JOBS_QUEUE) {
        return {
          status: 503,
          body: { ok: false, error: "Binding BACKGROUND_JOBS_QUEUE ausente." },
        };
      }
      await input.env.BACKGROUND_JOBS_QUEUE.sendBatch(backgroundBatch);
    }
    const total = webhookBatch.length + backgroundBatch.length;
    input.metrics.published += total;
    return {
      status: 202,
      body: { ok: true, queuedCount: total },
    };
  } catch (err) {
    input.metrics.publishFailed += webhookBatch.length + backgroundBatch.length;
    logEdge("error", "queue_batch_publish_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      status: 502,
      body: { ok: false, error: "Falha ao publicar lote na fila Cloudflare." },
    };
  }
}
