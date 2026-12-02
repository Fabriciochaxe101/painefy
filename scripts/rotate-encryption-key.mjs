/**
 * Script de rotação de BOT_TOKENS_ENCRYPTION_KEY:
 * Percorre o registro único em lib/security/encrypted-columns.ts com paginação
 * de 500 linhas ordenadas pela chave primária para re-criptografar todas as
 * colunas cifradas com AES-256-GCM da chave antiga
 * (BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS) para a chave nova (BOT_TOKENS_ENCRYPTION_KEY).
 *
 * Uso:
 *   BOT_TOKENS_ENCRYPTION_KEY=<nova> \
 *   BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS=<antiga> \
 *   BOT_TOKENS_KEY_VERSION=v2 \
 *   NEXT_PUBLIC_SUPABASE_URL=... \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/rotate-encryption-key.mjs [--dry-run]
 */
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { ENCRYPTED_COLUMNS } from "../lib/security/encrypted-columns.ts";

const ALGO = "aes-256-gcm";
export const ROTATION_PAGE_SIZE = 500;

export function deriveEncryptionKey(raw) {
  if (/^[0-9a-fA-F]{64}$/.test(raw.trim())) {
    return Buffer.from(raw.trim(), "hex");
  }
  return crypto.createHash("sha256").update(raw).digest();
}

export function decryptWithAnyKey(cipherText, keys) {
  const idx = cipherText.indexOf(":");
  const payload =
    idx > 0 && /^v\d+$/.test(cipherText.slice(0, idx))
      ? cipherText.slice(idx + 1)
      : cipherText;
  const [ivB64, tagB64, dataB64] = payload.split(".");

  for (const key of keys) {
    try {
      const decipher = crypto.createDecipheriv(
        ALGO,
        key,
        Buffer.from(ivB64, "base64url")
      );
      decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(dataB64, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      // Tenta próxima chave
    }
  }
  throw new Error(
    "Não foi possível descriptografar payload com as chaves informadas."
  );
}

export function encryptWithKeyVersion(plainText, key, version) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${version}:${[
    iv.toString("base64url"),
    tag.toString("base64url"),
    enc.toString("base64url"),
  ].join(".")}`;
}

async function forEachEncryptedPage(admin, entry, onRow) {
  let offset = 0;
  while (true) {
    const from = offset;
    const to = offset + ROTATION_PAGE_SIZE - 1;
    const { data: rows, error } = await admin
      .from(entry.table)
      .select(`${entry.idColumn}, ${entry.encryptedColumn}`)
      .not(entry.encryptedColumn, "is", null)
      .order(entry.idColumn, { ascending: true })
      .range(from, to);

    if (error) {
      throw new Error(
        `Falha ao consultar ${entry.table}.${entry.encryptedColumn} [${from}..${to}]: ${error.message ?? error}`
      );
    }

    const batch = rows ?? [];
    for (const row of batch) {
      await onRow(row);
    }

    if (batch.length < ROTATION_PAGE_SIZE) {
      break;
    }
    offset += ROTATION_PAGE_SIZE;
  }
}

export async function runKeyRotation(opts) {
  const newKey = deriveEncryptionKey(opts.newKeyRaw);
  const prevKey = deriveEncryptionKey(opts.prevKeyRaw);
  const version = opts.version || "v2";
  const dryRun = Boolean(opts.dryRun);
  const countsByTable = {};

  for (const entry of ENCRYPTED_COLUMNS) {
    let processed = 0;
    const shouldTouchTimestamp = entry.touchTimestamp === true && Boolean(entry.timestampColumn);

    await forEachEncryptedPage(opts.admin, entry, async (row) => {
      const cipher = row?.[entry.encryptedColumn];
      if (!cipher || typeof cipher !== "string") return;

      const plain = decryptWithAnyKey(cipher, [prevKey, newKey]);
      if (!dryRun) {
        const updated = encryptWithKeyVersion(plain, newKey, version);
        const patch = {
          [entry.encryptedColumn]: updated,
        };
        if (shouldTouchTimestamp) {
          patch[entry.timestampColumn] = new Date().toISOString();
        }
        const { error: updateErr } = await opts.admin
          .from(entry.table)
          .update(patch)
          .eq(entry.idColumn, row[entry.idColumn]);

        if (updateErr) {
          throw new Error(
            `Falha ao atualizar ${entry.table}.${entry.encryptedColumn} (${row[entry.idColumn]}): ${updateErr.message ?? updateErr}`
          );
        }
      }
      processed += 1;
    });

    countsByTable[entry.table] = processed;
  }

  // Verificação final obrigatória após gravação: garante que TODAS as linhas abrem apenas com a chave nova
  let verifiedCount = 0;
  if (!dryRun) {
    const failures = [];
    for (const entry of ENCRYPTED_COLUMNS) {
      await forEachEncryptedPage(opts.admin, entry, async (row) => {
        const cipher = row?.[entry.encryptedColumn];
        if (!cipher || typeof cipher !== "string") return;
        try {
          decryptWithAnyKey(cipher, [newKey]);
          verifiedCount += 1;
        } catch (err) {
          failures.push({
            table: entry.table,
            idColumn: entry.idColumn,
            id: row[entry.idColumn],
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    }

    if (failures.length > 0) {
      const err = new Error(
        `Verificação final de rotação falhou em ${failures.length} linha(s). NÃO remova BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS. Detalhes: ${JSON.stringify(failures)}`
      );
      err.failures = failures;
      throw err;
    }
  }

  return {
    dryRun,
    verifiedCount,
    rotatedBots: countsByTable.community_secrets ?? 0,
    rotatedAiKeys: countsByTable.ai_connections ?? 0,
    rotatedFlowSessions: countsByTable.flow_sessions ?? 0,
    rotatedFlowSecrets: countsByTable.workspace_flow_settings ?? 0,
    rotatedWebhookSecrets: countsByTable.webhook_endpoints ?? 0,
    countsByTable,
    version,
  };
}

const isCliRun =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith("rotate-encryption-key.mjs");

if (isCliRun) {
  const dryRun = process.argv.includes("--dry-run");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const newKeyRaw = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  const prevKeyRaw = process.env.BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS;
  const version = process.env.BOT_TOKENS_KEY_VERSION || "v2";

  if (!url || !serviceKey || !newKeyRaw || !prevKeyRaw) {
    console.error(
      "Defina NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BOT_TOKENS_ENCRYPTION_KEY e BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS."
    );
    process.exit(1);
  }

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const res = await runKeyRotation({
      admin,
      newKeyRaw,
      prevKeyRaw,
      version,
      dryRun,
    });
    console.log(
      JSON.stringify({
        ok: true,
        ...res,
      })
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        failures: err?.failures ?? undefined,
      })
    );
    process.exit(1);
  }
}
