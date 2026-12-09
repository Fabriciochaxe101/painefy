import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { invalidateAdminDashboardCache } from "@/lib/admin/cache";
import { sendTransactionalEmail } from "@/lib/email/resend";
import { LEGAL_CONFIG } from "@/lib/legal-config";

const contactSchema = z.object({
  kind: z.enum(["contact", "waitlist", "enterprise_quote"]).default("contact"),
  name: z.string().trim().min(2, "Informe seu nome.").max(120),
  email: z.string().trim().email("Informe um e-mail válido.").toLowerCase(),
  message: z.string().trim().min(4, "Escreva uma mensagem.").max(2000),
  company: z.string().trim().max(120).optional(),
  estimatedMembers: z.number().int().min(1).max(50_000_000).optional(),
  estimatedCommunities: z.number().int().min(1).max(10_000).optional(),
  workspaceId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  const ip = extractRequestIp(request) || "unknown";
  const rl = checkRateLimit(`contact:${ip}`, 6, 10 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Muitas tentativas. Aguarde alguns minutos." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = contactSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const d = parsed.data;
  try {
    const admin = createAdminClient();
    await admin.from("contact_submissions").insert({
      kind: d.kind,
      name: d.name,
      email: d.email,
      message: d.message,
      ...(d.company ? { company: d.company } : {}),
      ...(d.estimatedMembers ? { estimated_members: d.estimatedMembers } : {}),
      ...(d.estimatedCommunities ? { estimated_communities: d.estimatedCommunities } : {}),
      ...(d.workspaceId ? { workspace_id: d.workspaceId } : {}),
    });

    if (d.kind === "enterprise_quote" && d.workspaceId) {
      await recordAuditLog(admin, {
        workspaceId: d.workspaceId,
        actorId: null,
        actorType: "system",
        action: "enterprise.quote_requested",
        targetType: "contact_submission",
        metadata: {
          company: d.company ?? null,
          estimatedMembers: d.estimatedMembers ?? null,
          estimatedCommunities: d.estimatedCommunities ?? null,
        },
        ip,
      });
    }
    invalidateAdminDashboardCache();
  } catch {
    // Caso a migration ainda não tenha sido aplicada no ambiente, prossegue com e-mail
  }

  await sendTransactionalEmail({
    to: d.email,
    subject:
      d.kind === "enterprise_quote"
        ? "Solicitação de proposta Enterprise recebida | Painefy"
        : d.kind === "waitlist"
          ? "Inscrição confirmada na lista de espera | Painefy"
          : "Recebemos sua mensagem | Painefy",
    title:
      d.kind === "enterprise_quote"
        ? "Recebemos sua solicitação Enterprise"
        : d.kind === "waitlist"
          ? "Você está na lista de espera"
          : "Mensagem recebida",
    paragraphs: [
      `Olá ${d.name}, recebemos seu contato com sucesso.`,
      d.kind === "enterprise_quote"
        ? "Nossa equipe comercial/administrativa analisará o escopo da sua operação (a partir de R$ 899/mês sob contrato) e responderá no e-mail informado."
        : d.kind === "waitlist"
          ? "Avisaremos por e-mail assim que novos recursos forem liberados."
          : "Nossa equipe responderá em breve no mesmo e-mail informado.",
    ],
  });

  if (d.kind === "enterprise_quote" && LEGAL_CONFIG.contactEmail) {
    await sendTransactionalEmail({
      to: LEGAL_CONFIG.contactEmail,
      subject: `Nova proposta Enterprise: ${d.company || d.name}`,
      title: "Solicitação de contrato Enterprise",
      paragraphs: [
        `Solicitante: ${d.name} (${d.email})${d.company ? ` · Empresa: ${d.company}` : ""}`,
        `Volume estimado: ${d.estimatedMembers ?? "Não informado"} membros · ${d.estimatedCommunities ?? "Não informado"} comunidades.`,
        `Mensagem: ${d.message}`,
      ],
    });
  }

  return NextResponse.json({ ok: true });
}
