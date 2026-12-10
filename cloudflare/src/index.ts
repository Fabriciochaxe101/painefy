import {
  NonceReplayGuard,
  SlidingWindowRateLimiter,
  verifyInternalQueueRequest,
} from "./auth.ts";
import {
  QUEUE_SCHEMA_VERSION,
  type CloudflareWorkerEnv,
} from "./contracts.ts";
import { consumeQueueBatch, type QueueBatchLike } from "./consumer.ts";
import { QueueIdempotencyGuard } from "./idempotency.ts";
import { EdgeQueueMetrics, logEdge } from "./observability.ts";
import { handleEnqueueBatch, handleEnqueueSingle } from "./producer.ts";
import {
  createEdgeSupabaseStore,
  type EdgeSupabaseStore,
} from "./supabase-rest.ts";

export interface WorkerRuntimeDeps {
  replayGuard: NonceReplayGuard;
  rateLimiter: SlidingWindowRateLimiter;
  destRateLimiter: SlidingWindowRateLimiter;
  idempotency: QueueIdempotencyGuard;
  metrics: EdgeQueueMetrics;
  storeFactory?: (env: CloudflareWorkerEnv) => EdgeSupabaseStore;
  fetchImpl?: typeof fetch;
}

export function createWorkerDeps(): WorkerRuntimeDeps {
  return {
    replayGuard: new NonceReplayGuard(),
    rateLimiter: new SlidingWindowRateLimiter(60_000, 2_000),
    destRateLimiter: new SlidingWindowRateLimiter(60_000, 2_000),
    idempotency: new QueueIdempotencyGuard(),
    metrics: new EdgeQueueMetrics(),
  };
}

const defaultDeps = createWorkerDeps();

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export async function handleWorkerFetch(
  request: Request,
  env: CloudflareWorkerEnv,
  deps: WorkerRuntimeDeps = defaultDeps
): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET" && url.pathname === "/health") {
    return jsonResponse(200, {
      ok: true,
      service: "painefy-cloudflare-queues",
      environment: env.ENVIRONMENT ?? "development",
      schemaVersion: QUEUE_SCHEMA_VERSION,
      queuesConfigured: {
        webhooks: Boolean(env.WEBHOOK_DELIVERIES_QUEUE),
        background: Boolean(env.BACKGROUND_JOBS_QUEUE),
      },
      metrics: deps.metrics.getSnapshot(),
    });
  }

  if (
    request.method === "POST" &&
    (url.pathname === "/v1/enqueue" || url.pathname === "/v1/enqueue/batch")
  ) {
    const bodyText = await request.text();
    const auth = await verifyInternalQueueRequest({
      secret: env.PAINEFY_QUEUE_SHARED_SECRET,
      timestampHeader: request.headers.get("X-Painefy-Timestamp"),
      nonceHeader: request.headers.get("X-Painefy-Nonce"),
      signatureHeader: request.headers.get("X-Painefy-Signature"),
      bodyText,
      replayGuard: deps.replayGuard,
    });

    if (!auth.ok) {
      return jsonResponse(auth.status, { ok: false, error: auth.error });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      return jsonResponse(400, { ok: false, error: "JSON inválido." });
    }

    if (url.pathname === "/v1/enqueue/batch") {
      const items =
        parsed && typeof parsed === "object" && "items" in parsed
          ? (parsed as { items?: unknown }).items
          : parsed;
      const result = await handleEnqueueBatch({
        rawItems: items,
        env,
        rateLimiter: deps.rateLimiter,
        metrics: deps.metrics,
      });
      return jsonResponse(result.status, result.body);
    }

    const delaySeconds =
      parsed &&
      typeof parsed === "object" &&
      "delaySeconds" in parsed &&
      typeof (parsed as { delaySeconds?: unknown }).delaySeconds === "number"
        ? (parsed as { delaySeconds: number }).delaySeconds
        : undefined;

    const payload =
      parsed && typeof parsed === "object" && "envelope" in parsed
        ? (parsed as { envelope: unknown }).envelope
        : parsed;

    const result = await handleEnqueueSingle({
      rawPayload: payload,
      env,
      rateLimiter: deps.rateLimiter,
      metrics: deps.metrics,
      delaySeconds,
    });
    return jsonResponse(result.status, result.body);
  }

  return jsonResponse(404, { ok: false, error: "Rota não encontrada." });
}

export async function handleWorkerQueue(
  batch: QueueBatchLike,
  env: CloudflareWorkerEnv,
  deps: WorkerRuntimeDeps = defaultDeps
): Promise<void> {
  const store = deps.storeFactory
    ? deps.storeFactory(env)
    : (() => {
        const supabaseUrl = env.SUPABASE_URL?.trim();
        const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
        if (!supabaseUrl || !serviceKey) {
          throw new Error("Secrets SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY obrigatórios.");
        }
        return createEdgeSupabaseStore({
          supabaseUrl,
          serviceRoleKey: serviceKey,
          metrics: deps.metrics,
          fetchImpl: deps.fetchImpl,
        });
      })();

  await consumeQueueBatch({
    batch,
    env,
    store,
    idempotency: deps.idempotency,
    destRateLimiter: deps.destRateLimiter,
    metrics: deps.metrics,
    fetchImpl: deps.fetchImpl,
  });
}

const workerEntrypoint = {
  async fetch(request: Request, env: CloudflareWorkerEnv): Promise<Response> {
    try {
      return await handleWorkerFetch(request, env, defaultDeps);
    } catch (err) {
      logEdge("error", "unhandled_fetch_error", {
        error: err instanceof Error ? err.message : String(err),
      });
      return jsonResponse(500, { ok: false, error: "Erro interno no worker." });
    }
  },
  async queue(batch: QueueBatchLike, env: CloudflareWorkerEnv): Promise<void> {
    await handleWorkerQueue(batch, env, defaultDeps);
  },
};

export default workerEntrypoint;
