import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { extractRequestIp } from "@/lib/audit";
import { sendTransactionalEmail } from "@/lib/email/resend";

const contactSchema = z.object({
  kind: z.enum(["contact", "waitlist"]).default("contact"),
  name: z.string().trim().min(2, "Informe seu nome.").max(120),
  email: z.string().trim().email("Informe um e-mail válido.").toLowerCase(),
  message: z.string().trim().min(4, "Escreva uma mensagem.").max(2000),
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

  try {
    const admin = createAdminClient();
    await admin.from("contact_submissions").insert({
      kind: parsed.data.kind,
      name: parsed.data.name,
      email: parsed.data.email,
      message: parsed.data.message,
    });
  } catch {
    // Caso a migration 0018 ainda não tenha sido aplicada localmente, prossegue com e-mail
  }

  await sendTransactionalEmail({
    to: parsed.data.email,
    subject:
      parsed.data.kind === "waitlist"
        ? "Inscrição confirmada na lista de espera | Painefy"
        : "Recebemos sua mensagem | Painefy",
    title:
      parsed.data.kind === "waitlist"
        ? "Você está na lista de espera"
        : "Mensagem recebida",
    paragraphs: [
      `Olá ${parsed.data.name}, recebemos seu contato com sucesso.`,
      parsed.data.kind === "waitlist"
        ? "Avisaremos por e-mail assim que novos canais como WhatsApp forem liberados."
        : "Nossa equipe responderá em breve no mesmo e-mail informado.",
    ],
  });

  return NextResponse.json({ ok: true });
}
