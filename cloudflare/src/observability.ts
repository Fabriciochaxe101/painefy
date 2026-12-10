const REDACTED_KEYS = new Set([
  "token",
  "bottoken",
  "encrypted_bot_token",
  "encrypted_secret",
  "encrypted_api_key",
  "secret",
  "authorization",
  "apikey",
  "api_key",
  "password",
  "content",
  "text",
  "message",
]);

export function scrubEdgeString(raw: string): string {
  return raw
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "[TG_TOKEN_REDACTED]")
    .replace(/\$aact_(?:prod|hmlg|sandbox)_[A-Za-z0-9_=-]+/g, "[ASAAS_KEY_REDACTED]")
    .replace(/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{8,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bBearer\s+[^\s]+/gi, "Bearer [REDACTED]")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[EMAIL_REDACTED]");
}

export function scrubEdgeMeta(input: unknown, depth = 0): unknown {
  if (depth > 4) return "[TRUNCATED]";
  if (typeof input === "string") return scrubEdgeString(input).slice(0, 300);
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => scrubEdgeMeta(item, depth + 1));
  }
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = REDACTED_KEYS.has(k.toLowerCase())
        ? "[SCRUBBED]"
        : scrubEdgeMeta(v, depth + 1);
    }
    return out;
  }
  return input;
}

export interface EdgeQueueMetricsSnapshot {
  published: number;
  publishFailed: number;
  processed: number;
  succeeded: number;
  retried: number;
  failedPermanent: number;
  dlqCount: number;
  duplicateSkipped: number;
  ssrfBlocked: number;
  rateLimited: number;
  supabaseOps: number;
  avgProcessingMs: number;
}

export class EdgeQueueMetrics {
  published = 0;
  publishFailed = 0;
  processed = 0;
  succeeded = 0;
  retried = 0;
  failedPermanent = 0;
  dlqCount = 0;
  duplicateSkipped = 0;
  ssrfBlocked = 0;
  rateLimited = 0;
  supabaseOps = 0;
  totalDurationMs = 0;

  recordProcessingDuration(ms: number): void {
    this.totalDurationMs += Math.max(0, ms);
  }

  getSnapshot(): EdgeQueueMetricsSnapshot {
    return {
      published: this.published,
      publishFailed: this.publishFailed,
      processed: this.processed,
      succeeded: this.succeeded,
      retried: this.retried,
      failedPermanent: this.failedPermanent,
      dlqCount: this.dlqCount,
      duplicateSkipped: this.duplicateSkipped,
      ssrfBlocked: this.ssrfBlocked,
      rateLimited: this.rateLimited,
      supabaseOps: this.supabaseOps,
      avgProcessingMs:
        this.processed > 0
          ? Math.round((this.totalDurationMs / this.processed) * 100) / 100
          : 0,
    };
  }
}

export function logEdge(
  level: "info" | "warn" | "error",
  event: string,
  meta?: Record<string, unknown>
): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    service: "painefy-cloudflare-queues",
    level,
    event: scrubEdgeString(event),
    ...(meta ? { meta: scrubEdgeMeta(meta) } : {}),
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
