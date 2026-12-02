import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_PROVIDER_CATALOG,
  checkMonthlyBudgetThreshold,
  classifyProviderFailure,
  maskApiKeyLast4,
  normalizeStoredKeyMask,
  scrubProviderSecrets,
} from "../lib/ai/logic.ts";
import { PLANS } from "../lib/plans.ts";
import { scrubSensitiveData, scrubSensitiveString } from "../lib/observability/sentry.ts";
import { decryptSecret, encryptSecret, hmacLgpdVerificationCode, timingSafeEqualStr } from "../lib/security/crypto.ts";
import { rotateTelegramWebhookSecret } from "../lib/adapters/telegram-webhook.ts";
import {
  ALLOWED_ENCRYPTION_CALLERS,
  ENCRYPTED_COLUMNS,
} from "../lib/security/encrypted-columns.ts";
import { checkLegalPlaceholders } from "../scripts/check-legal-placeholders.mjs";
import {
  ROTATION_PAGE_SIZE,
  decryptWithAnyKey,
  deriveEncryptionKey,
  runKeyRotation,
} from "../scripts/rotate-encryption-key.mjs";

function collectSourceFiles(dirs: string[], exts = [".ts", ".tsx", ".mjs", ".js"]) {
  const results: string[] = [];
  for (const dir of dirs) {
    const abs = path.join(process.cwd(), dir);
    if (!fs.existsSync(abs)) continue;
    const walk = (current: string) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (
          entry.name === "node_modules" ||
          entry.name === ".next" ||
          entry.name === "dist" ||
          entry.name === ".git"
        ) {
          continue;
        }
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (exts.some((e) => entry.name.endsWith(e))) {
          results.push(full);
        }
      }
    };
    walk(abs);
  }
  return results;
}

function toPosixRel(absPath: string): string {
  return path.relative(process.cwd(), absPath).split(path.sep).join("/");
}

/**
 * Constrói um mapa tabela -> conjunto de colunas finais aplicando CREATE/ALTER/DROP
 * de todas as migrations SQL em ordem.
 */
function parseMigrationSchemaColumns(): Map<string, Set<string>> {
  const migDir = path.join(process.cwd(), "supabase", "migrations");
  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const tables = new Map<string, Set<string>>();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migDir, file), "utf8");

    for (const m of sql.matchAll(
      /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-zA-Z0-9_]+)\s*\(([\s\S]*?)\)\s*;/gi
    )) {
      const table = m[1];
      const body = m[2];
      const cols = tables.get(table) ?? new Set<string>();
      for (const line of body.split(/\r?\n/)) {
        const cleaned = line.replace(/--.*$/, "").trim();
        if (!cleaned) continue;
        if (/^(primary|unique|check|foreign|constraint)\b/i.test(cleaned)) {
          continue;
        }
        const colMatch = cleaned.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s+/);
        if (colMatch) cols.add(colMatch[1]);
      }
      tables.set(table, cols);
    }

    for (const m of sql.matchAll(
      /alter\s+table\s+(?:public\.)?([a-zA-Z0-9_]+)\s+([\s\S]*?);/gi
    )) {
      const table = m[1];
      const body = m[2];
      const cols = tables.get(table) ?? new Set<string>();
      for (const addM of body.matchAll(
        /add\s+column\s+(?:if\s+not\s+exists\s+)?([a-zA-Z0-9_]+)/gi
      )) {
        cols.add(addM[1]);
      }
      for (const dropM of body.matchAll(
        /drop\s+column\s+(?:if\s+exists\s+)?([a-zA-Z0-9_]+)/gi
      )) {
        cols.delete(dropM[1]);
      }
      tables.set(table, cols);
    }

    for (const m of sql.matchAll(
      /drop\s+table\s+if\s+exists\s+(?:public\.)?([a-zA-Z0-9_]+)/gi
    )) {
      tables.delete(m[1]);
    }
  }

  return tables;
}

test("TRAVA CI (BYOK): nenhuma chave de IA do servidor nem chamada direta fora de lib/ai/provider.ts", () => {
  const sourceFiles = collectSourceFiles(["app", "lib", "worker/src"]);
  const allowedProviderFile = path.normalize(
    path.join(process.cwd(), "lib", "ai", "provider.ts")
  );

  const forbiddenEnvNames = [
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
    "AI_MODEL",
    "OPENAI_MODEL",
    "GEMINI_MODEL",
  ];

  const directProviderApis = [
    "api.anthropic.com",
    "api.openai.com",
    "generativelanguage.googleapis.com",
    "@anthropic-ai/sdk",
  ];

  for (const file of sourceFiles) {
    const content = fs.readFileSync(file, "utf8");
    const rel = toPosixRel(file);

    for (const envName of forbiddenEnvNames) {
      assert.equal(
        new RegExp(`\\b${envName}\\b`).test(content),
        false,
        `Variável de IA do servidor "${envName}" proibida encontrada em ${rel}`
      );
    }

    if (path.normalize(file) !== allowedProviderFile) {
      for (const apiHost of directProviderApis) {
        assert.equal(
          content.includes(apiHost),
          false,
          `Chamada ou SDK direto "${apiHost}" proibido fora de lib/ai/provider.ts (encontrado em ${rel})`
        );
      }
    }
  }

  for (const envFile of [".env.example", "worker/.env.example"]) {
    const txt = fs.readFileSync(path.join(process.cwd(), envFile), "utf8");
    for (const envName of forbiddenEnvNames) {
      assert.equal(
        txt.includes(envName),
        false,
        `${envFile} não deve listar ${envName}`
      );
    }
  }
});

test("TRAVA CI (Criptografia): chamadores pertencem ao registro único e colunas existem nas migrations SQL", () => {
  const sourceFiles = collectSourceFiles([
    "app",
    "components",
    "lib",
    "worker/src",
    "scripts",
  ]);
  const ignoredCryptoCore = new Set([
    "lib/security/crypto.ts",
    "lib/security/encrypted-columns.ts",
    "scripts/rotate-encryption-key.mjs",
    "scripts/migrate-webhook-secrets.mjs",
  ]);

  const detectedCallers = new Set<string>();
  for (const file of sourceFiles) {
    const rel = toPosixRel(file);
    if (ignoredCryptoCore.has(rel)) continue;
    const content = fs.readFileSync(file, "utf8");
    if (/\b(encryptSecret|decryptSecret)\b/.test(content)) {
      detectedCallers.add(rel);
      assert.equal(
        ALLOWED_ENCRYPTION_CALLERS.includes(rel),
        true,
        `Uso de encryptSecret/decryptSecret fora do registro único lib/security/encrypted-columns.ts: ${rel}`
      );
    }
  }

  for (const registered of ALLOWED_ENCRYPTION_CALLERS) {
    assert.equal(
      detectedCallers.has(registered),
      true,
      `Arquivo registrado em ENCRYPTED_COLUMNS não referencia mais encryptSecret/decryptSecret: ${registered}`
    );
  }

  const schemaCols = parseMigrationSchemaColumns();
  const registeredTables = new Set(ENCRYPTED_COLUMNS.map((c) => c.table));
  for (const requiredTable of [
    "community_secrets",
    "ai_connections",
    "flow_sessions",
    "workspace_flow_settings",
    "webhook_endpoints",
  ]) {
    assert.equal(
      registeredTables.has(requiredTable),
      true,
      `Tabela cifrada obrigatória ausente no registro ENCRYPTED_COLUMNS: ${requiredTable}`
    );
  }

  for (const spec of ENCRYPTED_COLUMNS) {
    const cols = schemaCols.get(spec.table);
    assert.ok(cols, `Tabela ${spec.table} do registro ENCRYPTED_COLUMNS não existe nas migrations`);
    assert.equal(
      cols.has(spec.idColumn),
      true,
      `Coluna idColumn "${spec.idColumn}" ausente em public.${spec.table}`
    );
    assert.equal(
      cols.has(spec.encryptedColumn),
      true,
      `Coluna encryptedColumn "${spec.encryptedColumn}" ausente em public.${spec.table}`
    );
    if (spec.touchTimestamp && spec.timestampColumn) {
      assert.equal(
        cols.has(spec.timestampColumn),
        true,
        `Coluna timestampColumn "${spec.timestampColumn}" ausente em public.${spec.table}`
      );
    }
    if (spec.table === "flow_sessions") {
      assert.equal(
        spec.touchTimestamp,
        false,
        "flow_sessions deve manter touchTimestamp=false na rotação para não interferir na retenção"
      );
    }
  }
});

test("TRAVA CI (Segredos em repouso): zero segredos/tokens gravados em texto puro no banco", () => {
  const schemaCols = parseMigrationSchemaColumns();

  // Confirma esquema final pós-0028/0029/0030 sem colunas em texto puro removidas
  assert.equal(schemaCols.get("community_secrets")?.has("webhook_secret"), false);
  assert.equal(schemaCols.get("community_secrets")?.has("webhook_secret_hash"), true);
  assert.equal(schemaCols.get("workspace_invites")?.has("token"), false);
  assert.equal(schemaCols.get("workspace_invites")?.has("token_hash"), true);
  assert.equal(schemaCols.get("data_requests")?.has("verification_code"), false);
  assert.equal(schemaCols.get("data_requests")?.has("verification_code_hash"), true);
  assert.equal(schemaCols.get("data_requests")?.has("verification_expires_at"), true);
  assert.equal(schemaCols.get("data_requests")?.has("verification_attempts"), true);
  assert.equal(schemaCols.get("webhook_endpoints")?.has("secret"), false);
  assert.equal(schemaCols.get("webhook_endpoints")?.has("encrypted_secret"), true);
  assert.equal(schemaCols.get("api_keys")?.has("key_hash"), true);
  assert.equal(schemaCols.get("inbound_hooks")?.has("token_hash"), true);

  const root = process.cwd();
  const webhookPostSrc = fs.readFileSync(
    path.join(root, "app", "api", "webhooks", "route.ts"),
    "utf8"
  );
  assert.equal(
    webhookPostSrc.includes("encrypted_secret: encryptSecret(secret)"),
    true,
    "POST /api/webhooks deve gravar encrypted_secret cifrado"
  );

  // Nenhum fluxo pode gravar fatia do segredo em webhook_endpoints.secret_prefix
  for (const relPath of [
    "app/api/webhooks/route.ts",
    "scripts/migrate-webhook-secrets.mjs",
  ]) {
    const content = fs.readFileSync(path.join(root, relPath), "utf8");
    const assignments = Array.from(
      content.matchAll(/secret_prefix\s*:\s*([^,\r\n}]+)/g)
    ).map((m) => m[1].trim());
    assert.ok(
      assignments.length > 0,
      `${relPath} deve atribuir explicitamente secret_prefix constante`
    );
    for (const rhs of assignments) {
      assert.equal(
        rhs === "WEBHOOK_SECRET_LABEL" ||
          rhs === '"whsec_"' ||
          rhs === "'whsec_'" ||
          rhs === "null",
        true,
        `${relPath} não pode gravar valor variável/fatia em secret_prefix (encontrado: ${rhs})`
      );
    }
  }

  const tgWebhookSrc = fs.readFileSync(
    path.join(root, "app", "api", "telegram", "[communityId]", "route.ts"),
    "utf8"
  );
  assert.equal(
    tgWebhookSrc.includes("webhook_secret_hash") &&
      tgWebhookSrc.includes("hashSecretSha256"),
    true,
    "Webhook Telegram deve comparar webhook_secret_hash com SHA-256 em tempo constante"
  );

  const lgpdVerifySrc = fs.readFileSync(
    path.join(root, "app", "api", "privacy", "requests", "verify", "route.ts"),
    "utf8"
  );
  assert.equal(
    lgpdVerifySrc.includes("hmacLgpdVerificationCode") &&
      lgpdVerifySrc.includes("timingSafeEqualStr") &&
      lgpdVerifySrc.includes("MAX_VERIFY_ATTEMPTS = 5"),
    true,
    "Verificação LGPD deve usar HMAC-SHA256 (HKDF), limite de 5 tentativas e timingSafeEqualStr"
  );
});

test("LGPD HMAC-HKDF e Telegram setWebhook antes do update de hash", async () => {
  const prevKey = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  process.env.BOT_TOKENS_ENCRYPTION_KEY =
    "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
  try {
    const macA = hmacLgpdVerificationCode("req-1", "123456");
    const macA2 = hmacLgpdVerificationCode("req-1", "123456");
    const macB = hmacLgpdVerificationCode("req-2", "123456");
    assert.equal(timingSafeEqualStr(macA, macA2), true);
    assert.notEqual(macA, macB);
    assert.equal(macA.length, 64);
  } finally {
    if (prevKey === undefined) delete process.env.BOT_TOKENS_ENCRYPTION_KEY;
    else process.env.BOT_TOKENS_ENCRYPTION_KEY = prevKey;
  }

  // 1) Se setWebhook falhar, não altera community_secrets
  let dbUpdatesOnFailure = 0;
  await assert.rejects(
    () =>
      rotateTelegramWebhookSecret({
        botApi: {
          async setWebhook() {
            throw new Error("Telegram 502 Bad Gateway");
          },
        },
        admin: {
          from() {
            return {
              update() {
                dbUpdatesOnFailure += 1;
                return {
                  async eq() {
                    return { error: null };
                  },
                };
              },
            };
          },
        },
        communityId: "comm-tg-1",
        webhookUrl: "https://painel.exemplo.com/api/telegram/comm-tg-1",
        allowedUpdates: ["message"],
      }),
    /Bad Gateway/
  );
  assert.equal(dbUpdatesOnFailure, 0);

  // 2) Se setWebhook tiver sucesso, gera secret_token novo e só depois grava o hash
  const events: string[] = [];
  let savedHash = "";
  let sentSecret = "";
  const res = await rotateTelegramWebhookSecret({
    botApi: {
      async setWebhook(_url, opts) {
        events.push("setWebhook");
        sentSecret = opts?.secret_token ?? "";
      },
    },
    admin: {
      from() {
        return {
          update(patch) {
            events.push("dbUpdate");
            savedHash = patch.webhook_secret_hash;
            return {
              async eq() {
                return { error: null };
              },
            };
          },
        };
      },
    },
    communityId: "comm-tg-1",
    webhookUrl: "https://painel.exemplo.com/api/telegram/comm-tg-1",
    allowedUpdates: ["message"],
  });
  assert.deepEqual(events, ["setWebhook", "dbUpdate"]);
  assert.ok(sentSecret.length >= 32);
  assert.equal(res.webhookSecretHash, savedHash);
  assert.notEqual(savedHash, sentSecret);

  // Confirma que reconnect e refresh-webhooks utilizam rotateTelegramWebhookSecret
  const root = process.cwd();
  for (const rel of [
    "app/api/communities/[id]/reconnect/route.ts",
    "app/api/admin/telegram/refresh-webhooks/route.ts",
  ]) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(
      src.includes("rotateTelegramWebhookSecret("),
      true,
      `${rel} deve usar rotateTelegramWebhookSecret para só gravar o hash após setWebhook`
    );
  }
});

test("TRAVA CI (Neutralização e Prebuild Legal): termos, effectiveDate e bloqueio de placeholders em produção", () => {
  const sourceFiles = collectSourceFiles(["app", "components", "lib", "worker/src"]);
  const flowFileRe =
    /^(lib\/flows\/|components\/fluxos\/|app\/docs\/fluxos\/|app\/api\/dev\/mock-checkout\/|app\/api\/flows\/)/;
  const legalOrDocsRe = /^(app\/termos\/|app\/privacidade\/|app\/docs\/)/;

  const forbiddenInFlowsRe = /\b(rifa|rifas|rifar|sorteio|sorteios|raffle|raffle_checkout)\b/i;
  const forbiddenRifaRe = /\b(rifa|rifas|rifar|raffle|raffle_checkout)\b/i;

  for (const file of sourceFiles) {
    const content = fs.readFileSync(file, "utf8");
    const rel = toPosixRel(file);

    if (flowFileRe.test(rel)) {
      assert.equal(
        forbiddenInFlowsRe.test(content),
        false,
        `Termo proibido (rifa/sorteio) encontrado em arquivo de fluxos: ${rel}`
      );
      continue;
    }

    if (!legalOrDocsRe.test(rel)) {
      assert.equal(
        forbiddenRifaRe.test(content),
        false,
        `Termo proibido (rifa) encontrado em ${rel}`
      );
    }
  }

  const termosContent = fs.readFileSync(
    path.join(process.cwd(), "app", "termos", "page.tsx"),
    "utf8"
  );
  const normalizedTermos = termosContent.replace(/\s+/g, " ");
  assert.equal(
    normalizedTermos.includes(
      "utilizar o painel para realizar, divulgar ou operar sorteios, rifas, concursos ou promoções com prêmios sem a autorização legal exigida, sendo exclusiva de quem promove a responsabilidade pela regularidade legal e fiscal"
    ),
    true
  );
  assert.equal(
    termosContent.includes("effectiveDate={LEGAL_CONFIG.termsEffectiveDate}"),
    true
  );

  // Código atual não deve expor placeholders {{...}} nem avisos RASCUNHO nas páginas legais
  const repoLegalStatus = checkLegalPlaceholders({ VERCEL_ENV: "production" });
  assert.equal(repoLegalStatus.blocked, false);
  assert.deepEqual(repoLegalStatus.placeholders, []);

  // Prebuild legal: bloqueia quando VERCEL_ENV=production ou CI=true+NODE_ENV=production com placeholders
  const prodVercel = checkLegalPlaceholders(
    { VERCEL_ENV: "production" },
    'cnpj: "{{cnpj}}"'
  );
  assert.equal(prodVercel.blocked, true);
  assert.ok(prodVercel.placeholders.length > 0);

  const prodCi = checkLegalPlaceholders(
    { CI: "true", NODE_ENV: "production" },
    'cnpj: "{{cnpj}}"'
  );
  assert.equal(prodCi.blocked, true);

  const localDev = checkLegalPlaceholders(
    { NODE_ENV: "development" },
    'cnpj: "{{cnpj}}"'
  );
  assert.equal(localDev.blocked, false);
});

test("BYOK IA: máscara dos 4 últimos chars, limite de segurança 80%/100%, erros de chave e scrubbing", () => {
  assert.equal(maskApiKeyLast4("sk-ant-api03-abcdef9876"), "••••9876");
  assert.equal(normalizeStoredKeyMask("sk-ant-...4321"), "••••4321");
  assert.equal(normalizeStoredKeyMask("sk-ant-api03..."), null);
  assert.equal(normalizeStoredKeyMask("••••9999"), "••••9999");
  assert.equal(maskApiKeyLast4(""), null);

  const bUnder = checkMonthlyBudgetThreshold(10, 500);
  assert.equal(bUnder.allowedBeforeCall, true);
  assert.equal(bUnder.shouldNotify80, false);
  assert.equal(bUnder.shouldNotify100AfterCall, false);

  const bAt80 = checkMonthlyBudgetThreshold(399, 500);
  assert.equal(bAt80.allowedBeforeCall, true);
  assert.equal(bAt80.shouldNotify80, true);
  assert.equal(bAt80.shouldNotify100AfterCall, false);

  const bReaching100 = checkMonthlyBudgetThreshold(499, 500);
  assert.equal(bReaching100.allowedBeforeCall, true);
  assert.equal(bReaching100.shouldNotify100AfterCall, true);

  const bExceeded = checkMonthlyBudgetThreshold(500, 500);
  assert.equal(bExceeded.allowedBeforeCall, false);

  const invalidRes = classifyProviderFailure(
    401,
    "Incorrect API key provided: sk-proj-secretKey1234567890"
  );
  assert.equal(invalidRes.isKeyFailure, true);
  assert.equal(invalidRes.reason, "invalid_key");
  assert.equal(invalidRes.userSummary.includes("secretKey1234567890"), false);

  const creditRes = classifyProviderFailure(402, "Insufficient credit balance");
  assert.equal(creditRes.isKeyFailure, true);
  assert.equal(creditRes.reason, "insufficient_credits");

  const scrubbedMsg = scrubSensitiveString(
    "Falha sk-ant-api03-xyz999000111 com sk-abc123456789012 e AIzaSyD_1234567890abcdef"
  );
  assert.equal(scrubbedMsg.includes("xyz999000111"), false);
  assert.equal(scrubbedMsg.includes("abc123456789012"), false);
  assert.equal(scrubbedMsg.includes("AIzaSyD"), false);
  assert.equal(
    scrubProviderSecrets("Key sk-ant-api03-abcdef123456"),
    "Key [AI_KEY_REDACTED]"
  );

  const scrubbedCtx = scrubSensitiveData({
    prompt: "Conteúdo confidencial do membro",
    api_key: "sk-proj-supersecret",
    provider: "openai",
  }) as Record<string, unknown>;
  assert.equal(scrubbedCtx.prompt, "[SCRUBBED]");
  assert.equal(scrubbedCtx.api_key, "[SCRUBBED]");
  assert.equal(scrubbedCtx.provider, "openai");

  assert.equal("maxAiCallsMonth" in PLANS.free, false);
  assert.equal("maxAiCallsMonth" in PLANS.creator, false);
  assert.equal("maxAiCallsMonth" in PLANS.pro, false);
  assert.ok(AI_PROVIDER_CATALOG.anthropic.consoleUrl.startsWith("https://"));
  assert.ok(AI_PROVIDER_CATALOG.openai.consoleUrl.startsWith("https://"));
  assert.ok(AI_PROVIDER_CATALOG.gemini.consoleUrl.startsWith("https://"));
});

test("Rotação de chaves: dry-run, preservação de timestamps, paginação >1.000 linhas e verificação final", async () => {
  const oldHex =
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const newHex =
    "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

  const prevEnv = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  process.env.BOT_TOKENS_ENCRYPTION_KEY = oldHex;

  let secretCipher: string;
  let aiCipher: string;
  let flowVarsCipherSample: string;
  let flowSigningSecretCipher: string;
  let webhookSecretCipher: string;
  let apiKeyCipher: string;
  try {
    secretCipher = encryptSecret("bot-token-discord-123");
    aiCipher = encryptSecret("sk-ant-user-byok-key-9999");
    flowVarsCipherSample = encryptSecret(
      JSON.stringify({ nome: "Ana", email: "ana@exemplo.com" })
    );
    flowSigningSecretCipher = encryptSecret("flsec_segredo_assinatura_fluxos");
    webhookSecretCipher = encryptSecret("whsec_segredo_webhook_saida");
    apiKeyCipher = encryptSecret("pk_live_1234567890abcdef");
  } finally {
    if (prevEnv === undefined) delete process.env.BOT_TOKENS_ENCRYPTION_KEY;
    else process.env.BOT_TOKENS_ENCRYPTION_KEY = prevEnv;
  }

  // Cria > 1.000 linhas em flow_sessions (1.250 registros = 3 páginas de 500)
  const originalTimestamp = "2026-10-01T12:00:00.000Z";
  const flowSessionRows: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 1250; i += 1) {
    flowSessionRows.push({
      id: `sess-${String(i).padStart(4, "0")}`,
      workspace_id: "ws-1",
      vars_cifradas: flowVarsCipherSample,
      atualizado_em: originalTimestamp,
    });
  }

  type EncryptedTableName =
    | "community_secrets"
    | "ai_connections"
    | "flow_sessions"
    | "workspace_flow_settings"
    | "webhook_endpoints"
    | "api_keys";

  const fakeDb: Record<EncryptedTableName, Array<Record<string, unknown>>> = {
    community_secrets: [
      {
        community_id: "comm-1",
        encrypted_bot_token: secretCipher,
        updated_at: originalTimestamp,
      },
    ],
    ai_connections: [
      {
        id: "conn-1",
        workspace_id: "ws-1",
        encrypted_api_key: aiCipher,
        updated_at: originalTimestamp,
      },
    ],
    flow_sessions: flowSessionRows,
    workspace_flow_settings: [
      {
        workspace_id: "ws-1",
        encrypted_signing_secret: flowSigningSecretCipher,
        updated_at: originalTimestamp,
      },
    ],
    webhook_endpoints: [
      {
        id: "wh-1",
        workspace_id: "ws-1",
        encrypted_secret: webhookSecretCipher,
        updated_at: originalTimestamp,
      },
    ],
    api_keys: [
      {
        id: "ak-1",
        workspace_id: "ws-1",
        encrypted_key: apiKeyCipher,
        updated_at: originalTimestamp,
      },
    ],
  };

  let updateCalls = 0;
  let maxPageSizeRequested = 0;

  const makeQuery = (table: EncryptedTableName) => {
    const state = {
      orderCol: null as string | null,
      ascending: true,
      rangeFrom: 0,
      rangeTo: Infinity,
      notCol: null as string | null,
      updatePatch: null as Record<string, unknown> | null,
    };
    const chain: Record<string, unknown> = {
      select() {
        return chain;
      },
      not(col: string) {
        state.notCol = col;
        return chain;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        state.orderCol = col;
        state.ascending = opts?.ascending !== false;
        return chain;
      },
      range(from: number, to: number) {
        state.rangeFrom = from;
        state.rangeTo = to;
        maxPageSizeRequested = Math.max(maxPageSizeRequested, to - from + 1);
        return chain;
      },
      update(patch: Record<string, unknown>) {
        updateCalls += 1;
        state.updatePatch = patch;
        return chain;
      },
      eq(col: string, val: string) {
        if (state.updatePatch) {
          for (const row of fakeDb[table]) {
            if (row[col] === val) {
              Object.assign(row, state.updatePatch);
            }
          }
        }
        return Promise.resolve({ data: fakeDb[table], error: null });
      },
      then(resolve: (val: unknown) => void) {
        let rows = [...fakeDb[table]];
        if (state.notCol) {
          rows = rows.filter((r) => r[state.notCol!] != null);
        }
        if (state.orderCol) {
          rows.sort((a, b) => {
            const av = String(a[state.orderCol!]);
            const bv = String(b[state.orderCol!]);
            return state.ascending ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        const sliced = rows.slice(state.rangeFrom, state.rangeTo + 1);
        resolve({ data: sliced, error: null });
      },
    };
    return chain;
  };

  const adminMock = {
    from(table: EncryptedTableName) {
      return makeQuery(table);
    },
  };

  // 1. Modo --dry-run não altera nenhuma linha
  const dryRes = await runKeyRotation({
    admin: adminMock as never,
    newKeyRaw: newHex,
    prevKeyRaw: oldHex,
    version: "v2",
    dryRun: true,
  });
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.rotatedFlowSessions, 1250);
  assert.equal(dryRes.rotatedWebhookSecrets, 1);
  assert.equal(updateCalls, 0);
  assert.equal(maxPageSizeRequested, ROTATION_PAGE_SIZE);

  // 2. Rotação real com paginação >1.000 linhas e verificação final apenas com chave nova
  const res = await runKeyRotation({
    admin: adminMock as never,
    newKeyRaw: newHex,
    prevKeyRaw: oldHex,
    version: "v2",
    dryRun: false,
  });

  assert.equal(res.dryRun, false);
  assert.equal(res.rotatedBots, 1);
  assert.equal(res.rotatedAiKeys, 1);
  assert.equal(res.rotatedFlowSessions, 1250);
  assert.equal(res.rotatedFlowSecrets, 1);
  assert.equal(res.rotatedWebhookSecrets, 1);
  assert.equal(res.verifiedCount, 1255);

  // flow_sessions NÃO teve atualizado_em alterado (touchTimestamp=false)
  assert.equal(fakeDb.flow_sessions[0].atualizado_em, originalTimestamp);
  assert.equal(fakeDb.flow_sessions[1249].atualizado_em, originalTimestamp);
  // Demais tabelas seguras tiveram updated_at atualizado
  assert.notEqual(fakeDb.community_secrets[0].updated_at, originalTimestamp);
  assert.notEqual(fakeDb.webhook_endpoints[0].updated_at, originalTimestamp);

  const newBuf = deriveEncryptionKey(newHex);
  const oldBuf = deriveEncryptionKey(oldHex);

  for (const row of [
    fakeDb.flow_sessions[0],
    fakeDb.flow_sessions[500],
    fakeDb.flow_sessions[1249],
  ]) {
    assert.equal(
      decryptWithAnyKey(String(row.vars_cifradas), [newBuf]),
      JSON.stringify({ nome: "Ana", email: "ana@exemplo.com" })
    );
    assert.throws(() => decryptWithAnyKey(String(row.vars_cifradas), [oldBuf]));
  }
  assert.equal(
    decryptWithAnyKey(String(fakeDb.webhook_endpoints[0].encrypted_secret), [newBuf]),
    "whsec_segredo_webhook_saida"
  );

  // 3. Verificação final falha se alguma linha não abrir apenas com a nova chave
  const brokenAdmin = {
    from(table: EncryptedTableName) {
      if (table === "webhook_endpoints") {
        fakeDb.webhook_endpoints[0].encrypted_secret = "v1:invalido.invalido.invalido";
      }
      return makeQuery(table);
    },
  };
  await assert.rejects(
    () =>
      runKeyRotation({
        admin: brokenAdmin as never,
        newKeyRaw: newHex,
        prevKeyRaw: oldHex,
        version: "v2",
      }),
    /NÃO remova BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS|Não foi possível descriptografar/i
  );
});
