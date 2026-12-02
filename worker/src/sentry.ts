import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

const BLOCKED_CONTEXT_KEYS = new Set([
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
  "apikey",
  "api_key",
  "prompt",
  "userprompt",
  "systemprompt",
]);

function scrubStr(raw: string): string {
  return raw
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "[TG_TOKEN_REDACTED]")
    .replace(/\b(?:pk_live|whsec)_[a-zA-Z0-9]+\b/g, "[KEY_REDACTED]")
    .replace(/\bsk-ant-[A-Za-z0-9_-]{8,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]{12,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bBearer\s+[^\s]+/gi, "Bearer [REDACTED]")
    .replace(
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
      "[EMAIL_REDACTED]"
    );
}

function scrubObj(input: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (typeof input === "string") return scrubStr(input);
  if (Array.isArray(input)) return input.map((v) => scrubObj(v, depth + 1));
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = BLOCKED_CONTEXT_KEYS.has(k.toLowerCase())
        ? "[SCRUBBED]"
        : scrubObj(v, depth + 1);
    }
    return out;
  }
  return input;
}

function parseSentryDsn(dsn: string) {
  try {
    const u = new URL(dsn);
    const publicKey = u.username;
    const projectId = u.pathname.replace(/^\/+/, "");
    if (!publicKey || !projectId) return null;
    return {
      endpoint: `${u.protocol}//${u.host}/api/${projectId}/store/`,
      authHeader: `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=painefy-worker/1.0`,
    };
  } catch {
    return null;
  }
}

export async function reportWorkerError(
  admin: SupabaseClient,
  message: string,
  error?: unknown,
  context?: Record<string, unknown>
): Promise<void> {
  const safeMsg = scrubStr(message);
  const errDetail =
    error instanceof Error
      ? {
          name: error.name,
          message: scrubStr(error.message),
          stack: error.stack ? scrubStr(error.stack) : undefined,
        }
      : error
        ? { raw: scrubStr(String(error)) }
        : undefined;

  const safeCtx = scrubObj(context ?? {}) as Record<string, unknown>;

  const logObj = {
    ts: new Date().toISOString(),
    source: "worker",
    level: "error",
    env: process.env.NODE_ENV || "development",
    release: process.env.SENTRY_RELEASE || "worker-local",
    message: safeMsg,
    context: safeCtx,
    ...(errDetail ? { error: errDetail } : {}),
  };

  console.error(JSON.stringify(logObj));

  try {
    await admin.from("system_error_logs").insert({
      source: "worker",
      level: "error",
      message: safeMsg.slice(0, 500),
      context: { ...safeCtx, ...(errDetail ? { error: errDetail } : {}) },
    });
  } catch {
    // Ignora caso tabela ainda não exista
  }

  const dsn = process.env.SENTRY_DSN?.trim();
  const parsed = dsn ? parseSentryDsn(dsn) : null;
  if (!parsed) return;

  try {
    await fetch(parsed.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sentry-Auth": parsed.authHeader,
      },
      body: JSON.stringify({
        event_id: crypto.randomBytes(16).toString("hex"),
        timestamp: Math.floor(Date.now() / 1000),
        level: "error",
        platform: "node",
        environment: logObj.env,
        release: logObj.release,
        logger: "worker",
        message: { formatted: safeMsg },
        extra: { ...safeCtx, error: errDetail },
      }),
    });
  } catch {
    // Ignora erro de envio ao Sentry
  }
}
