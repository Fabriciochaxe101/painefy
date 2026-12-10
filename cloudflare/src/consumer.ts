import { SlidingWindowRateLimiter } from "./auth.ts";
import {
  validateQueueJobEnvelope,
  type CloudflareWorkerEnv,
  type ExternalHttpPayloadRef,
  type QueueJobEnvelope,
  type WebhookDeliveryPayloadRef,
} from "./contracts.ts";
import { decryptEdgeSecret, signOutgoingWebhookHmac } from "./crypto.ts";
import type { QueueIdempotencyGuard } from "./idempotency.ts";
import { logEdge, type EdgeQueueMetrics } from "./observability.ts";
import { validateSafeWebhookUrlEdge } from "./ssrf.ts";
import type { EdgeSupabaseStore } from "./supabase-rest.ts";

export interface QueueMessageLike<T = unknown> {
  readonly id: string;
  readonly body: T;
  readonly attempts?: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface QueueBatchLike<T = unknown> {
  readonly queue: string;
  readonly messages: ReadonlyArray<QueueMessageLike<T>>;
}

// Backoff exponencial compatível com worker/src/webhooks.ts (segundos)
export const WEBHOOK_BACKOFF_SECONDS = [60, 300, 1_800, 7_200, 43_200] as const;
export const MAX_WEBHOOK_ATTEMPTS = 6;
const WEBHOOK_TIMEOUT_MS = 10_000;

function isPermanentHttpStatus(status: number): boolean {
  return (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 410 ||
    status === 422
  );
}

export async function processWebhookDeliveryJob(input: {
  message: QueueMessageLike;
  envelope: QueueJobEnvelope<WebhookDeliveryPayloadRef>;
  env: CloudflareWorkerEnv;
  store: EdgeSupabaseStore;
  idempotency: QueueIdempotencyGuard;
  destRateLimiter: SlidingWindowRateLimiter;
  metrics: EdgeQueueMetrics;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const { message, envelope, env, store, idempotency, destRateLimiter, metrics } = input;
  const doFetch = input.fetchImpl ?? fetch;
  const startedAt = Date.now();
  const deliveryId = envelope.payloadRef.deliveryId;
  const idemKey = `wh:${deliveryId}`;

  const lockState = idempotency.tryAcquire(idemKey);
  if (lockState === "completed") {
    metrics.duplicateSkipped += 1;
    message.ack();
    return;
  }
  if (lockState === "in_progress") {
    // Outro consumidor no mesmo isolate está processando; reagenda brevemente sem duplicar
    message.retry({ delaySeconds: 10 });
    return;
  }

  try {
    const persisted = await store.getWebhookDelivery(deliveryId);
    if (!persisted) {
      // Registro removido ou inexistente — não loopar infinitamente
      metrics.failedPermanent += 1;
      idempotency.markCompleted(idemKey);
      message.ack();
      return;
    }

    // Idempotência durável no Supabase: só processa se ainda estiver `pending`
    if (persisted.status !== "pending") {
      metrics.duplicateSkipped += 1;
      idempotency.markCompleted(idemKey);
      message.ack();
      return;
    }

    const endpoint = persisted.webhook_endpoints;
    const event = persisted.events;

    // Isolamento multi-tenant estrito: nunca confia cegamente no workspaceId da fila sem cruzar com o banco
    if (
      !endpoint ||
      !event ||
      endpoint.workspace_id !== envelope.workspaceId ||
      event.workspace_id !== envelope.workspaceId
    ) {
      await store.updateWebhookDelivery(
        deliveryId,
        {
          status: "failed",
          last_error: "Divergência de tenant ou referência ausente na entrega.",
        },
        "pending"
      );
      metrics.failedPermanent += 1;
      idempotency.markCompleted(idemKey);
      message.ack();
      return;
    }

    const nextAttempts = persisted.attempts + 1;

    if (!endpoint.enabled) {
      await store.updateWebhookDelivery(
        deliveryId,
        { status: "failed", attempts: nextAttempts, last_error: "Endpoint desativado." },
        "pending"
      );
      metrics.failedPermanent += 1;
      idempotency.markCompleted(idemKey);
      message.ack();
      return;
    }

    const ssrf = validateSafeWebhookUrlEdge(endpoint.url);
    if (!ssrf.safe) {
      metrics.ssrfBlocked += 1;
      metrics.failedPermanent += 1;
      await store.updateWebhookDelivery(
        deliveryId,
        {
          status: "failed",
          attempts: nextAttempts,
          last_error: `Bloqueado por proteção SSRF: ${ssrf.reason}`,
        },
        "pending"
      );
      idempotency.markCompleted(idemKey);
      message.ack();
      return;
    }

    // Limite por destino externo para evitar sobrecarga de um host específico
    const destLimit = Number(env.WEBHOOK_DEST_RATE_PER_MIN ?? 60);
    if (!destRateLimiter.allow(`host:${ssrf.url.hostname}`, destLimit)) {
      metrics.rateLimited += 1;
      metrics.retried += 1;
      idempotency.release(idemKey);
      message.retry({ delaySeconds: 15 });
      return;
    }

    if (!endpoint.encrypted_secret) {
      await store.updateWebhookDelivery(
        deliveryId,
        {
          status: "failed",
          attempts: nextAttempts,
          last_error: "Segredo de assinatura do webhook ausente.",
        },
        "pending"
      );
      metrics.failedPermanent += 1;
      idempotency.markCompleted(idemKey);
      message.ack();
      return;
    }

    const signingSecret = await decryptEdgeSecret(
      endpoint.encrypted_secret,
      env.BOT_TOKENS_ENCRYPTION_KEY,
      env.BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS
    );

    const bodyString = JSON.stringify({
      id: event.id,
      type: event.type,
      workspace_id: event.workspace_id,
      community_id: event.community_id,
      created_at: event.created_at,
      data: event.payload,
    });

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = await signOutgoingWebhookHmac(
      signingSecret,
      timestamp,
      bodyString
    );

    const response = await doFetch(ssrf.url.toString(), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "PainelComunidades-Webhook/1.0",
        "X-Signature": `sha256=${signature}`,
        "X-Timestamp": timestamp,
        "X-Event-Id": event.id,
        "X-Event-Type": event.type,
      },
      body: bodyString,
    });

    const responseMs = Date.now() - startedAt;

    if (response.status >= 300 && response.status < 400) {
      await handleWebhookFailure({
        deliveryId,
        nextAttempts,
        responseStatus: response.status,
        responseMs,
        errorMessage: "Redirecionamento HTTP bloqueado por política anti-SSRF.",
        permanent: true,
        store,
        message,
        idempotency,
        idemKey,
        metrics,
      });
      return;
    }

    if (response.ok) {
      await store.updateWebhookDelivery(
        deliveryId,
        {
          status: "success",
          attempts: nextAttempts,
          response_status: response.status,
          response_ms: responseMs,
          last_error: null,
        },
        "pending"
      );
      metrics.succeeded += 1;
      idempotency.markCompleted(idemKey);
      message.ack();
      return;
    }

    const errSnippet = await response.text().catch(() => "");
    await handleWebhookFailure({
      deliveryId,
      nextAttempts,
      responseStatus: response.status,
      responseMs,
      errorMessage: `HTTP ${response.status}${errSnippet ? `: ${errSnippet.slice(0, 200)}` : ""}`,
      permanent: isPermanentHttpStatus(response.status),
      store,
      message,
      idempotency,
      idemKey,
      metrics,
    });
  } catch (err) {
    const responseMs = Date.now() - startedAt;
    const errMsg =
      err instanceof Error ? err.message : "Erro transitório ao processar webhook.";
    logEdge("warn", "webhook_job_transient_error", {
      deliveryId,
      error: errMsg,
    });
    // Se o próprio Supabase estiver indisponível, devolve para a fila com backoff sem perder a mensagem
    metrics.retried += 1;
    idempotency.release(idemKey);
    const delayIdx = Math.min(
      Math.max(0, (message.attempts ?? 1) - 1),
      WEBHOOK_BACKOFF_SECONDS.length - 1
    );
    message.retry({ delaySeconds: WEBHOOK_BACKOFF_SECONDS[delayIdx] });
    metrics.recordProcessingDuration(responseMs);
  } finally {
    metrics.processed += 1;
    metrics.recordProcessingDuration(Date.now() - startedAt);
  }
}

async function handleWebhookFailure(input: {
  deliveryId: string;
  nextAttempts: number;
  responseStatus: number | null;
  responseMs: number;
  errorMessage: string;
  permanent: boolean;
  store: EdgeSupabaseStore;
  message: QueueMessageLike;
  idempotency: QueueIdempotencyGuard;
  idemKey: string;
  metrics: EdgeQueueMetrics;
}): Promise<void> {
  const {
    deliveryId,
    nextAttempts,
    responseStatus,
    responseMs,
    errorMessage,
    permanent,
    store,
    message,
    idempotency,
    idemKey,
    metrics,
  } = input;

  if (permanent || nextAttempts >= MAX_WEBHOOK_ATTEMPTS) {
    await store.updateWebhookDelivery(
      deliveryId,
      {
        status: "failed",
        attempts: nextAttempts,
        response_status: responseStatus,
        response_ms: responseMs,
        last_error: errorMessage,
      },
      "pending"
    );
    metrics.failedPermanent += 1;
    idempotency.markCompleted(idemKey);
    message.ack();
    return;
  }

  const delaySeconds =
    WEBHOOK_BACKOFF_SECONDS[
      Math.min(nextAttempts - 1, WEBHOOK_BACKOFF_SECONDS.length - 1)
    ];
  const nextAttemptAt = new Date(Date.now() + delaySeconds * 1000).toISOString();

  await store.updateWebhookDelivery(
    deliveryId,
    {
      status: "pending",
      attempts: nextAttempts,
      response_status: responseStatus,
      response_ms: responseMs,
      next_attempt_at: nextAttemptAt,
      last_error: errorMessage,
    },
    "pending"
  );

  metrics.retried += 1;
  idempotency.release(idemKey);
  message.retry({ delaySeconds });
}

async function processBackgroundJob(input: {
  message: QueueMessageLike;
  envelope: QueueJobEnvelope;
  env: CloudflareWorkerEnv;
  metrics: EdgeQueueMetrics;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const { message, envelope, env, metrics } = input;
  const doFetch = input.fetchImpl ?? fetch;
  const startedAt = Date.now();

  try {
    if (envelope.jobType === "telegram.outbox") {
      // Delega drenagem ordenada para /api/internal/outbox/drain (preserva ordenação e rate limit por chat)
      const appBase = env.PAINEFY_APP_BASE_URL?.trim().replace(/\/+$/, "");
      const cronSecret = env.CRON_SECRET?.trim();
      if (!appBase || !cronSecret) {
        metrics.retried += 1;
        message.retry({ delaySeconds: 30 });
        return;
      }
      const res = await doFetch(`${appBase}/api/internal/outbox/drain`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cronSecret}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        metrics.retried += 1;
        message.retry({ delaySeconds: 30 });
        return;
      }
      metrics.succeeded += 1;
      message.ack();
      return;
    }

    if (envelope.jobType === "automation.external_http") {
      const ref = envelope.payloadRef as ExternalHttpPayloadRef;
      const ssrf = validateSafeWebhookUrlEdge(ref.targetUrl);
      if (!ssrf.safe) {
        metrics.ssrfBlocked += 1;
        metrics.failedPermanent += 1;
        message.ack();
        return;
      }
      const res = await doFetch(ssrf.url.toString(), {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: ref.eventId,
          automationId: ref.automationId,
          workspaceId: envelope.workspaceId,
          communityId: envelope.communityId,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok || isPermanentHttpStatus(res.status)) {
        if (res.ok) metrics.succeeded += 1;
        else metrics.failedPermanent += 1;
        message.ack();
        return;
      }
      metrics.retried += 1;
      message.retry({ delaySeconds: 60 });
      return;
    }

    // `server_builder.notify` / `ai.byok_job`: contratos preparados para expansão gradual
    metrics.succeeded += 1;
    message.ack();
  } catch (err) {
    logEdge("warn", "background_job_retry", {
      jobId: envelope.jobId,
      jobType: envelope.jobType,
      error: err instanceof Error ? err.message : String(err),
    });
    metrics.retried += 1;
    message.retry({ delaySeconds: 60 });
  } finally {
    metrics.processed += 1;
    metrics.recordProcessingDuration(Date.now() - startedAt);
  }
}

export async function consumeQueueBatch(input: {
  batch: QueueBatchLike;
  env: CloudflareWorkerEnv;
  store: EdgeSupabaseStore;
  idempotency: QueueIdempotencyGuard;
  destRateLimiter: SlidingWindowRateLimiter;
  metrics: EdgeQueueMetrics;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const { batch, env, store, idempotency, destRateLimiter, metrics, fetchImpl } =
    input;

  // Tratamento explícito de Dead Letter Queue
  if (batch.queue.endsWith("-dlq")) {
    for (const msg of batch.messages) {
      metrics.dlqCount += 1;
      const body = msg.body as Partial<QueueJobEnvelope> | null;
      logEdge("error", "dlq_message_captured", {
        queue: batch.queue,
        jobId: body?.jobId ?? msg.id,
        jobType: body?.jobType ?? "unknown",
        workspaceId: body?.workspaceId ?? "unknown",
      });
      if (
        body?.jobType === "webhook.delivery" &&
        body.payloadRef &&
        typeof (body.payloadRef as WebhookDeliveryPayloadRef).deliveryId === "string"
      ) {
        await store
          .updateWebhookDelivery(
            (body.payloadRef as WebhookDeliveryPayloadRef).deliveryId,
            {
              status: "failed",
              last_error: "Movida para Dead Letter Queue após esgotar tentativas.",
            },
            "pending"
          )
          .catch(() => {});
      }
      msg.ack();
    }
    return;
  }

  const maxConcurrency = Math.max(
    1,
    Math.min(16, Number(env.WEBHOOK_MAX_CONCURRENCY ?? 4))
  );

  // Executa lote com concorrência controlada
  const queueItems = Array.from(batch.messages);
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < queueItems.length) {
      const msg = queueItems[cursor];
      cursor += 1;

      const validated = validateQueueJobEnvelope(msg.body);
      if (!validated.ok) {
        metrics.failedPermanent += 1;
        logEdge("warn", "invalid_queue_envelope_acked", {
          queue: batch.queue,
          messageId: msg.id,
          error: validated.error,
        });
        msg.ack();
        continue;
      }

      if (validated.envelope.jobType === "webhook.delivery") {
        await processWebhookDeliveryJob({
          message: msg,
          envelope: validated.envelope as QueueJobEnvelope<WebhookDeliveryPayloadRef>,
          env,
          store,
          idempotency,
          destRateLimiter,
          metrics,
          fetchImpl,
        });
      } else {
        await processBackgroundJob({
          message: msg,
          envelope: validated.envelope,
          env,
          metrics,
          fetchImpl,
        });
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(maxConcurrency, queueItems.length) }, () =>
      runWorker()
    )
  );
}
