export const MAX_TIMESTAMP_SKEW_SECONDS = 300;

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signInternalQueueRequest(
  secret: string,
  timestampSec: string,
  nonce: string,
  bodyText: string
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(`${timestampSec}.${nonce}.${bodyText}`)
  );
  return `sha256=${toHex(sig)}`;
}

/**
 * Proteção em memória contra replay de nonces em janela deslizante.
 */
export class NonceReplayGuard {
  private readonly seen = new Map<string, number>();
  private readonly windowMs: number;
  private readonly maxEntries: number;

  constructor(windowMs = MAX_TIMESTAMP_SKEW_SECONDS * 2 * 1000, maxEntries = 5_000) {
    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
  }

  checkAndMark(nonce: string, nowMs = Date.now()): boolean {
    const existing = this.seen.get(nonce);
    if (existing !== undefined && nowMs - existing <= this.windowMs) {
      return false; // Replay detectado
    }
    if (this.seen.size >= this.maxEntries) {
      for (const [k, ts] of this.seen.entries()) {
        if (nowMs - ts > this.windowMs || this.seen.size >= this.maxEntries) {
          this.seen.delete(k);
        }
        if (this.seen.size < this.maxEntries * 0.8) break;
      }
    }
    this.seen.set(nonce, nowMs);
    return true;
  }
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(windowMs = 60_000, maxKeys = 2_000) {
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  allow(key: string, limit: number, nowMs = Date.now()): boolean {
    const safeLimit = Math.max(1, limit);
    const list = (this.hits.get(key) ?? []).filter((ts) => nowMs - ts < this.windowMs);
    if (list.length >= safeLimit) {
      this.hits.set(key, list);
      return false;
    }
    list.push(nowMs);
    if (!this.hits.has(key) && this.hits.size >= this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest !== undefined) this.hits.delete(oldest);
    }
    this.hits.set(key, list);
    return true;
  }
}

export async function verifyInternalQueueRequest(input: {
  secret: string | undefined;
  timestampHeader: string | null;
  nonceHeader: string | null;
  signatureHeader: string | null;
  bodyText: string;
  replayGuard?: NonceReplayGuard;
  nowMs?: number;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const secret = input.secret?.trim();
  if (!secret || secret.length < 16) {
    return {
      ok: false,
      status: 503,
      error: "PAINEFY_QUEUE_SHARED_SECRET não configurado.",
    };
  }

  const tsStr = input.timestampHeader?.trim() ?? "";
  const nonce = input.nonceHeader?.trim() ?? "";
  const providedSig = input.signatureHeader?.trim() ?? "";

  if (!tsStr || !nonce || !providedSig) {
    return { ok: false, status: 401, error: "Cabeçalhos de autenticação ausentes." };
  }

  if (nonce.length < 8 || nonce.length > 128) {
    return { ok: false, status: 401, error: "Nonce inválido." };
  }

  const tsNum = Number(tsStr);
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > MAX_TIMESTAMP_SKEW_SECONDS) {
    return { ok: false, status: 401, error: "Timestamp expirado ou fora da janela." };
  }

  const expectedSig = await signInternalQueueRequest(
    secret,
    tsStr,
    nonce,
    input.bodyText
  );
  if (!timingSafeEqualHex(providedSig, expectedSig)) {
    return { ok: false, status: 401, error: "Assinatura HMAC inválida." };
  }

  if (input.replayGuard && !input.replayGuard.checkAndMark(nonce, input.nowMs)) {
    return { ok: false, status: 409, error: "Requisição duplicada (replay bloqueado)." };
  }

  return { ok: true };
}
