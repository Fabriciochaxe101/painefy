/**
 * Migração de dados de segredos legados em `public.webhook_endpoints`:
 * Cifra registros antigos onde `secret` ainda está em texto puro para `encrypted_secret`
 * (AES-256-GCM com BOT_TOKENS_ENCRYPTION_KEY), grava `secret_prefix` e limpa `secret = null`.
 *
 * Uso:
 *   BOT_TOKENS_ENCRYPTION_KEY=<chave-hex-64> \
 *   BOT_TOKENS_KEY_VERSION=v1 \
 *   NEXT_PUBLIC_SUPABASE_URL=... \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migrate-webhook-secrets.mjs [--dry-run]
 */
import { createClient } from "@supabase/supabase-js";
import {
  ROTATION_PAGE_SIZE,
  decryptWithAnyKey,
  deriveEncryptionKey,
  encryptWithKeyVersion,
} from "./rotate-encryption-key.mjs";

const WEBHOOK_SECRET_LABEL = "whsec_";

export async function migrateLegacyWebhookSecrets(opts) {
  const key = deriveEncryptionKey(opts.encryptionKeyRaw);
  const version = opts.version || "v1";
  const dryRun = Boolean(opts.dryRun);

  let migrated = 0;
  let offset = 0;

  while (true) {
    const from = offset;
    const to = offset + ROTATION_PAGE_SIZE - 1;
    const { data: rows, error } = await opts.admin
      .from("webhook_endpoints")
      .select("id, secret, encrypted_secret")
      .not("secret", "is", null)
      .order("id", { ascending: true })
      .range(from, to);

    if (error) {
      throw new Error(`Falha ao consultar webhook_endpoints: ${error.message ?? error}`);
    }

    const batch = rows ?? [];
    for (const row of batch) {
      if (!row.secret) continue;
      if (!dryRun) {
        const encrypted =
          row.encrypted_secret ||
          encryptWithKeyVersion(String(row.secret), key, version);

        const { error: updateErr } = await opts.admin
          .from("webhook_endpoints")
          .update({
            encrypted_secret: encrypted,
            secret_prefix: WEBHOOK_SECRET_LABEL,
            secret: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", row.id);

        if (updateErr) {
          throw new Error(
            `Falha ao migrar webhook_endpoints (${row.id}): ${updateErr.message ?? updateErr}`
          );
        }
      }
      migrated += 1;
    }

    if (batch.length < ROTATION_PAGE_SIZE) break;
    offset += ROTATION_PAGE_SIZE;
  }

  let verified = 0;
  if (!dryRun) {
    // Garante que não sobrou texto puro nem segredo ilegível
    const { data: remainingPlain, error: plainErr } = await opts.admin
      .from("webhook_endpoints")
      .select("id")
      .not("secret", "is", null)
      .limit(5);

    if (plainErr) {
      throw new Error(`Falha ao verificar texto puro restante: ${plainErr.message}`);
    }
    if ((remainingPlain ?? []).length > 0) {
      throw new Error(
        `Ainda existem ${remainingPlain.length} linha(s) com webhook_endpoints.secret em texto puro.`
      );
    }

    let vOffset = 0;
    while (true) {
      const { data: encRows, error: encErr } = await opts.admin
        .from("webhook_endpoints")
        .select("id, encrypted_secret")
        .not("encrypted_secret", "is", null)
        .order("id", { ascending: true })
        .range(vOffset, vOffset + ROTATION_PAGE_SIZE - 1);

      if (encErr) {
        throw new Error(`Falha ao validar encrypted_secret: ${encErr.message}`);
      }

      const batch = encRows ?? [];
      for (const row of batch) {
        decryptWithAnyKey(String(row.encrypted_secret), [key]);
        verified += 1;
      }
      if (batch.length < ROTATION_PAGE_SIZE) break;
      vOffset += ROTATION_PAGE_SIZE;
    }
  }

  return { dryRun, migrated, verified, version };
}

const isCliRun =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith("migrate-webhook-secrets.mjs");

if (isCliRun) {
  const dryRun = process.argv.includes("--dry-run");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const encryptionKeyRaw = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  const version = process.env.BOT_TOKENS_KEY_VERSION || "v1";

  if (!url || !serviceKey || !encryptionKeyRaw) {
    console.error(
      "Defina NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e BOT_TOKENS_ENCRYPTION_KEY."
    );
    process.exit(1);
  }

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const res = await migrateLegacyWebhookSecrets({
      admin,
      encryptionKeyRaw,
      version,
      dryRun,
    });
    console.log(JSON.stringify({ ok: true, ...res }));
  } catch (err) {
    console.error(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    process.exit(1);
  }
}
