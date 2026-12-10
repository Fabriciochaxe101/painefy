import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { computeAdaptivePollDelayMs, WORKER_POLL_INTERVALS } from "./consumption.js";
import { decryptWorkerSecret } from "./crypto.js";
import { logWorker, shouldEmitRealtimeStatusLog } from "./logger.js";
import {
  isWorkerWebhookQueueEnabled,
  publishWorkerJobToCloudflare,
  WORKER_QUEUE_SCHEMA_VERSION,
} from "./queue-bridge.js";
import {
  computeJitteredDelayMs,
  type WorkerRuntimeState,
} from "./runtime-state.js";
import { validateSafeWebhookUrl } from "./ssrf.js";

interface EventRow {
  id: string;
  workspace_id: string;
  community_id: string | null;
  type: string;
  payload: Record<string, unknown>;
  created_at: string;
}

interface EndpointRow {
  id: string;
  workspace_id: string;
  url: string;
  encrypted_secret: string | null;
  event_types: string[];
  enabled: boolean;
}

interface DeliveryRow {
  id: string;
  endpoint_id: string;
  event_id: string;
  status: "pending" | "success" | "failed";
  attempts: number;
  next_attempt_at: string;
}

// Backoff exponencial: 1m, 5m, 30m, 2h, 12h (máximo 6 tentativas no total)
const BACKOFF_MS = [
  60 * 1000,
  5 * 60 * 1000,
  30 * 60 * 1000,
  2 * 60 * 60 * 1000,
  12 * 60 * 60 * 1000,
];
const MAX_ATTEMPTS = 6;
const REQUEST_TIMEOUT_MS = 10_000;

const inFlightDeliveries = new Set<string>();

export async function enqueueDeliveriesForEvent(
  admin: SupabaseClient,
  event: EventRow
): Promise<void> {
  // Garante regra do plano: workspace no plano Grátis não dispara webhooks de saída
  const { data: sub } = await admin
    .from("workspace_subscriptions")
    .select("plan, status, current_period_end, past_due_since")
    .eq("workspace_id", event.workspace_id)
    .maybeSingle();

  const plan = String(sub?.plan ?? "free");
  const status = String(sub?.status ?? "active");
  const now = Date.now();
  const inPaidPeriod =
    Boolean(sub?.current_period_end) &&
    new Date(String(sub?.current_period_end)).getTime() > now;
  const inGrace =
    status === "past_due" &&
    Boolean(sub?.past_due_since) &&
    now - new Date(String(sub?.past_due_since)).getTime() <= 3 * 86_400_000;
  const webhooksAllowed =
    plan !== "free" &&
    (status === "active" ||
      (status === "canceled" && inPaidPeriod) ||
      inGrace);

  if (!webhooksAllowed) return;

  const { data: endpoints } = await admin
    .from("webhook_endpoints")
    .select("id, workspace_id, url, encrypted_secret, event_types, enabled")
    .eq("workspace_id", event.workspace_id)
    .eq("enabled", true);

  if (!endpoints || endpoints.length === 0) return;

  const matching = (endpoints as EndpointRow[]).filter(
    (ep) => ep.event_types.includes(event.type) || ep.event_types.includes("*")
  );

  if (matching.length === 0) return;

  const { data: created } = await admin
    .from("webhook_deliveries")
    .upsert(
      matching.map((ep) => ({
        endpoint_id: ep.id,
        event_id: event.id,
        status: "pending",
        attempts: 0,
        next_attempt_at: new Date().toISOString(),
      })),
      { onConflict: "endpoint_id,event_id", ignoreDuplicates: true }
    )
    .select("id, endpoint_id, event_id, status, attempts, next_attempt_at");

  if (!created || created.length === 0) return;

  const useCloudflareQueue = isWorkerWebhookQueueEnabled();

  for (const delivery of created as DeliveryRow[]) {
    const ep = matching.find((m) => m.id === delivery.endpoint_id);
    if (!ep) continue;

    if (useCloudflareQueue) {
      // Transactional outbox: a linha `pending` já está persistida no banco.
      // Se Cloudflare aceitar, evita processamento duplo no Node.js; se falhar, faz fallback local seguro.
      const pub = await publishWorkerJobToCloudflare({
        schemaVersion: WORKER_QUEUE_SCHEMA_VERSION,
        eventId: event.id,
        jobId: delivery.id,
        jobType: "webhook.delivery",
        workspaceId: event.workspace_id,
        communityId: event.community_id,
        createdAt: event.created_at,
        attempt: delivery.attempts ?? 0,
        payloadRef: {
          deliveryId: delivery.id,
          endpointId: ep.id,
          eventId: event.id,
        },
      });
      if (pub.published) {
        continue;
      }
      logWorker(
        "warn",
        "Worker Webhooks",
        `Fallback local ativado: publicação Cloudflare indisponível (${pub.reason ?? "desconhecido"})`,
        { deliveryId: delivery.id },
        "cf_webhook_publish_fallback"
      );
    }

    void deliverWebhook(admin, delivery, ep, event);
  }
}

async function deliverWebhook(
  admin: SupabaseClient,
  delivery: DeliveryRow,
  endpoint: EndpointRow,
  event: EventRow
): Promise<void> {
  if (inFlightDeliveries.has(delivery.id)) return;
  inFlightDeliveries.add(delivery.id);

  const startedAt = Date.now();
  const nextAttempts = delivery.attempts + 1;

  try {
    if (!endpoint.enabled) {
      await admin
        .from("webhook_deliveries")
        .update({
          status: "failed",
          last_error: "Endpoint desativado.",
        })
        .eq("id", delivery.id);
      return;
    }

    const ssrfCheck = await validateSafeWebhookUrl(endpoint.url);
    if (!ssrfCheck.safe) {
      await admin
        .from("webhook_deliveries")
        .update({
          status: "failed",
          attempts: nextAttempts,
          last_error: `Bloqueado por proteção SSRF: ${ssrfCheck.reason}`,
        })
        .eq("id", delivery.id);
      return;
    }

    const bodyString = JSON.stringify({
      id: event.id,
      type: event.type,
      workspace_id: event.workspace_id,
      community_id: event.community_id,
      created_at: event.created_at,
      data: event.payload,
    });

    let signingSecret = "";
    if (endpoint.encrypted_secret) {
      signingSecret = decryptWorkerSecret(endpoint.encrypted_secret);
    } else {
      await admin
        .from("webhook_deliveries")
        .update({
          status: "failed",
          attempts: nextAttempts,
          last_error: "Segredo de assinatura do webhook ausente.",
        })
        .eq("id", delivery.id);
      return;
    }

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = crypto
      .createHmac("sha256", signingSecret)
      .update(`${timestamp}.${bodyString}`)
      .digest("hex");

    const response = await fetch(ssrfCheck.url.toString(), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
      await scheduleRetryOrFail(
        admin,
        delivery.id,
        nextAttempts,
        response.status,
        responseMs,
        "Redirecionamento HTTP bloqueado por política anti-SSRF."
      );
      return;
    }

    if (response.ok) {
      await admin
        .from("webhook_deliveries")
        .update({
          status: "success",
          attempts: nextAttempts,
          response_status: response.status,
          response_ms: responseMs,
          last_error: null,
        })
        .eq("id", delivery.id);
      return;
    }

    const errSnippet = await response.text().catch(() => "");
    await scheduleRetryOrFail(
      admin,
      delivery.id,
      nextAttempts,
      response.status,
      responseMs,
      `HTTP ${response.status}${errSnippet ? `: ${errSnippet.slice(0, 200)}` : ""}`
    );
  } catch (err) {
    const responseMs = Date.now() - startedAt;
    const message =
      err instanceof Error ? err.message : "Erro de rede ao entregar webhook.";
    await scheduleRetryOrFail(
      admin,
      delivery.id,
      nextAttempts,
      null,
      responseMs,
      message.slice(0, 300)
    );
  } finally {
    inFlightDeliveries.delete(delivery.id);
  }
}

let retryWakeupTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleExactWebhookRetryWakeup(admin: SupabaseClient, delayMs: number): void {
  if (retryWakeupTimer) return;
  const timer = setTimeout(() => {
    retryWakeupTimer = null;
    void scanPendingDeliveriesAndRecentEvents(admin);
  }, Math.max(1_000, delayMs + 500));
  timer.unref?.();
  retryWakeupTimer = timer;
}

async function scheduleRetryOrFail(
  admin: SupabaseClient,
  deliveryId: string,
  attempts: number,
  responseStatus: number | null,
  responseMs: number,
  lastError: string
): Promise<void> {
  if (attempts >= MAX_ATTEMPTS) {
    await admin
      .from("webhook_deliveries")
      .update({
        status: "failed",
        attempts,
        response_status: responseStatus,
        response_ms: responseMs,
        last_error: lastError,
      })
      .eq("id", deliveryId);
    return;
  }

  const delayMs = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
  const nextAttemptAt = new Date(Date.now() + delayMs).toISOString();

  await admin
    .from("webhook_deliveries")
    .update({
      status: "pending",
      attempts,
      response_status: responseStatus,
      response_ms: responseMs,
      next_attempt_at: nextAttemptAt,
      last_error: lastError,
    })
    .eq("id", deliveryId);

  scheduleExactWebhookRetryWakeup(admin, delayMs);
}

async function scanPendingDeliveriesAndRecentEvents(
  admin: SupabaseClient
): Promise<boolean> {
  let hadWork = false;
  try {
    // 1. Varredura de segurança para eventos dos últimos 2 minutos ainda sem delivery
    const twoMinAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const { data: recentEvents } = await admin
      .from("events")
      .select("id, workspace_id, community_id, type, payload, created_at")
      .gte("created_at", twoMinAgo)
      .order("created_at", { ascending: true })
      .limit(50);

    for (const ev of (recentEvents ?? []) as EventRow[]) {
      hadWork = true;
      await enqueueDeliveriesForEvent(admin, ev);
    }

    // 2. Processa entregas pendentes vencidas (retries)
    const nowIso = new Date().toISOString();
    const { data: dueDeliveries } = await admin
      .from("webhook_deliveries")
      .select(
        `
        id,
        endpoint_id,
        event_id,
        status,
        attempts,
        next_attempt_at,
        webhook_endpoints ( id, workspace_id, url, encrypted_secret, event_types, enabled ),
        events ( id, workspace_id, community_id, type, payload, created_at )
      `
      )
      .eq("status", "pending")
      .lte("next_attempt_at", nowIso)
      .order("next_attempt_at", { ascending: true })
      .limit(25);

    const useCloudflareQueue = isWorkerWebhookQueueEnabled();

    for (const row of dueDeliveries ?? []) {
      const epRaw = row.webhook_endpoints as unknown as
        | EndpointRow
        | EndpointRow[]
        | null;
      const evRaw = row.events as unknown as EventRow | EventRow[] | null;
      const ep = Array.isArray(epRaw) ? epRaw[0] : epRaw;
      const ev = Array.isArray(evRaw) ? evRaw[0] : evRaw;
      if (!ep || !ev) continue;

      hadWork = true;

      if (useCloudflareQueue) {
        // Reconciliação econômica: reencaminha entregas persistidas pendentes que não chegaram à fila
        const pub = await publishWorkerJobToCloudflare({
          schemaVersion: WORKER_QUEUE_SCHEMA_VERSION,
          eventId: ev.id,
          jobId: row.id,
          jobType: "webhook.delivery",
          workspaceId: ev.workspace_id,
          communityId: ev.community_id,
          createdAt: ev.created_at,
          attempt: row.attempts ?? 0,
          payloadRef: {
            deliveryId: row.id,
            endpointId: ep.id,
            eventId: ev.id,
          },
        });
        if (pub.published) {
          continue;
        }
      }

      await deliverWebhook(
        admin,
        {
          id: row.id,
          endpoint_id: row.endpoint_id,
          event_id: row.event_id,
          status: row.status,
          attempts: row.attempts,
          next_attempt_at: row.next_attempt_at,
        },
        ep,
        ev
      );
    }
  } catch (err) {
    logWorker(
      "warn",
      "Worker Webhooks",
      "Erro na varredura periódica",
      { error: err instanceof Error ? err.message : String(err) },
      "webhook_scan_error"
    );
  }
  return hadWork;
}

export function startWebhookDispatcher(
  admin: SupabaseClient,
  runtimeState?: WorkerRuntimeState
): void {
  admin
    .channel("discord-worker-events-webhooks")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "events",
      },
      (payload) => {
        const event = payload.new as EventRow;
        runtimeState?.markActivity();
        void enqueueDeliveriesForEvent(admin, event);
      }
    )
    .subscribe((status) => {
      runtimeState?.realtime.updateStatus("events-webhooks", status);
      if (shouldEmitRealtimeStatusLog(status)) {
        logWorker(
          status === "CHANNEL_ERROR" || status === "TIMED_OUT" ? "warn" : "info",
          "Worker",
          `Supabase Realtime events: ${status}`,
          undefined,
          `rt_events_${status}`
        );
      }
    });

  const scheduleNext = async (runNow = false) => {
    const realtimeDegraded = runtimeState ? runtimeState.realtime.isDegraded() : false;
    const hasCommunities = !runtimeState || runtimeState.activeTotalCommunities > 0;
    const hadWork =
      runNow && (hasCommunities || realtimeDegraded)
        ? await scanPendingDeliveriesAndRecentEvents(admin)
        : false;
    const baseDelay = computeAdaptivePollDelayMs(
      hadWork,
      WORKER_POLL_INTERVALS.webhooksActiveMs,
      WORKER_POLL_INTERVALS.webhooksIdleMs,
      realtimeDegraded,
      WORKER_POLL_INTERVALS.webhooksActiveMs
    );
    const delayMs = computeJitteredDelayMs(baseDelay, 0.1);
    const timer = setTimeout(() => {
      void scheduleNext(true);
    }, delayMs);
    timer.unref?.();
  };

  void scheduleNext(true);
}
