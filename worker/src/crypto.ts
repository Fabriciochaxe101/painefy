import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";

function deriveKey(raw: string): Buffer {
  const clean = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return Buffer.from(clean, "hex");
  }
  return crypto.createHash("sha256").update(clean).digest();
}

function decryptPayloadWithKey(payload: string, key: Buffer): string {
  const parts = payload.split(".");
  if (parts.length !== 3) {
    throw new Error("Formato inválido de segredo criptografado.");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(ivB64, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/**
 * Descriptografa segredos AES-256-GCM versionados ("v1:iv.tag.data") ou legados,
 * suportando BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS durante rotação sem downtime.
 */
export function decryptWorkerSecret(
  cipherText: string,
  primaryRawKey?: string
): string {
  const primaryRaw =
    primaryRawKey?.trim() || process.env.BOT_TOKENS_ENCRYPTION_KEY?.trim();
  if (!primaryRaw) {
    throw new Error("BOT_TOKENS_ENCRYPTION_KEY não configurada no worker.");
  }

  const colonIdx = cipherText.indexOf(":");
  const payload =
    colonIdx > 0 && /^v\d+$/.test(cipherText.slice(0, colonIdx))
      ? cipherText.slice(colonIdx + 1)
      : cipherText;

  try {
    return decryptPayloadWithKey(payload, deriveKey(primaryRaw));
  } catch (err) {
    const prevRaw = process.env.BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS?.trim();
    if (prevRaw) {
      return decryptPayloadWithKey(payload, deriveKey(prevRaw));
    }
    throw err;
  }
}
