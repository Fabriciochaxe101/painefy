import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { encryptSecret } from "../lib/security/crypto.ts";
import {
  classifyBackgroundTaskRuntime,
  enqueueBackgroundJobViaCloudflare,
  enqueueTelegramOutboxViaCloudflare,
  enqueueWebhookDeliveryViaCloudflare,
  isBackgroundQueueEnabled,
  isTelegramQueueEnabled,
  isWebhookQueueEnabled,
  publishJobToCloudflareQueue,
  signQueueRequestNode,
} from "../lib/queues/cloudflare-client.ts";
import {
  isWorkerWebhookQueueEnabled,
  publishWorkerJobToCloudflare,
} from "../worker/src/queue-bridge.ts";
import {
  createWorkerDeps,
  handleWorkerFetch,
  handleWorkerQueue,
} from "../cloudflare/src/index.ts";
import {
  QUEUE_SCHEMA_VERSION,
  validateQueueJobEnvelope,
  type CloudflareWorkerEnv,
  type QueueJobEnvelope,
} from "../cloudflare/src/contracts.ts";
import { decryptEdgeSecret, signOutgoingWebhookHmac } from "../cloudflare/src/crypto.ts";
import { validateSafeWebhookUrlEdge } from "../cloudflare/src/ssrf.ts";
import type {
  EdgeSupabaseStore,
  PersistedWebhookDeliveryContext,
} from "../cloudflare/src/supabase-rest.ts";
import type { QueueMessageLike } from "../cloudflare/src/consumer.ts";

const TEST_SECRET = "painefy-test-shared-secret-32-chars-minimum!";
const TEST_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function makeSignedRequest(
  pathname: string,
  bodyObj: unknown,
  opts?: { secret?: string; timestampSec?: string; nonce?: string }
): Request {
  const bodyText = JSON.stringify(bodyObj);
  const ts = opts?.timestampSec ?? Math.floor(Date.now() / 1000).toString();
  const nonce = opts?.nonce ?? crypto.randomBytes(12).toString("hex");
  const sig = signQueueRequestNode(opts?.secret ?? TEST_SECRET, ts, nonce, bodyText);
  return new Request(`https://queues.painefy.local${pathname}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Painefy-Timestamp": ts,
      "X-Painefy-Nonce": nonce,
      "X-Painefy-Signature": sig,
    },
    body: bodyText,
  });
}

function makeWebhookEnvelope(overrides?: Partial<QueueJobEnvelope>): QueueJobEnvelope {
  return {
    schemaVersion: QUEUE_SCHEMA_VERSION,
    eventId: "evt-1001",
    jobId: "del-1001",
    jobType: "webhook.delivery",
    workspaceId: "ws-alpha",
    communityId: "comm-alpha",
    createdAt: new Date().toISOString(),
    attempt: 0,
    payloadRef: {
      deliveryId: "del-1001",
      endpointId: "ep-1001",
      eventId: "evt-1001",
    },
    ...overrides,
  };
}

function createMockQueueMessage<T>(body: T, id = "msg-1", attempts = 1) {
  let acked = false;
  let retriedDelay: number | null = null;
  const msg: QueueMessageLike<T> & {
    isAcked: () => boolean;
    getRetryDelay: () => number | null;
  } = {
    id,
    body,
    attempts,
    ack() {
      acked = true;
    },
    retry(options) {
      retriedDelay = options?.delaySeconds ?? 0;
    },
    isAcked: () => acked,
    getRetryDelay: () => retriedDelay,
  };
  return msg;
}

function createInMemoryEdgeStore(
  initial: Record<string, PersistedWebhookDeliveryContext>
): EdgeSupabaseStore & {
  rows: Record<string, PersistedWebhookDeliveryContext>;
  ops: { reads: number; writes: number };
  failReads?: boolean;
} {
  const rows = structuredClone(initial);
  const ops = { reads: 0, writes: 0 };
  const store: EdgeSupabaseStore & {
    rows: Record<string, PersistedWebhookDeliveryContext>;
    ops: { reads: number; writes: number };
    failReads?: boolean;
  } = {
    rows,
    ops,
    failReads: false,
    async getWebhookDelivery(deliveryId) {
      ops.reads += 1;
      if (store.failReads) throw new Error("Supabase 503 unavailable");
      return rows[deliveryId] ? structuredClone(rows[deliveryId]) : null;
    },
    async updateWebhookDelivery(deliveryId, patch, onlyIfStatus) {
      ops.writes += 1;
      const row = rows[deliveryId];
      if (!row) return false;
      if (onlyIfStatus && row.status !== onlyIfStatus) return false;
      row.status = patch.status;
      if (patch.attempts !== undefined) row.attempts = patch.attempts;
      if (patch.next_attempt_at !== undefined) row.next_attempt_at = patch.next_attempt_at;
      return true;
    },
  };
  return store;
}

test("Fase 2 [Criptografia Edge + Contratos + Replay + Sobrecarga]: AES-256-GCM compatível e proteção anti-replay/SSRF", async () => {
  // 1. Criptografia Node.js -> Web Crypto Edge compatível byte-a-byte
  const prevKey = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  process.env.BOT_TOKENS_ENCRYPTION_KEY = TEST_ENC_KEY;
  try {
    const encrypted = encryptSecret("whsec_painefy_super_secret_123");
    const decrypted = await decryptEdgeSecret(encrypted, TEST_ENC_KEY);
    assert.equal(decrypted, "whsec_painefy_super_secret_123");
  } finally {
    if (prevKey === undefined) delete process.env.BOT_TOKENS_ENCRYPTION_KEY;
    else process.env.BOT_TOKENS_ENCRYPTION_KEY = prevKey;
  }

  // 2. Assinatura HMAC-SHA256 de webhook idêntica entre Node.js e Cloudflare Edge
  const ts = "1733800000";
  const body = '{"id":"evt-1"}';
  const nodeHmac = crypto
    .createHmac("sha256", "whsec_abc")
    .update(`${ts}.${body}`)
    .digest("hex");
  const edgeHmac = await signOutgoingWebhookHmac("whsec_abc", ts, body);
  assert.equal(edgeHmac, nodeHmac);

  // 3. Rejeição de campo sensível na fila e payload acima do limite
  const badSensitive = validateQueueJobEnvelope({
    ...makeWebhookEnvelope(),
    payloadRef: { deliveryId: "d1", endpointId: "e1", eventId: "ev1", token: "secret" },
  });
  assert.equal(badSensitive.ok, false);

  const oversized = validateQueueJobEnvelope(
    {
      ...makeWebhookEnvelope(),
      payloadRef: {
        deliveryId: "d1",
        endpointId: "e1",
        eventId: "ev1",
        junk: "x".repeat(20_000),
      },
    },
    16_384
  );
  assert.equal(oversized.ok, false);

  // 4. SSRF bloqueia URLs maliciosas / internas e libera HTTPS público
  for (const badUrl of [
    "http://example.com/hook",
    "https://localhost/hook",
    "https://127.0.0.1/hook",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.5/internal",
    "https://[::1]/hook",
    "https://metadata.google.internal/computeMetadata",
    "https://user:pass@example.com/hook",
  ]) {
    assert.equal(validateSafeWebhookUrlEdge(badUrl).safe, false, `Deveria bloquear ${badUrl}`);
  }
  assert.equal(validateSafeWebhookUrlEdge("https://hooks.cliente.com.br/painefy").safe, true);
});

test("Fase 2 [1, 2, 11, 12, 17]: Publicação normal, replay bloqueado, falha na fila, rate limit e feature flags", async () => {
  const sent: unknown[] = [];
  let shouldFailSend = false;

  const env: CloudflareWorkerEnv = {
    ENVIRONMENT: "test",
    PAINEFY_QUEUE_SHARED_SECRET: TEST_SECRET,
    RATE_LIMIT_PER_MIN: "2",
    WEBHOOK_DELIVERIES_QUEUE: {
      async send(body) {
        if (shouldFailSend) throw new Error("Queue backend down");
        sent.push(body);
      },
      async sendBatch(items) {
        sent.push(...items.map((i) => i.body));
      },
    },
  };
  const deps = createWorkerDeps();

  // Healthcheck seguro (sem expor secrets)
  const healthRes = await handleWorkerFetch(
    new Request("https://queues.painefy.local/health"),
    env,
    deps
  );
  assert.equal(healthRes.status, 200);
  const healthText = await healthRes.text();
  assert.doesNotMatch(healthText, /painefy-test-shared-secret/);

  // 1. Publicação normal autenticada
  const req1 = makeSignedRequest("/v1/enqueue", { envelope: makeWebhookEnvelope() }, { nonce: "nonce-unique-001" });
  const res1 = await handleWorkerFetch(req1, env, deps);
  assert.equal(res1.status, 202);
  assert.equal(sent.length, 1);

  // Replay com o mesmo nonce -> 409
  const reqReplay = makeSignedRequest("/v1/enqueue", { envelope: makeWebhookEnvelope() }, { nonce: "nonce-unique-001" });
  const resReplay = await handleWorkerFetch(reqReplay, env, deps);
  assert.equal(resReplay.status, 409);

  // 2. Falha ao publicar -> 502
  shouldFailSend = true;
  const reqFail = makeSignedRequest("/v1/enqueue", { envelope: makeWebhookEnvelope({ jobId: "del-2" }) });
  const resFail = await handleWorkerFetch(reqFail, env, deps);
  assert.equal(resFail.status, 502);
  shouldFailSend = false;

  // 17. Rate limit por workspace -> 429 na 3a tentativa na janela
  const reqRate = makeSignedRequest("/v1/enqueue", { envelope: makeWebhookEnvelope({ jobId: "del-3" }) });
  const resRate = await handleWorkerFetch(reqRate, env, deps);
  assert.equal(resRate.status, 429);

  // 11. Cloudflare indisponível no cliente produtor -> retorno seguro sem lançar exceção
  const offlinePub = await publishWorkerJobToCloudflare(makeWebhookEnvelope(), {
    workerUrl: "https://queues.painefy.local",
    sharedSecret: TEST_SECRET,
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  assert.equal(offlinePub.published, false);

  // 12. Feature flags desligadas por padrão
  assert.equal(isWebhookQueueEnabled({}), false);
  assert.equal(isWorkerWebhookQueueEnabled({}), false);
  assert.equal(isTelegramQueueEnabled({}), false);
  assert.equal(isBackgroundQueueEnabled({}), false);

  const disabledRes = await enqueueWebhookDeliveryViaCloudflare({
    workspaceId: "ws-1",
    communityId: "c-1",
    deliveryId: "d-1",
    endpointId: "e-1",
    eventId: "ev-1",
  });
  assert.equal(disabledRes.published, false);
  assert.equal(disabledRes.reason, "feature_flag_disabled");
});

test("Fase 2 [3-10, 13-16]: Consumidor tolera duplicata, falha temp/perm, retry, DLQ, restart, Supabase fora e isolamento tenant", async () => {
  const prevKey = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  process.env.BOT_TOKENS_ENCRYPTION_KEY = TEST_ENC_KEY;
  const encryptedWhSecret = encryptSecret("whsec_live_12345");
  if (prevKey === undefined) delete process.env.BOT_TOKENS_ENCRYPTION_KEY;
  else process.env.BOT_TOKENS_ENCRYPTION_KEY = prevKey;

  const baseRecord = (
    id: string,
    overrides?: Partial<PersistedWebhookDeliveryContext>
  ): PersistedWebhookDeliveryContext => ({
    id,
    endpoint_id: "ep-1",
    event_id: "evt-1",
    status: "pending",
    attempts: 0,
    next_attempt_at: new Date().toISOString(),
    webhook_endpoints: {
      id: "ep-1",
      workspace_id: "ws-alpha",
      url: "https://hooks.cliente.com.br/events",
      encrypted_secret: encryptedWhSecret,
      event_types: ["message.created"],
      enabled: true,
    },
    events: {
      id: "evt-1",
      workspace_id: "ws-alpha",
      community_id: "comm-alpha",
      type: "message.created",
      payload: { content: "olá" },
      created_at: new Date().toISOString(),
    },
    ...overrides,
  });

  const store = createInMemoryEdgeStore({
    "del-ok": baseRecord("del-ok"),
    "del-temp": baseRecord("del-temp"),
    "del-perm": baseRecord("del-perm"),
    "del-ssrf": baseRecord("del-ssrf", {
      webhook_endpoints: {
        id: "ep-evil",
        workspace_id: "ws-alpha",
        url: "https://127.0.0.1/steal",
        encrypted_secret: encryptedWhSecret,
        event_types: ["*"],
        enabled: true,
      },
    }),
    "del-tenant": baseRecord("del-tenant"),
    "del-dlq": baseRecord("del-dlq"),
    "del-supabase-down": baseRecord("del-supabase-down"),
  });

  const env: CloudflareWorkerEnv = {
    ENVIRONMENT: "test",
    BOT_TOKENS_ENCRYPTION_KEY: TEST_ENC_KEY,
    WEBHOOK_MAX_CONCURRENCY: "4",
    WEBHOOK_DEST_RATE_PER_MIN: "100",
  };

  let externalCalls = 0;
  const deps = createWorkerDeps();
  deps.storeFactory = () => store;
  deps.fetchImpl = async (url) => {
    externalCalls += 1;
    const u = String(url);
    if (u.includes("temp-fail")) return new Response("Service Unavailable", { status: 503 });
    if (u.includes("perm-fail")) return new Response("Gone", { status: 410 });
    return new Response("OK", { status: 200 });
  };

  // Ajusta URLs específicas para cenários temp/perm
  store.rows["del-temp"].webhook_endpoints!.url = "https://temp-fail.cliente.com/hook";
  store.rows["del-perm"].webhook_endpoints!.url = "https://perm-fail.cliente.com/hook";

  // 1 & 3. Entrega normal + duplicata at-least-once -> apenas 1 chamada HTTP externa
  const mOk1 = createMockQueueMessage(makeWebhookEnvelope({ jobId: "del-ok", payloadRef: { deliveryId: "del-ok", endpointId: "ep-1", eventId: "evt-1" } }), "m1");
  const mOk2 = createMockQueueMessage(makeWebhookEnvelope({ jobId: "del-ok", payloadRef: { deliveryId: "del-ok", endpointId: "ep-1", eventId: "evt-1" } }), "m2");
  await handleWorkerQueue({ queue: "painefy-webhook-deliveries", messages: [mOk1] }, env, deps);
  await handleWorkerQueue({ queue: "painefy-webhook-deliveries", messages: [mOk2] }, env, deps);
  assert.equal(mOk1.isAcked(), true);
  assert.equal(mOk2.isAcked(), true);
  assert.equal(store.rows["del-ok"].status, "success");
  assert.equal(externalCalls, 1);

  // 8. Reinício do consumidor (nova instância deps sem cache) ainda respeita status='success' no Supabase
  const restartedDeps = createWorkerDeps();
  restartedDeps.storeFactory = () => store;
  restartedDeps.fetchImpl = deps.fetchImpl;
  const mRestartDup = createMockQueueMessage(makeWebhookEnvelope({ jobId: "del-ok", payloadRef: { deliveryId: "del-ok", endpointId: "ep-1", eventId: "evt-1" } }), "m3");
  await handleWorkerQueue({ queue: "painefy-webhook-deliveries", messages: [mRestartDup] }, env, restartedDeps);
  assert.equal(mRestartDup.isAcked(), true);
  assert.equal(externalCalls, 1);

  // 4 & 6. Falha temporária 503 -> retry com backoff 60s e status segue 'pending'
  const mTemp = createMockQueueMessage(makeWebhookEnvelope({ jobId: "del-temp", payloadRef: { deliveryId: "del-temp", endpointId: "ep-1", eventId: "evt-1" } }), "m4");
  await handleWorkerQueue({ queue: "painefy-webhook-deliveries", messages: [mTemp] }, env, deps);
  assert.equal(mTemp.isAcked(), false);
  assert.equal(mTemp.getRetryDelay(), 60);
  assert.equal(store.rows["del-temp"].status, "pending");
  assert.equal(store.rows["del-temp"].attempts, 1);

  // 5. Falha permanente 410 -> ack sem retry e status 'failed'
  const mPerm = createMockQueueMessage(makeWebhookEnvelope({ jobId: "del-perm", payloadRef: { deliveryId: "del-perm", endpointId: "ep-1", eventId: "evt-1" } }), "m5");
  await handleWorkerQueue({ queue: "painefy-webhook-deliveries", messages: [mPerm] }, env, deps);
  assert.equal(mPerm.isAcked(), true);
  assert.equal(store.rows["del-perm"].status, "failed");

  // 16. SSRF malicioso -> bloqueado permanentemente sem chamar fetch externo
  const callsBeforeSsrf = externalCalls;
  const mSsrf = createMockQueueMessage(makeWebhookEnvelope({ jobId: "del-ssrf", payloadRef: { deliveryId: "del-ssrf", endpointId: "ep-evil", eventId: "evt-1" } }), "m6");
  await handleWorkerQueue({ queue: "painefy-webhook-deliveries", messages: [mSsrf] }, env, deps);
  assert.equal(mSsrf.isAcked(), true);
  assert.equal(store.rows["del-ssrf"].status, "failed");
  assert.equal(externalCalls, callsBeforeSsrf);
  assert.equal(deps.metrics.ssrfBlocked, 1);

  // 15. Isolamento entre workspaces: envelope de ws-attacker tentando entregar job de ws-alpha -> bloqueado
  const mCrossTenant = createMockQueueMessage(
    makeWebhookEnvelope({
      workspaceId: "ws-attacker",
      jobId: "del-tenant",
      payloadRef: { deliveryId: "del-tenant", endpointId: "ep-1", eventId: "evt-1" },
    }),
    "m7"
  );
  await handleWorkerQueue({ queue: "painefy-webhook-deliveries", messages: [mCrossTenant] }, env, deps);
  assert.equal(mCrossTenant.isAcked(), true);
  assert.equal(store.rows["del-tenant"].status, "failed");
  assert.equal(externalCalls, callsBeforeSsrf);

  // 7. Dead Letter Queue marca entrega como failed e registra métrica dlqCount
  const mDlq = createMockQueueMessage(makeWebhookEnvelope({ jobId: "del-dlq", payloadRef: { deliveryId: "del-dlq", endpointId: "ep-1", eventId: "evt-1" } }), "m8");
  await handleWorkerQueue({ queue: "painefy-webhook-deliveries-dlq", messages: [mDlq] }, env, deps);
  assert.equal(mDlq.isAcked(), true);
  assert.equal(store.rows["del-dlq"].status, "failed");
  assert.equal(deps.metrics.dlqCount, 1);

  // 10. Supabase indisponível -> devolve mensagem para fila com retry sem marcar failed
  store.failReads = true;
  const mSbDown = createMockQueueMessage(makeWebhookEnvelope({ jobId: "del-supabase-down", payloadRef: { deliveryId: "del-supabase-down", endpointId: "ep-1", eventId: "evt-1" } }), "m9");
  await handleWorkerQueue({ queue: "painefy-webhook-deliveries", messages: [mSbDown] }, env, deps);
  assert.equal(mSbDown.isAcked(), false);
  assert.equal(mSbDown.getRetryDelay(), 60);
  store.failReads = false;
});

test("Fase 2 [18, 19, 20 & Gap Transacional]: Preserva Inbox, adaptador Telegram ordenado, classificação Gateway vs Cloudflare", async () => {
  // Classificação de runtime preserva Gateway Discord no Node.js
  assert.equal(classifyBackgroundTaskRuntime("discord.blueprint_apply"), "nodejs_gateway");
  assert.equal(classifyBackgroundTaskRuntime("discord.moderation"), "nodejs_gateway");
  assert.equal(classifyBackgroundTaskRuntime("discord.slash_sync"), "nodejs_gateway");
  assert.equal(classifyBackgroundTaskRuntime("webhook.delivery"), "cloudflare_queue");
  assert.equal(classifyBackgroundTaskRuntime("telegram.outbox"), "cloudflare_queue");
  assert.equal(classifyBackgroundTaskRuntime("automation.external_http"), "cloudflare_queue");

  // Adaptador Telegram preserva conversationKey e respeita flag=false
  const tgDisabled = await enqueueTelegramOutboxViaCloudflare({
    workspaceId: "ws-1",
    communityId: "comm-tg",
    outboxId: "obx-1",
    channelId: "chat-99",
  });
  assert.equal(tgDisabled.published, false);

  let capturedBody = "";
  const tgForced = await enqueueTelegramOutboxViaCloudflare(
    {
      workspaceId: "ws-1",
      communityId: "comm-tg",
      outboxId: "obx-1",
      channelId: "chat-99",
    },
    {
      forceEnabled: true,
      workerUrl: "https://queues.painefy.local",
      sharedSecret: TEST_SECRET,
      fetchImpl: async (_url, init) => {
        capturedBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      },
    }
  );
  assert.equal(tgForced.published, true);
  assert.match(capturedBody, /"conversationKey":"comm-tg:chat-99"/);

  // Adaptador background job respeita flag=false
  const bgDisabled = await enqueueBackgroundJobViaCloudflare({
    workspaceId: "ws-1",
    communityId: null,
    eventId: "ev-1",
    jobId: "job-1",
    jobType: "ai.byok_job",
    payloadRef: { jobKind: "summary", referenceId: "ref-1" },
  });
  assert.equal(bgDisabled.published, false);

  // Publicação via lib client com sucesso
  const pubOk = await publishJobToCloudflareQueue(makeWebhookEnvelope(), {
    workerUrl: "https://queues.painefy.local",
    sharedSecret: TEST_SECRET,
    fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 202 }),
  });
  assert.equal(pubOk.published, true);
});

test("Fase 2 [Seção 11 Benchmark de Escala]: Simula 0/1/10/100 comunidades e 1k/10k/100k eventos/dia com custo estimado", async () => {
  const startedMs = performance.now();

  // Simula custo de operação por volume de eventos de webhook (3 ops Cloudflare Queue/msg: write + read + delete)
  const calcCloudflareMonthlyUsd = (eventsPerDay: number) => {
    const monthlyOps = eventsPerDay * 30 * 3;
    if (eventsPerDay * 3 <= 10_000) {
      return { plan: "Workers Free ($0)", monthlyOps, estimatedUsd: 0 };
    }
    const billableMillions = Math.max(0, (monthlyOps - 1_000_000) / 1_000_000);
    const estimatedUsd = Number((5 + billableMillions * 0.4).toFixed(2));
    return { plan: "Workers Paid ($5 + $0.40/M ops)", monthlyOps, estimatedUsd };
  };

  // Executa processamento real em lote de 100 entregas simuladas no consumidor Cloudflare para medir latência/CPU/memória
  const prevKey = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  process.env.BOT_TOKENS_ENCRYPTION_KEY = TEST_ENC_KEY;
  const encSecret = encryptSecret("whsec_bench_key");
  if (prevKey === undefined) delete process.env.BOT_TOKENS_ENCRYPTION_KEY;
  else process.env.BOT_TOKENS_ENCRYPTION_KEY = prevKey;

  const initialRows: Record<string, PersistedWebhookDeliveryContext> = {};
  const batchMsgs: Array<ReturnType<typeof createMockQueueMessage<QueueJobEnvelope>>> = [];
  for (let i = 0; i < 100; i += 1) {
    const id = `bench-del-${i}`;
    initialRows[id] = {
      id,
      endpoint_id: `ep-${i % 10}`,
      event_id: `evt-${i}`,
      status: "pending",
      attempts: 0,
      next_attempt_at: new Date().toISOString(),
      webhook_endpoints: {
        id: `ep-${i % 10}`,
        workspace_id: `ws-${i % 10}`,
        url: `https://dest-${i % 10}.example.com/hook`,
        encrypted_secret: encSecret,
        event_types: ["*"],
        enabled: true,
      },
      events: {
        id: `evt-${i}`,
        workspace_id: `ws-${i % 10}`,
        community_id: `comm-${i % 100}`,
        type: "message.created",
        payload: { idx: i },
        created_at: new Date().toISOString(),
      },
    };
    batchMsgs.push(
      createMockQueueMessage(
        makeWebhookEnvelope({
          workspaceId: `ws-${i % 10}`,
          communityId: `comm-${i % 100}`,
          eventId: `evt-${i}`,
          jobId: id,
          payloadRef: { deliveryId: id, endpointId: `ep-${i % 10}`, eventId: `evt-${i}` },
        }),
        `qmsg-${i}`
      )
    );
  }

  const benchStore = createInMemoryEdgeStore(initialRows);
  const benchDeps = createWorkerDeps();
  benchDeps.storeFactory = () => benchStore;
  benchDeps.fetchImpl = async () => new Response("ok", { status: 200 });

  const benchStart = performance.now();
  await handleWorkerQueue(
    { queue: "painefy-webhook-deliveries", messages: batchMsgs },
    {
      ENVIRONMENT: "bench",
      BOT_TOKENS_ENCRYPTION_KEY: TEST_ENC_KEY,
      WEBHOOK_MAX_CONCURRENCY: "8",
      WEBHOOK_DEST_RATE_PER_MIN: "500",
    },
    benchDeps
  );
  const batch100Ms = Number((performance.now() - benchStart).toFixed(2));
  assert.equal(benchDeps.metrics.succeeded, 100);
  assert.equal(benchStore.ops.reads, 100);
  assert.equal(benchStore.ops.writes, 100);

  // Modelo de repouso multi-comunidade (Fase 1 vs Fase 2 com webhooks na fila)
  // Em repouso (0 eventos): Fase 2 mantém o mesmo orçamento econômico da Fase 1 (192 vazio / 816 com 1 Discord ocioso;
  // para 10 ou 100 comunidades usando o bot oficial compartilhado, o número de sessões Gateway permanece 1!).
  const scaleReport = {
    rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    batch100WebhooksMs: batch100Ms,
    avgWebhookMs: Number((batch100Ms / 100).toFixed(2)),
    idleSupabaseReqPerDay: {
      zeroCommunities: 192,
      oneIdleDiscord: 816,
      tenIdleOfficialDiscord: 816,
      hundredIdleOfficialDiscord: 816,
    },
    eventVolumeEstimates: {
      "1k_events_day": calcCloudflareMonthlyUsd(1_000),
      "10k_events_day": calcCloudflareMonthlyUsd(10_000),
      "100k_events_day": calcCloudflareMonthlyUsd(100_000),
    },
    totalTestMs: Number((performance.now() - startedMs).toFixed(2)),
  };

  console.log("[Fase 2 Benchmark & Custo]", JSON.stringify(scaleReport));
  assert.equal(scaleReport.eventVolumeEstimates["1k_events_day"].estimatedUsd, 0);
  assert.ok(scaleReport.eventVolumeEstimates["10k_events_day"].estimatedUsd <= 5.5);
});
