import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  computeAdaptivePollDelayMs,
  GatewayEventCounterBuffer,
  seedCommunityRoutingSignatures,
  shouldTriggerReconcileFromCommunityEvent,
  WORKER_POLL_INTERVALS,
} from "../worker/src/consumption.ts";
import {
  scrubLogObject,
  scrubLogString,
  shouldEmitRealtimeStatusLog,
  WorkerLogDeduplicator,
} from "../worker/src/logger.ts";
import { hasSupabaseAuthCookie } from "../lib/supabase/auth-cookie.ts";

test("Worker intervals mantêm limites econômicos e adaptativos sem polling agressivo", () => {
  assert.ok(WORKER_POLL_INTERVALS.reconcileMs >= 180_000);
  assert.ok(WORKER_POLL_INTERVALS.lockTtlSeconds >= 360);
  assert.ok(WORKER_POLL_INTERVALS.discordOutboxMs >= 60_000);
  assert.ok(WORKER_POLL_INTERVALS.slashCommandsMs >= 15 * 60_000);
  assert.ok(WORKER_POLL_INTERVALS.telegramOutboxIdleMs >= 60_000);
  assert.ok(WORKER_POLL_INTERVALS.webhooksIdleMs >= 120_000);
  assert.ok(WORKER_POLL_INTERVALS.serverBuilderIdleMs >= 120_000);
  assert.ok(WORKER_POLL_INTERVALS.telegramCaptchasMs >= 120_000);
  assert.ok(WORKER_POLL_INTERVALS.heartbeatMs >= 120_000);
  assert.ok(WORKER_POLL_INTERVALS.healthAuditMs >= 15 * 60_000);
  assert.ok(WORKER_POLL_INTERVALS.flowPurgeMs >= 60 * 60_000);
  assert.ok(WORKER_POLL_INTERVALS.gatewayCounterFlushMs >= 30_000);

  assert.equal(
    computeAdaptivePollDelayMs(
      true,
      WORKER_POLL_INTERVALS.telegramOutboxActiveMs,
      WORKER_POLL_INTERVALS.telegramOutboxIdleMs
    ),
    WORKER_POLL_INTERVALS.telegramOutboxActiveMs
  );
  assert.equal(
    computeAdaptivePollDelayMs(
      false,
      WORKER_POLL_INTERVALS.telegramOutboxActiveMs,
      WORKER_POLL_INTERVALS.telegramOutboxIdleMs
    ),
    WORKER_POLL_INTERVALS.telegramOutboxIdleMs
  );
});

test("Realtime CDC filter impede auto-loop de reconcile em updates de telemetria e reage a mudanças reais", () => {
  const signatures = new Map<string, string>();
  seedCommunityRoutingSignatures(signatures, [
    {
      id: "comm-1",
      platform: "discord",
      workspace_id: "ws-1",
      external_id: "guild-1",
      discord_bot_mode: "official",
      bot_application_id: "app-1",
      bot_token_encrypted: "",
    },
  ]);

  // Atualização apenas de telemetria (health audit / ingest / members_synced_at) NÃO deve disparar reconcile
  const telemetryOnly = shouldTriggerReconcileFromCommunityEvent({
    eventType: "UPDATE",
    previousSignatures: signatures,
    oldRow: { id: "comm-1" },
    newRow: {
      id: "comm-1",
      platform: "discord",
      workspace_id: "ws-1",
      external_id: "guild-1",
      discord_bot_mode: "official",
      bot_application_id: "app-1",
      bot_token_encrypted: "",
      bot_status: "online",
      last_health_check_at: "2026-12-09T08:00:00Z",
      last_event_at: "2026-12-09T08:00:01Z",
      members_total: 42,
    },
  });
  assert.equal(telemetryOnly, false);

  // Pedido explícito de reconexão (`bot_status === "connecting"`) DEVE disparar reconcile
  const explicitReconnect = shouldTriggerReconcileFromCommunityEvent({
    eventType: "UPDATE",
    previousSignatures: signatures,
    oldRow: { id: "comm-1" },
    newRow: {
      id: "comm-1",
      platform: "discord",
      workspace_id: "ws-1",
      external_id: "guild-1",
      discord_bot_mode: "official",
      bot_application_id: "app-1",
      bot_token_encrypted: "",
      bot_status: "connecting",
    },
  });
  assert.equal(explicitReconnect, true);

  // Troca para modo custom bot DEVE disparar reconcile
  const modeChanged = shouldTriggerReconcileFromCommunityEvent({
    eventType: "UPDATE",
    previousSignatures: signatures,
    oldRow: { id: "comm-1" },
    newRow: {
      id: "comm-1",
      platform: "discord",
      workspace_id: "ws-1",
      external_id: "guild-1",
      discord_bot_mode: "custom",
      bot_application_id: "app-2",
      bot_token_encrypted: "enc-token",
      bot_status: "online",
    },
  });
  assert.equal(modeChanged, true);

  // INSERT e DELETE sempre reconciliam
  assert.equal(
    shouldTriggerReconcileFromCommunityEvent({
      eventType: "INSERT",
      previousSignatures: signatures,
      newRow: {
        id: "comm-2",
        platform: "discord",
        workspace_id: "ws-1",
        external_id: "guild-2",
        discord_bot_mode: "official",
      },
    }),
    true
  );
  assert.equal(
    shouldTriggerReconcileFromCommunityEvent({
      eventType: "DELETE",
      previousSignatures: signatures,
      oldRow: { id: "comm-2" },
    }),
    true
  );
});

test("GatewayEventCounterBuffer agrupa múltiplos eventos por comunidade e zera ao drenar", () => {
  const buf = new GatewayEventCounterBuffer();
  buf.increment("c-1");
  buf.increment("c-1");
  buf.increment("c-2", 3);
  assert.equal(buf.size, 2);

  const drained = buf.drain().sort((a, b) => a.communityId.localeCompare(b.communityId));
  assert.deepEqual(drained, [
    { communityId: "c-1", delta: 2 },
    { communityId: "c-2", delta: 3 },
  ]);
  assert.equal(buf.size, 0);
  assert.deepEqual(buf.drain(), []);
});

test("Logger do worker redige tokens/conteúdo, suprime ruído Realtime e deduplica erros repetidos", () => {
  const cleanStr = scrubLogString(
    "Bearer abc123 token 1234567:ABCDEFGHIJKLMNOPQRSTUV sk-proj-secret12345678 $aact_prod_abc123 user@example.com"
  );
  assert.doesNotMatch(cleanStr, /abc123|ABCDEFGHIJ|secret123|user@example\.com/);

  const cleanObj = scrubLogObject({
    content: "mensagem privada do membro",
    encrypted_bot_token: "v1:cipher",
    communityId: "comm-1",
  }) as Record<string, unknown>;
  assert.equal(cleanObj.content, "[SCRUBBED]");
  assert.equal(cleanObj.encrypted_bot_token, "[SCRUBBED]");
  assert.equal(cleanObj.communityId, "comm-1");

  assert.equal(shouldEmitRealtimeStatusLog("SUBSCRIBED", false), false);
  assert.equal(shouldEmitRealtimeStatusLog("CHANNEL_ERROR", false), true);
  assert.equal(shouldEmitRealtimeStatusLog("TIMED_OUT", false), true);

  const dedup = new WorkerLogDeduplicator(60_000);
  assert.deepEqual(dedup.consume("err:net", 1_000), { emit: true, suppressed: 0 });
  assert.deepEqual(dedup.consume("err:net", 5_000), { emit: false, suppressed: 1 });
  assert.deepEqual(dedup.consume("err:net", 20_000), { emit: false, suppressed: 2 });
  assert.deepEqual(dedup.consume("err:net", 62_000), { emit: true, suppressed: 2 });
});

test("Middleware evita getUser quando não há cookie Supabase e InboxClient usa fallback econômico em Realtime", () => {
  assert.equal(hasSupabaseAuthCookie([]), false);
  assert.equal(
    hasSupabaseAuthCookie([{ name: "theme", value: "dark" }]),
    false
  );
  assert.equal(
    hasSupabaseAuthCookie([{ name: "sb-proj-auth-token", value: "jwt" }]),
    true
  );

  const middlewareSrc = fs.readFileSync(
    path.join(process.cwd(), "lib/supabase/middleware.ts"),
    "utf8"
  );
  assert.match(middlewareSrc, /hasSupabaseAuthCookie/);

  const inboxSrc = fs.readFileSync(
    path.join(process.cwd(), "components/inbox/InboxClient.tsx"),
    "utf8"
  );
  assert.match(inboxSrc, /realtimeSubscribed\s*\?\s*120_000\s*:\s*3_500/);

  const commandsSrc = fs.readFileSync(
    path.join(process.cwd(), "worker/src/commands.ts"),
    "utf8"
  );
  assert.match(commandsSrc, /if\s*\(\s*options\?\.forceRefresh\s*\)\s*\{[\s\S]*invalidateCommandsCache/);
});
