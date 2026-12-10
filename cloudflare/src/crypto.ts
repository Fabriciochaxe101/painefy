function fromBase64Url(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

async function deriveAesKeyBytes(rawKey: string): Promise<Uint8Array> {
  const clean = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return hexToBytes(clean);
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(clean)
  );
  return new Uint8Array(digest);
}

async function decryptPayloadWithRawKey(
  payload: string,
  rawKey: string
): Promise<string> {
  const parts = payload.split(".");
  if (parts.length !== 3) {
    throw new Error("Formato inválido de segredo criptografado.");
  }
  const iv = fromBase64Url(parts[0]);
  const tag = fromBase64Url(parts[1]);
  const ciphertext = fromBase64Url(parts[2]);

  // Web Crypto AES-GCM exige ciphertext concatenado ao authTag (16 bytes)
  const combined = new Uint8Array(ciphertext.length + tag.length);
  combined.set(ciphertext, 0);
  combined.set(tag, ciphertext.length);

  const keyBytes = await deriveAesKeyBytes(rawKey);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes.buffer as ArrayBuffer,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );

  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
    cryptoKey,
    combined.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(plainBuffer);
}

/**
 * Compatível byte-a-byte com lib/security/crypto.ts e worker/src/crypto.ts ("v1:iv.tag.data"),
 * usando exclusivamente Web Crypto API para Cloudflare Workers.
 */
export async function decryptEdgeSecret(
  cipherText: string,
  primaryKey: string | undefined,
  previousKey?: string
): Promise<string> {
  const primary = primaryKey?.trim();
  if (!primary) {
    throw new Error("BOT_TOKENS_ENCRYPTION_KEY não configurada no Cloudflare Worker.");
  }
  const colonIdx = cipherText.indexOf(":");
  const payload =
    colonIdx > 0 && /^v\d+$/.test(cipherText.slice(0, colonIdx))
      ? cipherText.slice(colonIdx + 1)
      : cipherText;

  try {
    return await decryptPayloadWithRawKey(payload, primary);
  } catch (err) {
    const prev = previousKey?.trim();
    if (prev) {
      return await decryptPayloadWithRawKey(payload, prev);
    }
    throw err;
  }
}

export async function signOutgoingWebhookHmac(
  signingSecret: string,
  timestampSec: string,
  bodyString: string
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(signingSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(`${timestampSec}.${bodyString}`)
  );
  return bytesToHex(new Uint8Array(sig));
}
