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
} from "../worker/src/bot-primitives.ts";

test("Hardening Auditado: proteção contra IDOR, bypass de planos, Telegram webhook overwrite e convites expirados", () => {
  const workspacesServer = fs.readFileSync(
    path.join(process.cwd(), "lib/workspaces/server.ts"),
    "utf8"
  );
  assert.match(workspacesServer, /email_confirmed_at/);
  assert.match(workspacesServer, /expires_at/);

  const auditApi = fs.readFileSync(
    path.join(process.cwd(), "app/api/audit-logs/route.ts"),
    "utf8"
  );
  assert.match(auditApi, /features\.auditLogs/);

  const billingSaas = fs.readFileSync(
    path.join(process.cwd(), "lib/billing/saas.ts"),
    "utf8"
  );
  assert.match(billingSaas, /pendingInvitesCount/);

  const mediaUploadApi = fs.readFileSync(
    path.join(process.cwd(), "app/api/media/upload/route.ts"),
    "utf8"
  );
  assert.match(mediaUploadApi, /maxStorageMb/);

  const ticketsApi = fs.readFileSync(
    path.join(process.cwd(), "app/api/tickets/route.ts"),
    "utf8"
  );
  assert.match(ticketsApi, /eq\("workspace_id",\s*ctx\.workspace\.id\)/);

  const automationsApi = fs.readFileSync(
    path.join(process.cwd(), "app/api/automations/route.ts"),
    "utf8"
  );
  assert.match(automationsApi, /eq\("workspace_id",\s*ctx\.workspace\.id\)/);

  const tgConnectApi = fs.readFileSync(
    path.join(process.cwd(), "app/api/communities/telegram/route.ts"),
    "utf8"
  );
  assert.match(tgConnectApi, /getWebhookInfo/);
  assert.match(tgConnectApi, /telegram_webhook_conflict/);

  const tgWebhookApi = fs.readFileSync(
    path.join(process.cwd(), "app/api/telegram/[communityId]/route.ts"),
    "utf8"
  );
  assert.match(tgWebhookApi, /isDuplicateTelegramUpdate/);

  const inboxUtils = fs.readFileSync(
    path.join(process.cwd(), "components/inbox/utils.ts"),
    "utf8"
  );
  assert.match(inboxUtils, /parsedUrl\.protocol === "http:" \|\| parsedUrl\.protocol === "https:"/);
});

test("Carga Isolada (dados fictícios): 10, 50 e 100 workspaces com múltiplos bots, deduplicação e automações concorrentes", async () => {
  const prevEncKey = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  process.env.BOT_TOKENS_ENCRYPTION_KEY =
    "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";

  try {
    for (const workspaceCount of [10, 50, 100]) {
      const communities = new Map<string, Record<string, unknown>>();
      const secrets = new Map<string, { community_id: string; encrypted_bot_token: string }>();

      for (let i = 0; i < workspaceCount; i++) {
        const commId = `comm-${i}`;
        const wsId = `ws-${i}`;
        const rawToken = `fake-bot-token-${i}-xxxxxxxxxxxxxxxxxxxx`;
        communities.set(commId, {
          id: commId,
          workspace_id: wsId,
          platform: "discord",
          external_id: `guild-${i}`,
          name: `Guild Demo ${i}`,
          discord_bot_mode: "custom",
          bot_application_id: `app-${i}`,
          bot_username: `BotDemo${i}`,
        });
        secrets.set(commId, {
          community_id: commId,
          encrypted_bot_token: encryptSecret(rawToken),
        });
      }

      const mockAdmin = {
        from(table: string) {
          let targetId = "";
          const chain = {
            select() {
              return chain;
            },
            eq(col: string, val: unknown) {
              if (col === "id" || col === "community_id") {
                targetId = String(val);
              }
              return chain;
            },
            async maybeSingle() {
              if (table === "communities") {
                return { data: communities.get(targetId) ?? null, error: null };
              }
              if (table === "community_secrets") {
                return { data: secrets.get(targetId) ?? null, error: null };
              }
              return { data: null, error: null };
            },
          };
          return chain;
        },
      } as unknown as SupabaseClient;

      const t0 = performance.now();
      const resolutions = await Promise.all(
        Array.from({ length: workspaceCount }, (_, i) =>
          resolveDiscordBotForCommunity(mockAdmin, `comm-${i}`, `ws-${i}`)
        )
      );
      const resolveMs = performance.now() - t0;

      for (let i = 0; i < workspaceCount; i++) {
        const res = resolutions[i];
        assert.equal(res.ok, true);
        if (res.ok) {
          assert.equal(res.token, `fake-bot-token-${i}-xxxxxxxxxxxxxxxxxxxx`);
        }
      }

      // Automações concorrentes + deduplicação de eventos em rajada (20 eventos por bot)
      const dedup = new EventDeduplicator(60_000, 10_000);
      const tAuto0 = performance.now();
      const autoRuns = await Promise.all(
        Array.from({ length: workspaceCount }, (_, i) => {
          const botKey = hashBotTokenKey(`fake-bot-token-${i}-xxxxxxxxxxxxxxxxxxxx`);
          for (let e = 0; e < 20; e++) {
            const first = dedup.seenOrMark(`${botKey}:msg:${e}`, 10_000);
            const second = dedup.seenOrMark(`${botKey}:msg:${e}`, 10_500);
            assert.equal(first, false);
            assert.equal(second, true);
          }
          return simulateConfigTest({
            targetType: "automation",
            sampleMessage: `Promoção ${i} https://painefy.com`,
            automation: {
              name: `Regra ${i}`,
              triggerEvent: "message.created",
              conditions: { block_links: true },
              actions: [{ type: "delete_message" }],
            },
          });
        })
      );
      const autoMs = performance.now() - tAuto0;

      assert.equal(autoRuns.every((r) => r.ok && !r.sideEffectsExecuted), true);

      // Reconexão em massa com jitter evita thundering herd (distribuição variada)
      const backoffSamples = Array.from({ length: workspaceCount }, (_, i) =>
        computeBackoffDelayMs(i % 5, () => ((i * 37) % 100) / 100)
      );
      const uniqueDelays = new Set(backoffSamples);
      assert.ok(uniqueDelays.size > Math.min(10, workspaceCount / 2));

      console.log(
        `[Load Test ${workspaceCount} workspaces] decrypt+resolve=${resolveMs.toFixed(1)}ms | automations+dedup=${autoMs.toFixed(1)}ms | uniqueBackoffs=${uniqueDelays.size}`
      );
    }
  } finally {
    if (prevEncKey === undefined) delete process.env.BOT_TOKENS_ENCRYPTION_KEY;
    else process.env.BOT_TOKENS_ENCRYPTION_KEY = prevEncKey;
  }
});
