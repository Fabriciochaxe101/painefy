import crypto from "node:crypto";

function timingSafeEqualHexOrStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const DEFAULT_SYNCPAY_BASE_URL = "https://api.syncpayments.com.br";
const TOKEN_REFRESH_MARGIN_MS = 60_000;
const WEBHOOK_REPLAY_WINDOW_SEC = 300;

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

const tokenCache = new Map<string, CachedToken>();

export function clearSyncPayTokenCache() {
  tokenCache.clear();
}

export function getSyncPayBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.SYNCPAY_BASE_URL?.trim();
  return (custom || DEFAULT_SYNCPAY_BASE_URL).replace(/\/+$/, "");
}

export function digitsOnly(value: string): string {
  return value.replace(/\D+/g, "");
}

export interface SyncPayWebhookVerification {
  valid: boolean;
  scheme: "hmac_v1" | "bearer" | "missing_secret" | "invalid";
}

/**
 * Valida entregas de webhook da SyncPay suportando os dois formatos oficiais:
 * 1) Contrato V2 (`transaction.*`): header `X-SyncPay-Signature: t=<unix>,v1=<hex>`
 *    assinando `{t}.{rawBody}` com HMAC-SHA256 e janela anti-replay de 5 minutos.
 * 2) Contrato Cash-in (`cashin.*`): header `Authorization: Bearer <token>`.
 */
export function verifySyncPayWebhookRequest(opts: {
  rawBody: string;
  signatureHeader: string | null;
  authorizationHeader: string | null;
  secret: string | undefined;
  nowUnixSec?: number;
}): SyncPayWebhookVerification {
  const secret = opts.secret?.trim();
  if (!secret) {
    return { valid: false, scheme: "missing_secret" };
  }

  const sigHeader = opts.signatureHeader?.trim() || "";
  if (sigHeader) {
    const parts = new Map<string, string>();
    for (const part of sigHeader.split(",")) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      parts.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }

    const timestampStr = parts.get("t");
    const v1 = parts.get("v1");
    if (timestampStr && v1) {
      const ts = Number(timestampStr);
      const now = opts.nowUnixSec ?? Math.floor(Date.now() / 1000);
      if (
        Number.isFinite(ts) &&
        Math.abs(now - ts) <= WEBHOOK_REPLAY_WINDOW_SEC
      ) {
        const expected = crypto
          .createHmac("sha256", secret)
          .update(`${ts}.${opts.rawBody}`)
          .digest("hex");
        if (timingSafeEqualHexOrStr(v1.toLowerCase(), expected.toLowerCase())) {
          return { valid: true, scheme: "hmac_v1" };
        }
      }
      return { valid: false, scheme: "invalid" };
    }
  }

  const authHeader = opts.authorizationHeader?.trim() || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token && timingSafeEqualHexOrStr(token, secret)) {
      return { valid: true, scheme: "bearer" };
    }
  }

  return { valid: false, scheme: "invalid" };
}

export async function getSyncPayAccessToken(opts?: {
  clientId?: string;
  clientSecret?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const clientId = opts?.clientId ?? process.env.SYNCPAY_CLIENT_ID?.trim() ?? "";
  const clientSecret =
    opts?.clientSecret ?? process.env.SYNCPAY_CLIENT_SECRET?.trim() ?? "";
  const baseUrl = (opts?.baseUrl ?? getSyncPayBaseUrl()).replace(/\/+$/, "");
  const fetchFn = opts?.fetchImpl ?? fetch;

  if (!clientId || !clientSecret) {
    throw new Error(
      "SYNCPAY_CLIENT_ID e SYNCPAY_CLIENT_SECRET são obrigatórios no servidor."
    );
  }

  const cacheKey = `${baseUrl}:${clientId}`;
  const now = Date.now();
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - TOKEN_REFRESH_MARGIN_MS > now) {
    return cached.accessToken;
  }

  const res = await fetchFn(`${baseUrl}/api/partner/v1/auth-token`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    expires_at?: string;
    message?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    const msg =
      data.error_description || data.message || `HTTP ${res.status}`;
    throw new Error(`SyncPay auth erro: ${msg}`);
  }

  const parsedExpiresAt = data.expires_at ? Date.parse(data.expires_at) : NaN;
  const expiresAtMs = Number.isFinite(parsedExpiresAt)
    ? parsedExpiresAt
    : now + Math.max(60, Number(data.expires_in ?? 3600)) * 1000;

  tokenCache.set(cacheKey, {
    accessToken: data.access_token,
    expiresAtMs,
  });

  return data.access_token;
}

export function extractSyncPayReferenceId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;

  if (p.transaction && typeof p.transaction === "object") {
    const ref = (p.transaction as Record<string, unknown>).reference_id;
    if (typeof ref === "string" && ref.trim()) return ref.trim();
  }
  if (p.data && typeof p.data === "object") {
    const d = p.data as Record<string, unknown>;
    if (typeof d.identifier === "string" && d.identifier.trim()) {
      return d.identifier.trim();
    }
    if (typeof d.reference_id === "string" && d.reference_id.trim()) {
      return d.reference_id.trim();
    }
    if (typeof d.id === "string" && d.id.trim()) {
      return d.id.trim();
    }
  }
  if (typeof p.id === "string" && p.id.trim()) {
    return p.id.trim();
  }
  if (typeof p.identifier === "string" && p.identifier.trim()) {
    return p.identifier.trim();
  }
  return null;
}

export function isSyncPayPaidStatus(status: string | null | undefined): boolean {
  const s = String(status ?? "").trim().toLowerCase();
  return s === "completed" || s === "paid";
}

export function isSyncPayFailedStatus(status: string | null | undefined): boolean {
  const s = String(status ?? "").trim().toLowerCase();
  return (
    s === "failed" ||
    s === "refused" ||
    s === "three_ds_failed" ||
    s === "refunded" ||
    s === "chargeback"
  );
}
