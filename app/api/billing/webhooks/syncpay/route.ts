import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { evaluateSaasWebhookAction } from "@/lib/billing/logic";
import {
  SyncPaySaasBillingProvider,
  notifyBillingEmail,
} from "@/lib/billing/saas";
import {
  extractSyncPayReferenceId,
  verifySyncPayWebhookRequest,
} from "@/lib/billing/syncpay";
import { recordAuditLog } from "@/lib/audit";
import { dispatchWorkspaceNotification } from "@/lib/notifications/server";
import { ROUTES } from "@/lib/routes";

const PROCESSED_SYNCPAY_EVENTS = new Map<string, number>();

function isDuplicateSyncPayEvent(eventId: string | undefined): boolean {
  if (!eventId) return false;
  const now = Date.now();
  const exp = PROCESSED_SYNCPAY_EVENTS.get(eventId);
  if (exp !== undefined && exp > now) return true;
  PROCESSED_SYNCPAY_EVENTS.set(eventId, now + 10 * 60_000);
  if (PROCESSED_SYNCPAY_EVENTS.size > 2000) {
    for (const [k, v] of PROCESSED_SYNCPAY_EVENTS.entries()) {
      if (v <= now || PROCESSED_SYNCPAY_EVENTS.size > 1500) {
        PROCESSED_SYNCPAY_EVENTS.delete(k);
      }
      if (PROCESSED_SYNCPAY_EVENTS.size <= 1500) break;
    }
  }
  return false;
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const verification = verifySyncPayWebhookRequest({
    rawBody,
    signatureHeader: request.headers.get("x-syncpay-signature"),
    authorizationHeader: request.headers.get("authorization"),
    secret: process.env.SYNCPAY_WEBHOOK_SECRET,
  });

  if (!verification.valid) {
    return NextResponse.json({ error: "Assinatura inválida." }, { status: 401 });
  }

  let payload: Record<string, unknown> | null = null;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  const eventId =
    typeof payload?.event_id === "string" ? payload.event_id : undefined;
  if (isDuplicateSyncPayEvent(eventId)) {
    return NextResponse.json({ ok: true, deduplicated: true });
  }

  const referenceId = extractSyncPayReferenceId(payload);
  if (!referenceId) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const admin = createAdminClient();
  const { data: invoice } = await admin
    .from("saas_invoices")
    .select("*")
    .eq("external_payment_id", referenceId)
    .maybeSingle();

  if (!invoice) {
    return NextResponse.json({ ok: true, unmatched: true });
  }

  // Reconsulta autoritativa única na SyncPay V2 antes de liberar plano
  const provider = new SyncPaySaasBillingProvider();
  const verified = await provider.verifyPayment(referenceId);

  const eventName =
    typeof payload?.event === "string" ? payload.event : null;
  const decision = evaluateSaasWebhookAction({
    verifiedPaid: verified.paid,
    verifiedStatus: verified.status,
    currentInvoiceStatus: String(invoice.status ?? ""),
    payloadEvent: eventName,
  });

  if (decision === "idempotent_paid") {
    return NextResponse.json({ ok: true, idempotent: true });
  }

  const { data: sub } = await admin
    .from("workspace_subscriptions")
    .select("billing_email, billing_cycle")
    .eq("workspace_id", invoice.workspace_id)
    .maybeSingle();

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
          provider: "syncpay",
          grace_until: null,
          cancel_reason: null,
          canceled_at: null,
          current_period_end: periodEnd,
          updated_at: nowIso,
        })
        .eq("workspace_id", invoice.workspace_id),
    ]);

    await recordAuditLog(admin, {
      workspaceId: invoice.workspace_id,
      actorId: null,
      actorType: "system",
      action: "billing.syncpay_paid",
      targetType: "saas_invoice",
      targetId: invoice.id,
      metadata: {
        referenceId,
        plan: invoice.plan,
        amountCents: verified.amountCents || invoice.amount_cents,
      },
    });

    if (sub?.billing_email) {
      await notifyBillingEmail({
        email: sub.billing_email,
        subject: "Recibo de pagamento Pix confirmado | Painefy",
        title: `Pagamento confirmado (${invoice.plan})`,
        paragraphs: [
          `Confirmamos seu pagamento Pix de R$ ${((verified.amountCents || invoice.amount_cents) / 100).toFixed(2)} via SyncPay.`,
          `Seu acesso segue ativo até ${new Date(periodEnd).toLocaleDateString("pt-BR")}.`,
        ],
      });
    }

    return NextResponse.json({ ok: true, activated: true });
  }

  const normalizedStatus = verified.status.toLowerCase();
  if (
    normalizedStatus === "refunded" ||
    normalizedStatus === "chargeback"
  ) {
    await Promise.all([
      admin
        .from("saas_invoices")
        .update({ status: "refunded" })
        .eq("id", invoice.id),
      admin
        .from("workspace_subscriptions")
        .update({
          plan: "free",
          status: "canceled",
          canceled_at: new Date().toISOString(),
          cancel_reason: `syncpay_${normalizedStatus}`,
          updated_at: new Date().toISOString(),
        })
        .eq("workspace_id", invoice.workspace_id),
    ]);

    await dispatchWorkspaceNotification(admin, {
      workspaceId: invoice.workspace_id,
      type: "payment_failed",
      severity: "critical",
      title: "Assinatura encerrada por estorno/contestação",
      body: "Sua assinatura foi retornada ao plano Grátis após estorno ou contestação Pix.",
      linkHref: ROUTES.configuracoesPlano,
      dedupKey: `syncpay-refund-${invoice.id}`,
    });

    return NextResponse.json({ ok: true, refunded: true });
  }

  if (normalizedStatus === "failed" || normalizedStatus === "refused") {
    if (invoice.status === "pending") {
      await admin
        .from("saas_invoices")
        .update({ status: "canceled" })
        .eq("id", invoice.id);
    }
    return NextResponse.json({ ok: true, status: normalizedStatus });
  }

  return NextResponse.json({ ok: true, status: normalizedStatus });
}
