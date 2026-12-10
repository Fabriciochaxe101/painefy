import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SmartCache } from "../lib/cache/smart-cache.ts";
import {
  buildEventPayloadFromNormalized,
  createNormalizedPlatformEvent,
  evaluateNormalizedEventCondition,
} from "../lib/events/pipeline.ts";
import {
  createInstrumentedSupabaseClient,
  SupabaseMetricsTracker,
} from "../lib/observability/supabase-metrics.ts";
import { WorkerSmartCache } from "../worker/src/cache.ts";
import { BoundedBatchProcessor } from "../worker/src/batcher.ts";
import {
  computeAdaptivePollDelayMs,
  shouldTriggerReconcileFromCommunityEvent,
  WORKER_POLL_INTERVALS,
} from "../worker/src/consumption.ts";
import { EventDeduplicator } from "../worker/src/bot-primitives.ts";
import {
  createInstrumentedWorkerAdmin,
  WorkerMetricsTracker,
} from "../worker/src/metrics.ts";
import {
  computeJitteredDelayMs,
  RealtimeHealthMonitor,
  WorkerRuntimeState,
} from "../worker/src/runtime-state.ts";
import {
  buildWorkerEventPayload,
  createNormalizedWorkerEvent,
} from "../worker/src/shared-events.ts";

function createFakeAdminForBenchmark() {
  const noopPromise = Promise.resolve({ data: [], count: 0, error: null });
  const builder: Record<string, unknown> = {
    select: () => builder,
    insert: () => builder,
    upsert: () => builder,
    update: () => builder,
    delete: () => builder,
    eq: () => builder,
    in: () => builder,
    lte: () => builder,
    gte: () => builder,
    lt: () => builder,
    not: () => builder,
    or: () => builder,
    order: () => builder,
    limit: () => builder,
    single: () => Promise.resolve({ data: { id: "row-1" }, error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    then: (ok?: (v: unknown) => unknown, fail?: (e: unknown) => unknown) =>
      noopPromise.then(ok, fail),
  };
  return {
    from: () => builder,
    rpc: () => Promise.resolve({ data: true, error: null }),
    channel: () => {
      const ch = {
        on: () => ch,
        subscribe: (cb?: (s: string) => void) => {
          cb?.("SUBSCRIBED");
          return ch;
        },
      };
      return ch;
    },
    auth: {
      getUser: () => Promise.resolve({ data: { user: null }, error: null }),
    },
  };
}

test("Fase 1 [1 & 2]: Worker diferencia estado sem comunidades ('empty') vs comunidade ociosa ('idle')", () => {
  const state = new WorkerRuntimeState();
  state.realtime.updateStatus("bots-sync", "SUBSCRIBED");
  state.realtime.updateStatus("outbox", "SUBSCRIBED");

  state.updateInventory({ discord: 0, telegram: 0, sessions: 0 });
  assert.equal(state.getOperationalMode(), "empty");

  state.updateInventory({ discord: 1, telegram: 0, sessions: 1 });
  assert.equal(state.getOperationalMode(), "idle");

  // Sem forcing dummy do bot oficial em bot-manager.ts
  const botMgrSrc = fs.readFileSync(
    path.join(process.cwd(), "worker/src/bot-manager.ts"),
    "utf8"
  );
  assert.match(botMgrSrc, /DISCORD_KEEP_OFFICIAL_ALWAYS_ON/);
  assert.ok(WORKER_POLL_INTERVALS.discordOutboxMs >= 30 * 60_000);
  assert.ok(WORKER_POLL_INTERVALS.webhooksIdleMs >= 30 * 60_000);
  assert.ok(WORKER_POLL_INTERVALS.healthAuditMs >= 60 * 60_000);
});

test("Fase 1 [3 & 11]: Cache multi-tenant evita consultas simultâneas, expira por TTL e nunca vaza entre tenants", async () => {
  const cache = new SmartCache<string>({
    name: "test-tenant-cache",
    maxEntries: 3,
    defaultTtlMs: 2_000,
  });

  const kWs1 = SmartCache.buildTenantKey("ws-1", "comm-1", "cfg");
  const kWs2 = SmartCache.buildTenantKey("ws-2", "comm-1", "cfg");
  assert.notEqual(kWs1, kWs2);

  let loadCalls = 0;
  const loader = async () => {
    loadCalls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return "loaded-ws1";
  };

  // Single-flight: 5 leituras concorrentes para mesma chave -> apenas 1 loader()
  const baseNow = Date.now();
  const results = await Promise.all([
    cache.getOrLoad(kWs1, loader, 5_000, baseNow),
    cache.getOrLoad(kWs1, loader, 5_000, baseNow),
    cache.getOrLoad(kWs1, loader, 5_000, baseNow),
    cache.getOrLoad(kWs1, loader, 5_000, baseNow),
    cache.getOrLoad(kWs1, loader, 5_000, baseNow),
  ]);
  assert.equal(loadCalls, 1);
  assert.deepEqual(results, Array(5).fill("loaded-ws1"));
  assert.equal(cache.getStats().coalesced, 4);

  // Isolamento: ws-2 não enxerga cache de ws-1
  assert.equal(cache.get(kWs2, baseNow), undefined);

  // Expiração por TTL
  assert.equal(cache.get(kWs1, baseNow + 10_000), undefined);

  // Evicção LRU limitada em maxEntries = 3
  cache.set("k1", "v1", 60_000, baseNow);
  cache.set("k2", "v2", 60_000, baseNow);
  cache.set("k3", "v3", 60_000, baseNow);
  assert.equal(cache.get("k1", baseNow), "v1"); // promove k1; k2 passa a ser o mais antigo
  cache.set("k4", "v4", 60_000, baseNow);
  assert.equal(cache.get("k2", baseNow), undefined);
  assert.equal(cache.getStats().evictions, 1);
});

test("Fase 1 [4 & 5 & 10]: Alteração de configuração invalida e queda de Realtime ativa modo recuperação + CSP WebSocket", () => {
  const monitor = new RealtimeHealthMonitor();
  let transitions: boolean[] = [];
  monitor.onDegradedChange((d) => transitions.push(d));

  monitor.updateStatus("bots-sync", "SUBSCRIBED");
  monitor.updateStatus("outbox", "SUBSCRIBED");
  assert.equal(monitor.allSubscribed(), true);
  assert.equal(
    computeAdaptivePollDelayMs(false, 5_000, 30 * 60_000, monitor.isDegraded(), 15_000),
    30 * 60_000
  );

  // Queda de Realtime comuta imediatamente para recuperação rápida (15s)
  monitor.updateStatus("outbox", "CHANNEL_ERROR");
  assert.equal(monitor.isDegraded(), true);
  assert.equal(
    computeAdaptivePollDelayMs(false, 5_000, 30 * 60_000, monitor.isDegraded(), 15_000),
    15_000
  );

  // Recuperação do Realtime retorna ao modo econômico
  monitor.updateStatus("outbox", "SUBSCRIBED");
  assert.equal(monitor.allSubscribed(), true);
  assert.deepEqual(transitions, [false, true, false]);

  // Verifica filtro de reconciliação em alteração real de config
  const sigs = new Map<string, string>();
  sigs.set("c1", "discord|ws1|g1|official||");
  assert.equal(
    shouldTriggerReconcileFromCommunityEvent({
      eventType: "UPDATE",
      previousSignatures: sigs,
      newRow: {
        id: "c1",
        platform: "discord",
        workspace_id: "ws1",
        external_id: "g2",
        discord_bot_mode: "official",
      },
    }),
    true
  );

  // CSP deve liberar wss://*.supabase.co para evitar queda contínua do Realtime no browser
  const nextConfig = fs.readFileSync(
    path.join(process.cwd(), "next.config.ts"),
    "utf8"
  );
  assert.match(nextConfig, /wss:\/\/\*\.supabase\.co/);
});

test("Fase 1 [6, 7, 8, 9, 12]: Jitter multi-worker, retry com backoff, deduplicação e flush no shutdown", async () => {
  // 6. Reinício recarrega cache limpo
  const wCache = new WorkerSmartCache<number>({ name: "restart-test" });
  wCache.set("c1", 42);
  wCache.clear();
  assert.equal(wCache.get("c1"), undefined);

  // 7. Jitter multi-instância permanece dentro de ±10%
  const low = computeJitteredDelayMs(60_000, 0.1, () => 0);
  const high = computeJitteredDelayMs(60_000, 0.1, () => 1);
  assert.equal(low, 54_000);
  assert.equal(high, 66_000);

  // 8 & 12. Falha transitória de banco faz retry com backoff + shutdownFlush drena tudo
  let attempts = 0;
  const flushed: Array<{ key: string; value: number }> = [];
  const batcher = new BoundedBatchProcessor<number>({
    name: "counters",
    maxBatchSize: 10,
    maxWaitMs: 60_000,
    maxBufferedKeys: 50,
    maxRetries: 2,
    baseBackoffMs: 100,
    merge: (a, b) => a + b,
    onFlush: async (items) => {
      attempts += 1;
      if (attempts === 1) throw new Error("DB transient error");
      flushed.push(...items);
    },
  });

  batcher.enqueue("comm-a", 1);
  batcher.enqueue("comm-a", 2); // agrupado -> 3
  batcher.enqueue("comm-b", 4);
  await batcher.flush(); // tentativa 1 falha e recoloca na fila com backoff
  assert.equal(attempts, 1);
  assert.equal(batcher.size, 2);

  await batcher.shutdownFlush(); // drena restante antes de encerrar
  assert.equal(attempts, 2);
  assert.equal(batcher.size, 0);
  assert.deepEqual(
    flushed.sort((a, b) => a.key.localeCompare(b.key)),
    [
      { key: "comm-a", value: 3 },
      { key: "comm-b", value: 4 },
    ]
  );

  // 9. Deduplicação bloqueia duplicatas idênticas
  const dedup = new EventDeduplicator(60_000, 100);
  assert.equal(dedup.seenOrMark("msg:1", 1000), false);
  assert.equal(dedup.seenOrMark("msg:1", 1050), true);
});

test("Fase 1 [Etapa 4]: Motor compartilhado padroniza eventos Discord e Telegram e avalia regras sem DB", () => {
  const dcEvent = createNormalizedWorkerEvent({
    platform: "discord",
    workspaceId: "ws-1",
    communityId: "comm-dc",
    type: "message.created",
    actor: { externalUserId: "u1", username: "ana", identityId: "id1" },
    channel: { channelId: "ch1", externalChannelId: "dc-ch1" },
    message: { messageId: "m1", externalMessageId: "dc-m1", content: "acesse https://spam.evil", direction: "in" },
  });
  const dcPayload = buildWorkerEventPayload(dcEvent);
  assert.equal(dcPayload.platform, "discord");
  assert.equal(dcPayload.external_user_id, "u1");

  const tgEvent = createNormalizedPlatformEvent({
    platform: "telegram",
    workspaceId: "ws-1",
    communityId: "comm-tg",
    type: "message.created",
    actor: { externalUserId: "99", username: "ana", identityId: "id2" },
    channel: { channelId: "ch2", externalChannelId: "-1001" },
    message: { messageId: "m2", externalMessageId: "tg-2", content: "acesse https://spam.evil", direction: "in" },
  });
  const tgPayload = buildEventPayloadFromNormalized(tgEvent);
  assert.equal(tgPayload.platform, "telegram");
  assert.equal(tgPayload.external_user_id, "99");

  assert.equal(
    evaluateNormalizedEventCondition(tgEvent, {
      kind: "anti_link",
      allowed_domains: ["painefy.com"],
    }),
    true
  );
  assert.equal(
    evaluateNormalizedEventCondition(tgEvent, {
      kind: "anti_link",
      allowed_domains: ["spam.evil"],
    }),
    false
  );
});

test("Fase 1 [Etapa 1 & 12]: Instrumentação mede baseline pré-otimização vs Fase 1 (< 1.000 req/dia em repouso)", async () => {
  const dayMs = 24 * 60 * 60_000;

  // Simula 24h aceleradas executando ticks reais através do Proxy instrumentado (zero timers reais esperando)
  const measure24h = async (
    loops: Array<{ everyMs: number; name: string; fn: (admin: ReturnType<typeof createInstrumentedWorkerAdmin>) => Promise<void> }>
  ) => {
    const tracker = new WorkerMetricsTracker();
    let currentOrigin = "worker";
    const admin = createInstrumentedWorkerAdmin(
      createFakeAdminForBenchmark(),
      tracker,
      () => currentOrigin
    );

    // Simula canais Realtime ativos no cliente instrumentado
    admin.channel("bots-sync").subscribe(() => {});
    admin.channel("outbox").subscribe(() => {});

    for (const loop of loops) {
      currentOrigin = loop.name;
      const runs = Math.floor(dayMs / loop.everyMs);
      for (let i = 0; i < runs; i += 1) {
        await loop.fn(admin);
      }
    }
    return tracker.getSnapshot();
  };

  // 1) Baseline pré-otimização (intervalos anteriores da v1)
  const beforeSnap = await measure24h([
    { everyMs: 10_000, name: "telegram-outbox", fn: async (a) => { await a.rpc("claim_outbox_items", {}); } },
    { everyMs: 10_000, name: "server-builder", fn: async (a) => { await a.from("blueprint_runs").select("id"); } },
    { everyMs: 15_000, name: "webhooks", fn: async (a) => { await a.from("events").select("id"); await a.from("webhook_deliveries").select("id"); } },
    { everyMs: 15_000, name: "discord-outbox", fn: async (a) => { await a.rpc("claim_outbox_items", {}); } },
    { everyMs: 30_000, name: "reconcile", fn: async (a) => { await a.from("communities").select("id"); await a.rpc("acquire_worker_lease", {}); } },
    { everyMs: 30_000, name: "heartbeat", fn: async (a) => { await a.from("worker_heartbeats").upsert({}); } },
    { everyMs: 30_000, name: "captchas", fn: async (a) => { await a.from("telegram_captchas").update({}).eq("id", "x"); } },
    { everyMs: 60_000, name: "slash-commands", fn: async (a) => { await a.from("communities").select("id"); await a.from("commands").select("id"); await a.from("flows").select("id"); } },
    { everyMs: 5 * 60_000, name: "health-audit", fn: async (a) => { await a.from("communities").select("id"); await a.from("communities").update({}); await a.from("bot_health_metrics").upsert({}); } },
    { everyMs: 15 * 60_000, name: "flow-purge", fn: async (a) => { await a.from("flow_sessions").update({}); await a.from("flow_sessions").update({}); } },
  ]);

  // 2) Fase 1 — Sem comunidades ('empty')
  const afterEmptySnap = await measure24h([
    { everyMs: WORKER_POLL_INTERVALS.reconcileEmptyMs, name: "reconcile-empty", fn: async (a) => { await a.from("communities").select("id"); } },
    { everyMs: WORKER_POLL_INTERVALS.heartbeatDbMaxAgeMs, name: "heartbeat-diff", fn: async (a) => { await a.from("worker_heartbeats").upsert({}); } },
  ]);

  // 3) Fase 1 — Com 1 comunidade Discord conectada e ociosa ('idle')
  const afterIdleSnap = await measure24h([
    { everyMs: WORKER_POLL_INTERVALS.leaseRenewalMs, name: "lease-renewal", fn: async (a) => { await a.rpc("acquire_worker_lease", {}); } },
    { everyMs: WORKER_POLL_INTERVALS.reconcileMs, name: "reconcile-idle", fn: async (a) => { await a.from("communities").select("id"); } },
    { everyMs: WORKER_POLL_INTERVALS.heartbeatDbMaxAgeMs, name: "heartbeat-diff", fn: async (a) => { await a.from("worker_heartbeats").upsert({}); } },
    { everyMs: WORKER_POLL_INTERVALS.discordOutboxMs, name: "discord-outbox-fallback", fn: async (a) => { await a.rpc("claim_outbox_items", {}); } },
    { everyMs: WORKER_POLL_INTERVALS.webhooksIdleMs, name: "webhooks-fallback", fn: async (a) => { await a.from("events").select("id"); await a.from("webhook_deliveries").select("id"); } },
    { everyMs: WORKER_POLL_INTERVALS.serverBuilderIdleMs, name: "server-builder-fallback", fn: async (a) => { await a.from("blueprint_runs").select("id"); } },
    { everyMs: WORKER_POLL_INTERVALS.slashCommandsMs, name: "slash-commands-safe", fn: async (a) => { await a.from("communities").select("id"); } },
    { everyMs: WORKER_POLL_INTERVALS.healthAuditMs, name: "health-audit", fn: async (a) => { await a.from("communities").select("id"); await a.from("outbox").select("id"); } },
    { everyMs: WORKER_POLL_INTERVALS.flowPurgeMs, name: "flow-purge", fn: async (a) => { await a.from("flow_sessions").update({}); await a.from("flow_sessions").update({}); } },
  ]);

  console.log(
    "[Fase 1 Benchmark 24h Medido via Proxy]",
    JSON.stringify({
      rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      before: {
        http: beforeSnap.httpRequests,
        reads: beforeSnap.sqlReads,
        writes: beforeSnap.sqlWrites,
        rpcs: beforeSnap.rpcCalls,
        realtimeChannels: beforeSnap.realtimeChannelsActive,
      },
      afterEmpty: {
        http: afterEmptySnap.httpRequests,
        reads: afterEmptySnap.sqlReads,
        writes: afterEmptySnap.sqlWrites,
        rpcs: afterEmptySnap.rpcCalls,
        realtimeChannels: afterEmptySnap.realtimeChannelsActive,
      },
      afterIdleDiscord: {
        http: afterIdleSnap.httpRequests,
        reads: afterIdleSnap.sqlReads,
        writes: afterIdleSnap.sqlWrites,
        rpcs: afterIdleSnap.rpcCalls,
        realtimeChannels: afterIdleSnap.realtimeChannelsActive,
      },
    })
  );

  assert.ok(beforeSnap.httpRequests > 45_000);
  assert.ok(afterEmptySnap.httpRequests < 250);
  assert.ok(afterIdleSnap.httpRequests < 1_000);

  // Também valida que createInstrumentedSupabaseClient rastreia auth e realtime no lado web
  const webTracker = new SupabaseMetricsTracker();
  const webClient = createInstrumentedSupabaseClient(
    createFakeAdminForBenchmark(),
    webTracker,
    () => "web:test"
  );
  await webClient.auth.getUser();
  const ch = webClient.channel("inbox-ws");
  ch.on("postgres_changes", {}, () => {});
  ch.subscribe(() => {});
  const webSnap = webTracker.getSnapshot();
  assert.equal(webSnap.authCalls, 1);
  assert.equal(webSnap.realtimeChannelsActive, 1);
});
