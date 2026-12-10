export interface IdempotencyRecord {
  status: "in_progress" | "completed";
  updatedAtMs: number;
}

/**
 * Proteção em memória contra entregas duplicadas (at-least-once) no consumidor
 * Cloudflare Queues, combinada com verificação de estado durável no Supabase.
 */
export class QueueIdempotencyGuard {
  private readonly records = new Map<string, IdempotencyRecord>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs = 15 * 60_000, maxEntries = 5_000) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  tryAcquire(key: string, nowMs = Date.now()): "acquired" | "in_progress" | "completed" {
    const existing = this.records.get(key);
    if (existing && nowMs - existing.updatedAtMs <= this.ttlMs) {
      return existing.status;
    }

    if (this.records.size >= this.maxEntries) {
      for (const [k, rec] of this.records.entries()) {
        if (nowMs - rec.updatedAtMs > this.ttlMs || this.records.size >= this.maxEntries) {
          this.records.delete(k);
        }
        if (this.records.size < this.maxEntries * 0.8) break;
      }
    }

    this.records.set(key, { status: "in_progress", updatedAtMs: nowMs });
    return "acquired";
  }

  markCompleted(key: string, nowMs = Date.now()): void {
    this.records.set(key, { status: "completed", updatedAtMs: nowMs });
  }

  release(key: string): void {
    const current = this.records.get(key);
    if (current?.status === "in_progress") {
      this.records.delete(key);
    }
  }
}
