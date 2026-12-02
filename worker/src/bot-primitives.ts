import crypto from "node:crypto";

/**
 * Gera chave determinística (hash) do bot sem armazenar token em claro.
 */
export function hashBotTokenKey(token: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(token.trim())
    .digest("hex")
    .slice(0, 16);
  return `custom_${hash}`;
}

/**
 * Calcula backoff exponencial com jitter para reconexão de Gateway Discord.
 */
export function computeBackoffDelayMs(
  attempt: number,
  randomFn: () => number = Math.random
): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 6));
  const base = 2_000 * Math.pow(2, safeAttempt);
  const capped = Math.min(60_000, base);
  const jitter = Math.round(randomFn() * 1_500);
  return capped + jitter;
}

/**
 * Cache com TTL deslizante para evitar processamento duplicado de eventos Gateway
 * em replays após reconexão ou múltiplas assinaturas.
 */
export class EventDeduplicator {
  private readonly seen = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs = 60_000, maxEntries = 5_000) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  seenOrMark(key: string, now = Date.now()): boolean {
    const existingExp = this.seen.get(key);
    if (existingExp !== undefined && existingExp > now) {
      return true;
    }

    this.seen.set(key, now + this.ttlMs);

    if (this.seen.size > this.maxEntries) {
      for (const [k, exp] of this.seen.entries()) {
        if (exp <= now || this.seen.size > this.maxEntries * 0.8) {
          this.seen.delete(k);
        }
        if (this.seen.size <= this.maxEntries * 0.8) break;
      }
    }
    return false;
  }

  size(): number {
    return this.seen.size;
  }
}

export function isAuthFailureError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /TokenInvalid|DisallowedIntents|4004|Authentication failed|invalid token/i.test(
    msg
  );
}

export function sanitizeWorkerErrorSummary(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? "Erro desconhecido");
  return msg
    .replace(/Bot\s+[A-Za-z0-9._-]+/gi, "Bot [REDIGIDO]")
    .replace(/[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/g, "[TOKEN_REDIGIDO]")
    .slice(0, 280);
}
