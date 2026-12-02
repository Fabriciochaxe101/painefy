import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

function deriveKey(raw: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(raw.trim())) {
    return Buffer.from(raw.trim(), "hex");
  }
  return crypto.createHash("sha256").update(raw).digest();
}

function getPrimaryEncryptionKey(): Buffer {
  const raw = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "Variável BOT_TOKENS_ENCRYPTION_KEY não configurada no servidor."
    );
  }
  return deriveKey(raw);
}

function decryptWithKey(cipherPayload: string, key: Buffer): string {
  const parts = cipherPayload.split(".");
  if (parts.length !== 3) {
    throw new Error("Formato inválido de segredo criptografado.");
  }

  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const authTag = Buffer.from(tagB64, "base64url");
  const encrypted = Buffer.from(dataB64, "base64url");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString(
    "utf8"
  );
}

export function encryptSecret(plainText: string): string {
  const key = getPrimaryEncryptionKey();
  const keyVersion = process.env.BOT_TOKENS_KEY_VERSION?.trim() || "v1";
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainText, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  const body = [
    iv.toString("base64url"),
    authTag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");

  return `${keyVersion}:${body}`;
}

/**
 * Descriptografa payloads legados (sem prefixo) e versionados ("v1:..."),
 * suportando BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS para rotação sem downtime.
 */
export function decryptSecret(cipherText: string): string {
  const colonIdx = cipherText.indexOf(":");
  const payload =
    colonIdx > 0 && /^v\d+$/.test(cipherText.slice(0, colonIdx))
      ? cipherText.slice(colonIdx + 1)
      : cipherText;

  const primary = getPrimaryEncryptionKey();
  try {
    return decryptWithKey(payload, primary);
  } catch (err) {
    const previousRaw = process.env.BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS?.trim();
    if (previousRaw) {
      return decryptWithKey(payload, deriveKey(previousRaw));
    }
    throw err;
  }
}

export function generateWebhookSecret(): string {
  return crypto.randomBytes(24).toString("hex");
}

export function hashSecretSha256(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

/**
 * Deriva chave dedicada via HKDF-SHA256 a partir de BOT_TOKENS_ENCRYPTION_KEY
 * para autenticar códigos de verificação LGPD sem reutilizar diretamente a chave AES.
 */
export function deriveLgpdVerificationKey(): Buffer {
  const raw = process.env.BOT_TOKENS_ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new Error(
      "Variável BOT_TOKENS_ENCRYPTION_KEY não configurada no servidor."
    );
  }
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      deriveKey(raw),
      Buffer.alloc(0),
      Buffer.from("painefy:lgpd:verification_code:v1", "utf8"),
      32
    )
  );
}

export function hmacLgpdVerificationCode(requestId: string, code: string): string {
  return crypto
    .createHmac("sha256", deriveLgpdVerificationKey())
    .update(`${requestId}:${code.trim()}`, "utf8")
    .digest("hex");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
