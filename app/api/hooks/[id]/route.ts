import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { decryptSecret, timingSafeEqualStr } from "@/lib/security/crypto";
import { verifyPainefySignature } from "@/lib/flows/http-client";
import { executeInboundHookAction } from "@/lib/hooks/inbound";

const paramsSchema = z.object({ id: z.string().uuid() });

const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 60;
const rateBuckets = new Map<string, number[]>();

function isRateLimited(bucketKey: string): boolean {
  const now = Date.now();
  const timestamps = (rateBuckets.get(bucketKey) ?? []).filter(
    (t) => now - t < RATE_WINDOW_MS
  );
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    rateBuckets.set(bucketKey, timestamps);
    return true;
  }
  timestamps.push(now);
  rateBuckets.set(bucketKey, timestamps);
  return false;
}

function extractToken(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (auth && auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const url = new URL(request.url);
  const qToken = url.searchParams.get("token")?.trim();
  return qToken || null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Hook inválido." }, { status: 400 });
  }

  const hookId = parsedParams.data.id;
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";

  if (isRateLimited(`${ip}:${hookId}`)) {
    return NextResponse.json(
      { error: "Limite de requisições excedido. Tente novamente em 1 minuto." },
      { status: 429 }
    );
  }

  const rawToken = extractToken(request);
  if (!rawToken) {
    return NextResponse.json({ error: "Token obrigatório." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: hook } = await admin
    .from("inbound_hooks")
    .select("id, workspace_id, token_hash, action, enabled, calls_count")
    .eq("id", hookId)
    .maybeSingle();

  if (!hook) {
    return NextResponse.json({ error: "Hook não encontrado." }, { status: 404 });
  }

  const providedHash = crypto
    .createHash("sha256")
    .update(rawToken)
    .digest("hex");

  if (!timingSafeEqualStr(providedHash, hook.token_hash)) {
    return NextResponse.json({ error: "Token inválido." }, { status: 401 });
  }

  if (!hook.enabled) {
    return NextResponse.json(
      { error: "Este hook de entrada está desativado." },
      { status: 403 }
    );
  }

  let payload: Record<string, unknown> = {};
  const rawText = await request.text();

  const sigHeader = request.headers.get("x-painefy-signature");
  if (sigHeader) {
    const tsHeader = request.headers.get("x-painefy-timestamp");
    const { data: flowSettings } = await admin
      .from("workspace_flow_settings")
      .select("encrypted_signing_secret")
      .eq("workspace_id", hook.workspace_id)
      .maybeSingle();

    const secret = flowSettings?.encrypted_signing_secret
      ? decryptSecret(String(flowSettings.encrypted_signing_secret))
      : "";
    if (!secret || !verifyPainefySignature(secret, tsHeader, rawText, sigHeader)) {
      return NextResponse.json(
        { error: "Assinatura X-Painefy-Signature inválida ou expirada." },
        { status: 401 }
      );
    }
  }

  if (rawText.trim()) {
    try {
      const parsedBody = JSON.parse(rawText);
      payload =
        parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody)
          ? (parsedBody as Record<string, unknown>)
          : { value: parsedBody };
    } catch {
      return NextResponse.json(
        { error: "Corpo da requisição precisa ser JSON válido." },
        { status: 400 }
      );
    }
  }

  const exec = await executeInboundHookAction(admin, hook, payload);
  if (!exec.ok) {
    return NextResponse.json(
      { error: exec.error ?? "Erro ao executar ação." },
      { status: 422 }
    );
  }

  return NextResponse.json({ ok: true, result: exec.result });
}
