const BLOCKED_LOG_KEYS = new Set([
  "content",
  "text",
  "message",
  "messagetext",
  "token",
  "bottoken",
  "encrypted_bot_token",
  "encrypted_api_key",
  "secret",
  "authorization",
  "password",
  "apikey",
  "api_key",
  "prompt",
  "userprompt",
  "systemprompt",
]);

export function scrubLogString(raw: string): string {
  return raw
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "[TG_TOKEN_REDACTED]")
    .replace(/\b(?:pk_live|whsec)_[a-zA-Z0-9]+\b/g, "[KEY_REDACTED]")
    .replace(/\$aact_(?:prod|hmlg|sandbox)_[A-Za-z0-9_=-]+/g, "[ASAAS_KEY_REDACTED]")
    .replace(/\bsk-ant-[A-Za-z0-9_-]{8,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]{12,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bBearer\s+[^\s]+/gi, "Bearer [REDACTED]")
    .replace(
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
      "[EMAIL_REDACTED]"
    );
}

export function scrubLogObject(input: unknown, depth = 0): unknown {
  if (depth > 4) return "[TRUNCATED]";
  if (typeof input === "string") {
    const clean = scrubLogString(input);
    return clean.length > 300 ? `${clean.slice(0, 300)}...` : clean;
  }
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => scrubLogObject(item, depth + 1));
  }
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      out[key] = BLOCKED_LOG_KEYS.has(key.toLowerCase())
        ? "[SCRUBBED]"
        : scrubLogObject(value, depth + 1);
    }
    return out;
  }
  return input;
}

export function shouldEmitRealtimeStatusLog(
  status: string,
  verbose = process.env.WORKER_VERBOSE_LOGS === "true"
): boolean {
  if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
    return true;
  }
  return verbose;
}

const DEFAULT_DEDUP_WINDOW_MS = 60_000;

export class WorkerLogDeduplicator {
  private readonly seen = new Map<string, { lastAt: number; suppressed: number }>();
  private readonly windowMs: number;

  constructor(windowMs = DEFAULT_DEDUP_WINDOW_MS) {
    this.windowMs = windowMs;
  }

  consume(key: string, nowMs = Date.now()): { emit: boolean; suppressed: number } {
    const entry = this.seen.get(key);
    if (!entry) {
      this.seen.set(key, { lastAt: nowMs, suppressed: 0 });
      return { emit: true, suppressed: 0 };
    }
    if (nowMs - entry.lastAt < this.windowMs) {
      entry.suppressed += 1;
      return { emit: false, suppressed: entry.suppressed };
    }
    const suppressed = entry.suppressed;
    entry.lastAt = nowMs;
    entry.suppressed = 0;
    return { emit: true, suppressed };
  }

  prune(nowMs = Date.now()): void {
    for (const [k, v] of this.seen.entries()) {
      if (nowMs - v.lastAt > this.windowMs * 5) {
        this.seen.delete(k);
      }
    }
  }
}

const globalDedup = new WorkerLogDeduplicator();

export function logWorker(
  level: "info" | "warn" | "error",
  tag: string,
  message: string,
  meta?: Record<string, unknown>,
  dedupKey?: string
): void {
  if (level === "info" && process.env.WORKER_LOG_LEVEL === "silent") {
    return;
  }

  let suppressed = 0;
  if (dedupKey) {
    const check = globalDedup.consume(`${level}:${tag}:${dedupKey}`);
    if (!check.emit) return;
    suppressed = check.suppressed;
  }

  const line = `[${tag}] ${scrubLogString(message)}`;
  const payload =
    meta || suppressed > 0
      ? scrubLogObject({
          ...(meta ?? {}),
          ...(suppressed > 0 ? { suppressed_duplicates: suppressed } : {}),
        })
      : undefined;

  if (level === "error") {
    if (payload) console.error(line, JSON.stringify(payload));
    else console.error(line);
    return;
  }
  if (level === "warn") {
    if (payload) console.warn(line, JSON.stringify(payload));
    else console.warn(line);
    return;
  }
  if (payload) console.log(line, JSON.stringify(payload));
  else console.log(line);
}
