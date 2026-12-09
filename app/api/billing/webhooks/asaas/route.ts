import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { timingSafeEqualStr } from "@/lib/security/crypto";
import {
  getSaasBillingProvider,
  notifyBillingEmail,
} from "@/lib/billing/saas";
import {
  computeRenewedPeriodEnd,
  evaluateSaasWebhookAction,
} from "@/lib/billing/logic";
import {
  clampGraceDays,
  evaluateOverageWebhookAction,
} from "@/lib/billing/overages";
import { confirmOverageInvoicePayment } from "@/lib/billing/overage-lifecycle";
import { invalidateWorkspaceMonitoringCache } from "@/lib/billing/usage";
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

  // Reconsulta obrigatória na API oficial do provedor antes de liberar/alterar plano
  const provider = getSaasBillingProvider();
  const verified = await provider.verifyPayment(paymentId);

  const admin = createAdminClient();
  let { data: invoice } = await admin
    .from("saas_invoices")
    .select("*")
    .eq("external_payment_id", paymentId)
    .maybeSingle();

  // Renovação recorrente do Asaas: cria fatura recorrente associada à assinatura ativa
  if (!invoice) {
    const subscriptionId =
      verified.subscriptionId ?? payload?.payment?.subscription ?? null;
    if (!subscriptionId) {
      return NextResponse.json({ ok: true, unmatched: true });
    }

    const { data: matchedSub } = await admin
      .from("workspace_subscriptions")
      .select(
        "workspace_id, plan, billing_cycle, provider_subscription_id"
      )
      .eq("provider_subscription_id", subscriptionId)
      .maybeSingle();

    if (
      !matchedSub ||
      matchedSub.plan === "free" ||
      (verified.externalReference &&
        verified.externalReference !== matchedSub.workspace_id)
    ) {
      return NextResponse.json({ ok: true, unmatched: true });
    }

    const { data: insertedInvoice } = await admin
      .from("saas_invoices")
      .upsert(
        {
          workspace_id: matchedSub.workspace_id,
          plan: matchedSub.plan,
          billing_cycle: matchedSub.billing_cycle ?? "monthly",
          billing_type: verified.billingType ?? "PIX",
          amount_cents: Math.max(0, verified.amountCents),
          status: "pending",
          external_payment_id: paymentId,
          invoice_url: verified.invoiceUrl ?? null,
          due_date: verified.dueDate ?? new Date().toISOString().slice(0, 10),
        },
        { onConflict: "external_payment_id" }
      )
      .select("*")
      .maybeSingle();

    invoice = insertedInvoice;
    if (!invoice) {
      return NextResponse.json({ ok: true, unmatched: true });
    }
  }

  const { data: sub } = await admin
    .from("workspace_subscriptions")
    .select(
      "billing_email, billing_cycle, plan, current_period_end, provider_subscription_id"
    )
    .eq("workspace_id", invoice.workspace_id)
    .maybeSingle();

  // Fatura específica de capacidade adicional (excedente) não altera a assinatura base
  if (invoice.invoice_kind === "overage") {
    const overageDecision = evaluateOverageWebhookAction({
      verifiedPaid: verified.paid,
      verifiedStatus: verified.status,
      currentInvoiceStatus: String(invoice.status ?? ""),
      payloadEvent: payload?.event ?? null,
    });

    if (overageDecision === "idempotent_paid") {
      return NextResponse.json({ ok: true, idempotent: true, kind: "overage" });
    }

    if (overageDecision === "activate_overage_paid") {
      const outcome = await confirmOverageInvoicePayment(
        admin,
        invoice,
        verified.amountCents
      );
      return NextResponse.json({
        ok: true,
        kind: "overage",
        activated: true,
        restored: outcome.restored,
      });
    }

    if (overageDecision === "mark_overage_overdue") {
      const graceDays = clampGraceDays(invoice.grace_days);
      const graceUntil =
        invoice.grace_until ??
        new Date(Date.now() + graceDays * 86400_000).toISOString();

      await Promise.all([
        admin
          .from("saas_invoices")
          .update({ status: "overdue", grace_until: graceUntil })
          .eq("id", invoice.id),
        admin
          .from("workspace_overage_settings")
          .update({
            financial_state: "em_tolerancia",
            updated_at: new Date().toISOString(),
          })
          .eq("workspace_id", invoice.workspace_id),
      ]);

      await dispatchWorkspaceNotification(admin, {
        workspaceId: invoice.workspace_id,
        type: "payment_failed",
        severity: "warning",
        title: "Fatura de excedente em tolerância",
        body: `Não confirmamos sua fatura de capacidade adicional. Você tem ${graceDays} dia(s) de tolerância (até ${new Date(graceUntil).toLocaleDateString("pt-BR")}) antes da suspensão apenas dos blocos extras.`,
        linkHref: ROUTES.configuracoesPlano,
        dedupKey: `overage-overdue-${invoice.id}`,
      });

      return NextResponse.json({ ok: true, kind: "overage", overdue: true });
    }

    if (overageDecision === "mark_overage_refunded") {
      const blocksToRevoke = Math.max(0, Number(invoice.additional_blocks ?? 0));
      const { data: ovSettings } = await admin
        .from("workspace_overage_settings")
        .select("approved_extra_blocks")
        .eq("workspace_id", invoice.workspace_id)
        .maybeSingle();

      const nextBlocks = Math.max(
        0,
        Number(ovSettings?.approved_extra_blocks ?? 0) - blocksToRevoke
      );

      await Promise.all([
        admin
          .from("saas_invoices")
          .update({ status: "refunded", suspended_at: new Date().toISOString() })
          .eq("id", invoice.id),
        admin
          .from("workspace_overage_settings")
          .update({
            approved_extra_blocks: nextBlocks,
            financial_state: nextBlocks === 0 ? "excedente_suspenso" : "excedente_autorizado",
            updated_at: new Date().toISOString(),
          })
          .eq("workspace_id", invoice.workspace_id),
      ]);

      invalidateWorkspaceMonitoringCache(invoice.workspace_id);
      return NextResponse.json({ ok: true, kind: "overage", refunded: true });
    }

    return NextResponse.json({ ok: true, kind: "overage" });
  }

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
    const periodEnd = computeRenewedPeriodEnd({
      currentPlan: String(sub?.plan ?? "free"),
      targetPlan: String(invoice.plan),
      currentPeriodEnd: sub?.current_period_end ?? null,
      cycleDays,
    });

    // Em upgrade/troca de assinatura paga via PIX/Boleto, encerra a assinatura antiga no provedor
    const previousSubId = sub?.provider_subscription_id ?? null;
    const confirmedSubId =
      verified.subscriptionId ?? payload?.payment?.subscription ?? null;
    if (
      previousSubId &&
      confirmedSubId &&
      previousSubId !== confirmedSubId
    ) {
      try {
        await provider.cancelSubscription(previousSubId);
      } catch {
        // Ignora caso assinatura anterior já tenha expirado no Asaas
      }
    }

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
          billing_cycle: invoice.billing_cycle,
          ...(confirmedSubId ? { provider_subscription_id: confirmedSubId } : {}),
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

  if (decision === "mark_refunded") {
    const nowIso = new Date().toISOString();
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
          current_period_end: null,
          grace_until: null,
          canceled_at: nowIso,
          cancel_reason: "Pagamento estornado ou contestado",
          updated_at: nowIso,
        })
        .eq("workspace_id", invoice.workspace_id),
    ]);

    await dispatchWorkspaceNotification(admin, {
      workspaceId: invoice.workspace_id,
      type: "billing",
      severity: "warning",
      title: "Assinatura estornada",
      body: "Identificamos estorno/contestação de pagamento e o workspace retornou ao plano Grátis.",
      linkHref: ROUTES.configuracoesPlano,
      dedupKey: `saas-refunded-${invoice.id}`,
    });
  }

  return NextResponse.json({ ok: true });
}
