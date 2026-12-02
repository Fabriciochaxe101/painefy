import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  hmacLgpdVerificationCode,
  timingSafeEqualStr,
} from "@/lib/security/crypto";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { extractRequestIp } from "@/lib/audit";

const MAX_VERIFY_ATTEMPTS = 5;

const verifySchema = z.object({
  requestId: z.string().uuid(),
  code: z.string().trim().min(4).max(12),
});

export async function POST(request: Request) {
  const ip = extractRequestIp(request) || "unknown";
  const ipRl = checkRateLimit(`lgpd-verify-ip:${ip}`, 10, 10 * 60 * 1000);
  if (!ipRl.allowed) {
    return NextResponse.json(
      { error: "Muitas tentativas. Aguarde alguns minutos." },
      { status: 429, headers: { "Retry-After": String(ipRl.retryAfterSec) } }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Código inválido." }, { status: 400 });
  }

  const reqRl = checkRateLimit(
    `lgpd-verify-req:${parsed.data.requestId}`,
    6,
    15 * 60 * 1000
  );
  if (!reqRl.allowed) {
    return NextResponse.json(
      { error: "Muitas tentativas para esta solicitação. Aguarde antes de tentar novamente." },
      { status: 429, headers: { "Retry-After": String(reqRl.retryAfterSec) } }
    );
  }

  const admin = createAdminClient();
  const { data: reqRow } = await admin
    .from("data_requests")
    .select(
      "id, verification_code_hash, verification_expires_at, verification_attempts, status"
    )
    .eq("id", parsed.data.requestId)
    .maybeSingle();

  if (!reqRow) {
    return NextResponse.json(
      { error: "Solicitação não encontrada." },
      { status: 404 }
    );
  }

  if (reqRow.status !== "pending_verification" || !reqRow.verification_code_hash) {
    return NextResponse.json(
      { error: "Código inválido ou já utilizado. Registre uma nova solicitação para receber outro código." },
      { status: 400 }
    );
  }

  if (
    !reqRow.verification_expires_at ||
    new Date(String(reqRow.verification_expires_at)).getTime() < Date.now()
  ) {
    await admin
      .from("data_requests")
      .update({ verification_code_hash: null })
      .eq("id", reqRow.id);
    return NextResponse.json(
      { error: "Código expirado (validade de 15 minutos). Solicite um novo código." },
      { status: 400 }
    );
  }

  const currentAttempts = Number(reqRow.verification_attempts ?? 0);
  if (currentAttempts >= MAX_VERIFY_ATTEMPTS) {
    await admin
      .from("data_requests")
      .update({ verification_code_hash: null })
      .eq("id", reqRow.id);
    return NextResponse.json(
      { error: "Limite de 5 tentativas excedido. Solicite um novo código." },
      { status: 429 }
    );
  }

  const providedHmac = hmacLgpdVerificationCode(reqRow.id, parsed.data.code);
  if (!timingSafeEqualStr(providedHmac, String(reqRow.verification_code_hash))) {
    const nextAttempts = currentAttempts + 1;
    await admin
      .from("data_requests")
      .update({
        verification_attempts: nextAttempts,
        ...(nextAttempts >= MAX_VERIFY_ATTEMPTS
          ? { verification_code_hash: null }
          : {}),
      })
      .eq("id", reqRow.id);

    if (nextAttempts >= MAX_VERIFY_ATTEMPTS) {
      return NextResponse.json(
        { error: "Limite de 5 tentativas excedido; este código foi invalidado. Solicite um novo código." },
        { status: 429 }
      );
    }

    return NextResponse.json(
      {
        error: `Código de verificação incorreto (${nextAttempts}/${MAX_VERIFY_ATTEMPTS} tentativas).`,
      },
      { status: 400 }
    );
  }

  // Invalida o código após uso bem-sucedido (uso único)
  await admin
    .from("data_requests")
    .update({
      status: "verified",
      verified_at: new Date().toISOString(),
      verification_code_hash: null,
      verification_expires_at: null,
    })
    .eq("id", reqRow.id);

  return NextResponse.json({ ok: true });
}
