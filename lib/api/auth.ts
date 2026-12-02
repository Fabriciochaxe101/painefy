import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { timingSafeEqualStr } from "@/lib/security/crypto";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { extractRequestIp } from "@/lib/audit";
import { API_KEY_SCOPES, type ApiKeyScope } from "@/lib/events/constants";

export { API_KEY_SCOPES, type ApiKeyScope };

export interface ApiKeyContext {
  apiKeyId: string;
  workspaceId: string;
  scopes: ApiKeyScope[];
  trusted: boolean;
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export function generateApiKey(): {
  fullKey: string;
  prefix: string;
  keyHash: string;
} {
  const secretPart = crypto.randomBytes(24).toString("hex");
  const fullKey = `pk_live_${secretPart}`;
  const prefix = fullKey.slice(0, 16);
  const keyHash = hashApiKey(fullKey);
  return { fullKey, prefix, keyHash };
}

/**
 * Valida Bearer pk_live_... nas rotas públicas /api/v1/* e /api/mcp.
 * Verifica hash SHA-256 em tempo constante, revogação e escopos exigidos.
 */
export async function requireApiKey(
  request: Request,
  requiredScopes: ApiKeyScope[] = []
): Promise<
  | { ok: true; context: ApiKeyContext }
  | { ok: false; response: NextResponse }
> {
  const ip = extractRequestIp(request) || "unknown";
  const ipRl = checkRateLimit(`api-ip:${ip}`, 120, 60_000);
  if (!ipRl.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Rate limit excedido por IP. Aguarde antes de tentar novamente." },
        { status: 429, headers: { "Retry-After": String(ipRl.retryAfterSec) } }
      ),
    };
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Cabeçalho Authorization: Bearer <api_key> obrigatório." },
        { status: 401 }
      ),
    };
  }

  const rawKey = authHeader.slice(7).trim();
  if (!rawKey.startsWith("pk_live_") || rawKey.length < 24) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Formato de chave de API inválido." },
        { status: 401 }
      ),
    };
  }

  const computedHash = hashApiKey(rawKey);
  const admin = createAdminClient();

  const { data: keyRow, error } = await admin
    .from("api_keys")
    .select("id, workspace_id, key_hash, scopes, trusted, revoked_at")
    .eq("key_hash", computedHash)
    .is("revoked_at", null)
    .maybeSingle();

  if (
    error ||
    !keyRow ||
    !timingSafeEqualStr(computedHash, keyRow.key_hash)
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Chave de API inválida ou revogada." },
        { status: 401 }
      ),
    };
  }

  const keyRl = checkRateLimit(`api-key:${keyRow.id}`, 180, 60_000);
  if (!keyRl.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Limite de requisições por minuto atingido para esta chave de API." },
        { status: 429, headers: { "Retry-After": String(keyRl.retryAfterSec) } }
      ),
    };
  }

  const scopes = (keyRow.scopes ?? []) as ApiKeyScope[];
  const missingScope = requiredScopes.find((s) => !scopes.includes(s));

  if (missingScope) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: `Permissão insuficiente. Escopo necessário: ${missingScope}.`,
        },
        { status: 403 }
      ),
    };
  }

  // Atualiza last_used_at sem bloquear a resposta
  void admin
    .from("api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", keyRow.id);

  return {
    ok: true,
    context: {
      apiKeyId: keyRow.id,
      workspaceId: keyRow.workspace_id,
      scopes,
      trusted: Boolean(keyRow.trusted),
    },
  };
}
