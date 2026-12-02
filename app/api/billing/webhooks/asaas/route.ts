import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { timingSafeEqualStr } from "@/lib/security/crypto";
import {
  getSaasBillingProvider,
  notifyBillingEmail,
} from "@/lib/billing/saas";
import { evaluateSaasWebhookAction } from "@/lib/billing/logic";
import { dispatchWorkspaceNotification } from "@/lib/notifications/server";
import { ROUTES } from "@/lib/routes";

export async function POST(request: Request) {
  const expectedToken = process.env.ASAAS_SAAS_WEBHOOK_TOKEN?.trim();
  const providedToken = request.headers.get("asaas-access-token")?.trim() || "";

  if (!expectedToken || !timingSafeEqualStr(providedToken, expectedToken)) {
    return NextResponse.json({ error: "Assinatura inválida." }, { status: 401 });
  }

  const payload = (await request.json().catch(() => null)) as {
    event?: string;
    payment?: {
      id?: string;
      subscription?: string;
      externalReference?: string;
      status?: string;
    };
  } | null;

  const paymentId = payload?.payment?.id;
  if (!paymentId) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const admin = createAdminClient();
  const { data: invoice } = await admin
    .from("saas_invoices")
    .select("*")
    .eq("external_payment_id", paymentId)
    .maybeSingle();

  if (!invoice) {
    return NextResponse.json({ ok: true, unmatched: true });
  }

  // Reconsulta obrigatória na API oficial do provedor antes de liberar/alterar plano
  const provider = getSaasBillingProvider();
  const verified = await provider.verifyPayment(paymentId);

  const { data: sub } = await admin
    .from("workspace_subscriptions")
    .select("billing_email, billing_cycle")
    .eq("workspace_id", invoice.workspace_id)
    .maybeSingle();

  const decision = evaluateSaasWebhookAction({
    verifiedPaid: verified.paid,
    verifiedStatus: verified.status,
    currentInvoiceStatus: String(invoice.status ?? ""),
    payloadEvent: payload?.event ?? null,
  });

  // Idempotência: se a fatura já estava paga, apenas responde 200
  if (decision === "idempotent_paid") {
    return NextResponse.json({ ok: true, idempotent: true });
  }

  if (decision === "activate_paid") {
    const nowIso = new Date().toISOString();
    const cycleDays = invoice.billing_cycle === "yearly" ? 365 : 30;
    const periodEnd = new Date(
      Date.now() + cycleDays * 24 * 60 * 60 * 1000
    ).toISOString();

    await Promise.all([
      admin
        .from("saas_invoices")
        .update({ status: "paid", paid_at: nowIso })
        .eq("id", invoice.id),
      admin
        .from("workspace_subscriptions")
        .update({
          plan: invoice.plan,
          status: "active",
          grace_until: null,
          cancel_reason: null,
          canceled_at: null,
          current_period_end: periodEnd,
          updated_at: nowIso,
        })
        .eq("workspace_id", invoice.workspace_id),
    ]);

    if (sub?.billing_email) {
      await notifyBillingEmail({
        email: sub.billing_email,
        subject: "Recibo de pagamento confirmado | Painefy",
        title: `Pagamento confirmado (${invoice.plan})`,
        paragraphs: [
          `Confirmamos seu pagamento de R$ ${(verified.amountCents / 100).toFixed(2)}.`,
          `Seu acesso segue ativo até ${new Date(periodEnd).toLocaleDateString("pt-BR")}.`,
        ],
      });
    }

    return NextResponse.json({ ok: true, activated: true });
  }

  if (decision === "mark_overdue") {
    const graceUntil = new Date(
      Date.now() + 3 * 24 * 60 * 60 * 1000
    ).toISOString();

    await Promise.all([
      admin
        .from("saas_invoices")
        .update({ status: "overdue" })
        .eq("id", invoice.id),
      admin
        .from("workspace_subscriptions")
        .update({
          status: "past_due",
          grace_until: graceUntil,
          updated_at: new Date().toISOString(),
        })
        .eq("workspace_id", invoice.workspace_id),
    ]);

    await dispatchWorkspaceNotification(admin, {
      workspaceId: invoice.workspace_id,
      type: "payment_failed",
      severity: "critical",
      title: "Falha no pagamento da assinatura",
      body: `Não conseguimos confirmar sua fatura. Você tem 3 dias de tolerância (até ${new Date(graceUntil).toLocaleDateString("pt-BR")}) antes do retorno ao plano Grátis.`,
      linkHref: ROUTES.configuracoesPlano,
      dedupKey: `saas-overdue-${invoice.id}`,
    });

    if (sub?.billing_email) {
      await notifyBillingEmail({
        email: sub.billing_email,
        subject: "Atenção: pagamento pendente | Painefy",
        title: "Não conseguimos confirmar seu pagamento",
        paragraphs: [
          "Sua assinatura entrou no período de tolerância de 3 dias.",
          `Regularize até ${new Date(graceUntil).toLocaleDateString("pt-BR")} para evitar rebaixamento automático ao plano Grátis.`,
        ],
      });
    }
  }

  return NextResponse.json({ ok: true });
}
