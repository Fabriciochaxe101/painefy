import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { encryptSecret } from "../lib/security/crypto.ts";
import { resolveDiscordBotForCommunity } from "../lib/discord/bot-token.ts";
import { simulateConfigTest } from "../lib/config-tests/simulator.ts";
import {
  computeBackoffDelayMs,
  EventDeduplicator,
  hashBotTokenKey,
  isAuthFailureError,
  sanitizeWorkerErrorSummary,
} from "../worker/src/bot-primitives.ts";
import { runTutorialCoverageAudit } from "../scripts/audit-tutorial-coverage.mjs";
import {
  clearLocalTelegramDedupCache,
  isDuplicateTelegramUpdateDistributed,
} from "../lib/adapters/telegram-dedup.ts";

function createFakeSupabaseAdmin(seed: {
  communities: Array<Record<string, unknown>>;
  communitySecrets: Array<{ community_id: string; encrypted_bot_token: string }>;
}): SupabaseClient {
  const filterRows = (
    rows: Array<Record<string, unknown>>,
    filters: Array<{ col: string; val: unknown }>
  ) =>
    rows.filter((r) => filters.every((f) => r[f.col] === f.val));

  const buildQuery = (table: string) => {
    const filters: Array<{ col: string; val: unknown }> = [];
    const chain = {
      select() {
        return chain;
      },
      eq(col: string, val: unknown) {
        filters.push({ col, val });
        return chain;
      },
      async maybeSingle() {
        const list =
          table === "communities"
            ? seed.communities
            : table === "community_secrets"
              ? (seed.communitySecrets as Array<Record<string, unknown>>)
              : [];
        const match = filterRows(list, filters)[0] ?? null;
        return { data: match, error: null };
      },
    };
    return chain;
  };

  return {
    from(table: string) {
      return buildQuery(table);
    },
  } as unknown as SupabaseClient;
}

test("Multi-Bot: resolve bot oficial e bot próprio isolados por workspace sem fallback silencioso", async () => {
  const prevEncKey = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  const prevOfficial = process.env.DISCORD_BOT_TOKEN;

  try {
    process.env.BOT_TOKENS_ENCRYPTION_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.DISCORD_BOT_TOKEN = "official-bot-token-demo-value";

    const admin = createFakeSupabaseAdmin({
      communities: [
        {
          id: "comm-official",
          workspace_id: "ws-a",
          platform: "discord",
          external_id: "guild-1",
          name: "Servidor Oficial A",
          discord_bot_mode: "official",
          bot_application_id: null,
          bot_username: "PainefyOfficial",
        },
        {
          id: "comm-custom-a",
          workspace_id: "ws-a",
          platform: "discord",
          external_id: "guild-2",
          name: "Servidor Custom A",
          discord_bot_mode: "custom",
          bot_application_id: "app-a",
          bot_username: "BotCustomA",
        },
        {
          id: "comm-custom-b",
          workspace_id: "ws-b",
          platform: "discord",
          external_id: "guild-3",
          name: "Servidor Custom B",
          discord_bot_mode: "custom",
          bot_application_id: "app-b",
          bot_username: "BotCustomB",
        },
        {
          id: "comm-custom-missing",
          workspace_id: "ws-a",
          platform: "discord",
          external_id: "guild-4",
          name: "Custom Sem Segredo",
          discord_bot_mode: "custom",
          bot_application_id: "app-4",
          bot_username: "BotMissing",
        },
        {
          id: "comm-custom-corrupt",
          workspace_id: "ws-a",
          platform: "discord",
          external_id: "guild-5",
          name: "Custom Token Corrompido",
          discord_bot_mode: "custom",
          bot_application_id: "app-5",
          bot_username: "BotCorrupt",
        },
      ],
      communitySecrets: [
        {
          community_id: "comm-custom-a",
          encrypted_bot_token: encryptSecret("custom-token-ws-a"),
        },
        {
          community_id: "comm-custom-b",
          encrypted_bot_token: encryptSecret("custom-token-ws-b"),
        },
        {
          community_id: "comm-custom-corrupt",
          encrypted_bot_token: "v1:invalido.token.corrompido",
        },
      ],
    });

    const offRes = await resolveDiscordBotForCommunity(admin, "comm-official", "ws-a");
    assert.equal(offRes.ok, true);
    if (offRes.ok) {
      assert.equal(offRes.mode, "official");
      assert.equal(offRes.token, "official-bot-token-demo-value");
    }

    const customARes = await resolveDiscordBotForCommunity(admin, "comm-custom-a", "ws-a");
    assert.equal(customARes.ok, true);
    if (customARes.ok) {
      assert.equal(customARes.mode, "custom");
      assert.equal(customARes.token, "custom-token-ws-a");
    }

    const customBRes = await resolveDiscordBotForCommunity(admin, "comm-custom-b", "ws-b");
    assert.equal(customBRes.ok, true);
    if (customBRes.ok) {
      assert.equal(customBRes.mode, "custom");
      assert.equal(customBRes.token, "custom-token-ws-b");
    }

    // Isolamento multi-tenant: ws-a não pode resolver comunidade de ws-b
    const crossTenant = await resolveDiscordBotForCommunity(admin, "comm-custom-b", "ws-a");
    assert.equal(crossTenant.ok, false);
    if (!crossTenant.ok) {
      assert.equal(crossTenant.code, "workspace_mismatch");
    }

    // Nunca fazer fallback silencioso para bot oficial quando bot próprio está sem token ou corrompido
    const missingCustom = await resolveDiscordBotForCommunity(
      admin,
      "comm-custom-missing",
      "ws-a"
    );
    assert.equal(missingCustom.ok, false);
    if (!missingCustom.ok) {
      assert.equal(missingCustom.mode, "custom");
      assert.equal(missingCustom.code, "custom_bot_token_missing");
    }

    const corruptCustom = await resolveDiscordBotForCommunity(
      admin,
      "comm-custom-corrupt",
      "ws-a"
    );
    assert.equal(corruptCustom.ok, false);
    if (!corruptCustom.ok) {
      assert.equal(corruptCustom.mode, "custom");
      assert.equal(corruptCustom.code, "custom_bot_decrypt_failed");
    }
  } finally {
    if (prevEncKey === undefined) delete process.env.BOT_TOKENS_ENCRYPTION_KEY;
    else process.env.BOT_TOKENS_ENCRYPTION_KEY = prevEncKey;

    if (prevOfficial === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = prevOfficial;
  }
});

test("Multi-Bot Rotas e Worker não usam DISCORD_BOT_TOKEN fixo em envios ou comandos", () => {
  const multiBotFiles = [
    "app/api/outbox/route.ts",
    "app/api/automations/discord-automod/route.ts",
    "app/api/automations/discord-button/route.ts",
    "app/api/flows/[id]/post-trigger/route.ts",
    "app/api/v1/members/[id]/moderate/route.ts",
    "app/api/v1/server-builder/communities/[id]/structure/route.ts",
    "app/api/server-builder/generate/route.ts",
    "lib/flows/engine.ts",
    "lib/hooks/inbound.ts",
    "lib/mcp/server.ts",
    "lib/server-builder/runner.ts",
    "worker/src/commands.ts",
  ];

  for (const rel of multiBotFiles) {
    const content = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.equal(
      content.includes("process.env.DISCORD_BOT_TOKEN"),
      false,
      `${rel} ainda referencia process.env.DISCORD_BOT_TOKEN diretamente.`
    );
  }
});

test("Worker Multi-Bot primitives: fingerprint, backoff, deduplicação e sanitização de tokens", () => {
  const key1 = hashBotTokenKey("token-bot-1");
  const key1Same = hashBotTokenKey("  token-bot-1  ");
  const key2 = hashBotTokenKey("token-bot-2");
  assert.equal(key1, key1Same);
  assert.notEqual(key1, key2);
  assert.ok(!key1.includes("token-bot-1"));

  assert.equal(computeBackoffDelayMs(0, () => 0), 2000);
  assert.equal(computeBackoffDelayMs(2, () => 0), 8000);
  assert.equal(computeBackoffDelayMs(10, () => 1), 61500);

  const dedup = new EventDeduplicator(5000, 100);
  assert.equal(dedup.seenOrMark("custom_1:msg:100", 1000), false);
  assert.equal(dedup.seenOrMark("custom_1:msg:100", 2000), true);
  assert.equal(dedup.seenOrMark("custom_1:msg:100", 7000), false);

  assert.equal(isAuthFailureError(new Error("An invalid token was provided (4004)")), true);
  assert.equal(isAuthFailureError(new Error("DisallowedIntents")), true);
  assert.equal(isAuthFailureError(new Error("ETIMEDOUT")), false);

  const syntheticDiscordToken = [
    "MTIzNDU2Nzg5MDEyMzQ1Njc4OTA",
    "abcdef",
    "abcdefghijklmnopqrstuvwxyz123456",
  ].join(".");
  const scrubbed = sanitizeWorkerErrorSummary(
    new Error(`Falha ao enviar Bot ${syntheticDiscordToken}`)
  );
  assert.ok(!scrubbed.includes("MTIz"));
});

test("Simulador seguro (Dry-Run) valida automações, comandos, webhooks SSRF e fluxos sem efeitos reais", async () => {
  const autoPass = await simulateConfigTest({
    targetType: "automation",
    sampleMessage: "Veja https://painefy.com e digite cupom",
    automation: {
      name: "Anti-link e cupom",
      triggerEvent: "message.created",
      conditions: { keywords: ["cupom"], block_links: true },
      actions: [{ type: "send_message", channel_id: "ch-1", text: "Recebido!" }],
    },
  });
  assert.equal(autoPass.ok, true);
  assert.equal(autoPass.sideEffectsExecuted, false);
  assert.equal(autoPass.conditionsChecked.every((c) => c.passed), true);

  const cmdBadSlash = await simulateConfigTest({
    targetType: "command",
    command: {
      trigger: "/Comando Invalido",
      responseText: "Resposta",
      platformScope: "discord",
    },
  });
  assert.equal(cmdBadSlash.ok, false);
  assert.equal(cmdBadSlash.issues[0].code, "slash_format");

  const ssrfWebhook = await simulateConfigTest({
    targetType: "webhook",
    webhook: {
      url: "http://127.0.0.1:8080/internal",
      eventTypes: ["message.created"],
    },
  });
  assert.equal(ssrfWebhook.ok, false);
  assert.equal(ssrfWebhook.sideEffectsExecuted, false);
  assert.equal(ssrfWebhook.issues[0].tutorialId, "integrations-webhooks");

  const configTestApi = fs.readFileSync(
    path.join(process.cwd(), "app/api/config-test/route.ts"),
    "utf8"
  );
  assert.match(configTestApi, /if\s*\(\s*!req\.confirmReal\s*\)/);
});

test("Monitoramento & Migration 0033 com RLS + Cobertura completa de tutoriais (22+)", () => {
  const migration0033 = fs.readFileSync(
    path.join(
      process.cwd(),
      "supabase/migrations/0033_multi_bot_monitoring_and_tests.sql"
    ),
    "utf8"
  );
  assert.match(
    migration0033,
    /ALTER\s+TABLE\s+public\.bot_health_metrics\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i
  );
  assert.match(
    migration0033,
    /ALTER\s+TABLE\s+public\.bot_monitoring_events\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i
  );

  const coverage = runTutorialCoverageAudit(process.cwd());
  assert.equal(coverage.ok, true);
  assert.ok(coverage.totalTutorials >= 21);
});

test("Telegram deduplicação distribuída (Migration 0034 + fallback seguro) bloqueia retries entre instâncias", async () => {
  clearLocalTelegramDedupCache();

  const seenRemote = new Set<string>();
  const fakeAdmin = {
    from(table: string) {
      assert.equal(table, "telegram_processed_updates");
      return {
        async insert(row: { community_id: string; update_id: number }) {
          const k = `${row.community_id}:${row.update_id}`;
          if (seenRemote.has(k)) {
            return { error: { code: "23505", message: "duplicate key value" } };
          }
          seenRemote.add(k);
          return { error: null };
        },
        delete() {
          return { lt: async () => ({ error: null }) };
        },
      };
    },
  };

  // Instância A recebe update_id 9001
  const first = await isDuplicateTelegramUpdateDistributed(fakeAdmin, "comm-tg-1", 9001);
  assert.deepEqual(first, { duplicate: false, mode: "distributed" });

  // Mesmo sem cache em memória (Instância B), colisão 23505 no banco bloqueia retry paralelo
  clearLocalTelegramDedupCache();
  const second = await isDuplicateTelegramUpdateDistributed(fakeAdmin, "comm-tg-1", 9001);
  assert.deepEqual(second, { duplicate: true, mode: "distributed" });

  // Cache local evita ida repetida ao banco na mesma instância
  const third = await isDuplicateTelegramUpdateDistributed(fakeAdmin, "comm-tg-1", 9001);
  assert.deepEqual(third, { duplicate: true, mode: "memory" });

  // Fallback seguro caso Migration 0034 ainda não tenha sido aplicada (PGRST205)
  clearLocalTelegramDedupCache();
  const unmigratedAdmin = {
    from() {
      return {
        async insert() {
          return { error: { code: "PGRST205", message: "Could not find the table" } };
        },
      };
    },
  };
  const fallbackFirst = await isDuplicateTelegramUpdateDistributed(
    unmigratedAdmin,
    "comm-tg-2",
    42
  );
  assert.deepEqual(fallbackFirst, { duplicate: false, mode: "fallback" });
  const fallbackSecond = await isDuplicateTelegramUpdateDistributed(
    unmigratedAdmin,
    "comm-tg-2",
    42
  );
  assert.deepEqual(fallbackSecond, { duplicate: true, mode: "memory" });

  const migration0034 = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/0034_telegram_distributed_dedup.sql"),
    "utf8"
  );
  assert.match(
    migration0034,
    /ALTER\s+TABLE\s+public\.telegram_processed_updates\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i
  );
});
