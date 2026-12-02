import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { hmacLgpdVerificationCode } from "@/lib/security/crypto";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { sendTransactionalEmail } from "@/lib/email/resend";
import { dispatchWorkspaceNotification } from "@/lib/notifications/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";

const createRequestSchema = z.object({
  platform: z.enum(["discord", "telegram"]),
  memberIdentifier: z.string().trim().min(2, "Informe seu ID ou @usuário.").max(120),
  contactEmail: z.string().trim().email("Informe um e-mail válido.").toLowerCase(),
  requestType: z.enum(["access", "correction", "deletion", "opposition"]),
  details: z.string().trim().max(1000).optional().default(""),
  challengeAnswer: z.string().trim().min(1),
  challengeExpected: z.string().trim().min(1),
});

const adminUpdateSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["in_progress", "completed", "rejected"]),
  resolutionNotes: z.string().trim().max(500).optional(),
});

export async function POST(request: Request) {
  const ip = extractRequestIp(request) || "unknown";
  const rl = checkRateLimit(`lgpd-req:${ip}`, 5, 10 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Muitas solicitações. Aguarde alguns minutos e tente novamente." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = createRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  if (parsed.data.challengeAnswer !== parsed.data.challengeExpected) {
    return NextResponse.json(
      { error: "Verificação anti-robô incorreta. Tente novamente." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const identifierClean = parsed.data.memberIdentifier.replace(/^@/, "");

  // Tenta localizar a comunidade/workspace pela identidade do membro
  const { data: matchedIdentity } = await admin
    .from("identities")
    .select("community_id, communities(id, workspace_id, name)")
    .eq("platform", parsed.data.platform)
    .or(
      `external_user_id.eq.${identifierClean},username.ilike.${identifierClean}`
    )
    .limit(1)
    .maybeSingle();

  const commRaw = matchedIdentity?.communities as
    | { id: string; workspace_id: string; name: string }
    | Array<{ id: string; workspace_id: string; name: string }>
    | null
    | undefined;
  const comm = Array.isArray(commRaw) ? commRaw[0] : commRaw;

  const requestId = crypto.randomUUID();
  const verificationCode = String(crypto.randomInt(100000, 999999));
  const expiresAtIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  const { data: created, error } = await admin
    .from("data_requests")
    .insert({
      id: requestId,
      workspace_id: comm?.workspace_id ?? null,
      community_id: comm?.id ?? null,
      platform: parsed.data.platform,
      member_identifier: parsed.data.memberIdentifier,
      contact_email: parsed.data.contactEmail,
      request_type: parsed.data.requestType,
      details: parsed.data.details,
      status: "pending_verification",
      verification_code_hash: hmacLgpdVerificationCode(requestId, verificationCode),
      verification_expires_at: expiresAtIso,
      verification_attempts: 0,
    })
    .select("id, due_at")
    .single();

  if (error || !created) {
    return NextResponse.json(
      { error: "Não foi possível registrar a solicitação." },
      { status: 500 }
    );
  }

  await sendTransactionalEmail({
    to: parsed.data.contactEmail,
    subject: "Código de verificação da sua solicitação LGPD",
    title: "Confirme sua identidade",
    paragraphs: [
      `Recebemos seu pedido (${parsed.data.requestType}) referente à conta ${parsed.data.memberIdentifier} no ${parsed.data.platform}.`,
      `Use o código de verificação abaixo para validar seu e-mail antes do atendimento:`,
      `CÓDIGO: ${verificationCode}`,
      `Prazo legal de atendimento: até ${new Date(created.due_at).toLocaleDateString("pt-BR")} (15 dias).`,
    ],
  });

  if (comm?.workspace_id) {
    await dispatchWorkspaceNotification(admin, {
      workspaceId: comm.workspace_id,
      communityId: comm.id,
      type: "data_request",
      severity: "warning",
      title: `Nova solicitação LGPD (${parsed.data.requestType})`,
      body: `Titular "${parsed.data.memberIdentifier}" (${parsed.data.platform}) registrou pedido com prazo até ${new Date(created.due_at).toLocaleDateString("pt-BR")}.`,
      linkHref: ROUTES.configuracoesPrivacidade,
      dedupKey: `lgpd-${created.id}`,
    });
  }

  return NextResponse.json({
    ok: true,
    requestId: created.id,
    dueAt: created.due_at,
  });
}

export async function PATCH(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "privacy:manage"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = adminUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const completedAt =
    parsed.data.status === "completed" || parsed.data.status === "rejected"
      ? new Date().toISOString()
      : null;

  await admin
    .from("data_requests")
    .update({
      status: parsed.data.status,
      resolution_notes: parsed.data.resolutionNotes ?? null,
      completed_at: completedAt,
    })
    .eq("id", parsed.data.id)
    .eq("workspace_id", ctx.workspace.id);

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "lgpd.data_request_updated",
    targetType: "data_request",
    targetId: parsed.data.id,
    metadata: { status: parsed.data.status },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}
