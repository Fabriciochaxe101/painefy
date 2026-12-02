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
  "password",
  "apikey",
  "api_key",
  "prompt",
  "userprompt",
  "systemprompt",
]);

export function scrubSensitiveString(raw: string): string {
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

export function scrubSensitiveData(input: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (typeof input === "string") return scrubSensitiveString(input);
  if (Array.isArray(input)) {
    return input.map((v) => scrubSensitiveData(v, depth + 1));
  }
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (BLOCKED_CONTEXT_KEYS.has(k.toLowerCase())) {
        out[k] = "[SCRUBBED]";
      } else {
        out[k] = scrubSensitiveData(v, depth + 1);
      }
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
      authHeader: `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=painefy-lite/1.0`,
    };
  } catch {
    return null;
  }
}

export async function reportError(
  opts: {
    source: "web" | "worker" | "webhook" | "billing" | "cron";
    level?: "warn" | "error" | "fatal";
    workspaceId?: string | null;
    communityId?: string | null;
    message: string;
    error?: unknown;
    context?: Record<string, unknown>;
  },
  admin?: SupabaseClient
): Promise<void> {
  const safeMessage = scrubSensitiveString(opts.message);
  const rawErrDetail =
    opts.error instanceof Error
      ? {
          name: opts.error.name,
          message: scrubSensitiveString(opts.error.message),
          stack: opts.error.stack
            ? scrubSensitiveString(opts.error.stack)
            : undefined,
        }
      : opts.error
        ? { raw: scrubSensitiveString(String(opts.error)) }
        : undefined;

  const safeContext = scrubSensitiveData(opts.context ?? {}) as Record<
    string,
    unknown
  >;

  const structuredPayload = {
    ts: new Date().toISOString(),
    env: process.env.VERCEL_ENV || process.env.NODE_ENV || "development",
    release:
      process.env.SENTRY_RELEASE ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      "local",
    source: opts.source,
    level: opts.level ?? "error",
    message: safeMessage,
    context: safeContext,
    ...(rawErrDetail ? { error: rawErrDetail } : {}),
  };

  console.error(JSON.stringify(structuredPayload));

  if (admin) {
    try {
      await admin.from("system_error_logs").insert({
        source: opts.source,
        level: opts.level ?? "error",
        workspace_id: opts.workspaceId ?? null,
        community_id: opts.communityId ?? null,
        message: safeMessage.slice(0, 500),
        context: {
          ...safeContext,
          ...(rawErrDetail ? { error: rawErrDetail } : {}),
        },
      });
    } catch {
      // Nunca derruba requisição por falha de log
    }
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
        level: opts.level === "warn" ? "warning" : opts.level ?? "error",
        platform: "node",
        environment: structuredPayload.env,
        release: structuredPayload.release,
        logger: opts.source,
        message: { formatted: safeMessage },
        extra: { ...safeContext, error: rawErrDetail },
      }),
    });
  } catch {
    // Falha de envio ao Sentry ignorada silenciosamente
  }
}
