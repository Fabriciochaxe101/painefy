import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import {
  getActiveSaasBillingProviderName,
  getSaasBillingMode,
  getSaasBillingProvider,
  getWorkspaceSubscriptionSummary,
  isSaasCheckoutEnabled,
  notifyBillingEmail,
} from "@/lib/billing/saas";
import { PLANS } from "@/lib/plans";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("subscribe"),
    plan: z.enum(["creator", "pro"]),
    billingCycle: z.enum(["monthly", "yearly"]).default("monthly"),
    billingType: z.enum(["PIX", "BOLETO", "CREDIT_CARD"]).default("PIX"),
    billingName: z.string().trim().min(2).max(120),
    billingTaxId: z.string().trim().min(11).max(18),
    billingEmail: z.string().trim().email().toLowerCase(),
  }),
  z.object({
    action: z.literal("update_billing_info"),
    billingName: z.string().trim().min(2).max(120),
    billingTaxId: z.string().trim().min(11).max(18),
    billingEmail: z.string().trim().email().toLowerCase(),
  }),
  z.object({
    action: z.literal("cancel_pending"),
  }),
]);

const cancelSchema = z.object({
  reason: z.string().trim().min(3, "Informe o motivo do cancelamento.").max(400),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const [summary, { data: invoices }] = await Promise.all([
    getWorkspaceSubscriptionSummary(admin, ctx.workspace.id),
    admin
      .from("saas_invoices")
      .select("*")
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: false })
      .limit(24),
  ]);

  const invoiceList = invoices ?? [];
  const pendingInvoice =
    invoiceList.find(
      (inv) =>
        inv.status === "pending" &&
        (inv.invoice_kind ?? "subscription") === "subscription"
    ) ?? null;
  const pendingOverageInvoice =
    invoiceList.find(
      (inv) =>
        (inv.status === "pending" || inv.status === "overdue") &&
        inv.invoice_kind === "overage"
    ) ?? null;

  return NextResponse.json({
    ...summary,
    invoices: invoiceList,
    pendingInvoice,
    pendingOverageInvoice,
    canManage: ctx.role === "owner" || ctx.role === "admin",
    checkoutEnabled: isSaasCheckoutEnabled(),
    billingMode: getSaasBillingMode(),
    billingProvider: getActiveSaasBillingProviderName(),
  });
}

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "billing:manage"
  );
  if (!allowed) {
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem gerenciar o plano." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  if (body && typeof body === "object" && "action" in body && body.action === "subscribe" && "plan" in body && body.plan === "enterprise") {
    return NextResponse.json(
      {
        error:
          "A contratação do plano Enterprise ocorre por orçamento e aprovação administrativa. Use o fluxo 'Falar com vendas'.",
      },
      { status: 400 }
    );
  }

  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const ip = extractRequestIp(request);
  const data = parsed.data;

  if (data.action === "update_billing_info") {
    await admin
      .from("workspace_subscriptions")
      .upsert({
        workspace_id: ctx.workspace.id,
        billing_name: data.billingName,
        billing_tax_id: data.billingTaxId,
        billing_email: data.billingEmail,
        updated_at: new Date().toISOString(),
      })
      .eq("workspace_id", ctx.workspace.id);

    await recordAuditLog(admin, {
      workspaceId: ctx.workspace.id,
      actorId: ctx.userId,
      actorType: "user",
      action: "billing.info_updated",
      targetType: "workspace_subscription",
      targetId: ctx.workspace.id,
      ip,
    });

    return NextResponse.json({ ok: true });
  }

  if (data.action === "cancel_pending") {
    const { data: currentSub } = await admin
      .from("workspace_subscriptions")
      .select("plan, status, current_period_end, provider_subscription_id")
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle();

    const hasPaidPeriod =
      currentSub &&
      currentSub.plan !== "free" &&
      currentSub.current_period_end &&
      new Date(currentSub.current_period_end).getTime() > Date.now();

    if (currentSub?.provider_subscription_id && !hasPaidPeriod) {
      try {
        await getSaasBillingProvider().cancelSubscription(
          currentSub.provider_subscription_id
        );
      } catch {
        // Segue cancelando a fatura pendente mesmo se assinatura já estiver encerrada no provedor
      }
    }

    await Promise.all([
      admin
        .from("saas_invoices")
        .update({ status: "canceled" })
        .eq("workspace_id", ctx.workspace.id)
        .eq("invoice_kind", "subscription")
        .eq("status", "pending"),
      !hasPaidPeriod
        ? admin
            .from("workspace_subscriptions")
            .update({
              plan: "free",
              status: "active",
              provider_subscription_id: null,
              updated_at: new Date().toISOString(),
            })
            .eq("workspace_id", ctx.workspace.id)
        : Promise.resolve(),
    ]);

    await recordAuditLog(admin, {
      workspaceId: ctx.workspace.id,
      actorId: ctx.userId,
      actorType: "user",
      action: "billing.pending_canceled",
      targetType: "workspace_subscription",
      targetId: ctx.workspace.id,
      ip,
    });

    return NextResponse.json({ ok: true });
  }

  // Assinatura paga (Asaas: Pix, Boleto ou Cartão)
  // Beta gratuito controlado: bloqueia criação de cobrança enquanto BILLING_BETA_FREE_ONLY=true ou sem ASAAS_SAAS_API_KEY
  if (!isSaasCheckoutEnabled()) {
    return NextResponse.json(
      {
        error:
          "Assinaturas pagas estão temporariamente desativadas durante o beta gratuito controlado.",
      },
      { status: 503 }
    );
  }

  // Sem teste grátis: o plano do workspace NÃO sobe antes da confirmação do pagamento.
  const provider = getSaasBillingProvider();
  try {
    const { data: currentSub } = await admin
      .from("workspace_subscriptions")
      .select("plan, status, current_period_end, provider_subscription_id")
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle();

    // Cancela assinatura pendente anterior no provedor se ainda não havia pagamento confirmado
    const hasActivePaidPeriod =
      currentSub &&
      currentSub.plan !== "free" &&
      currentSub.current_period_end &&
      new Date(currentSub.current_period_end).getTime() > Date.now();

    if (currentSub?.provider_subscription_id && !hasActivePaidPeriod) {
      try {
        await provider.cancelSubscription(currentSub.provider_subscription_id);
      } catch {
        // Ignora caso assinatura anterior já tenha expirado
      }
    }

    await admin
      .from("saas_invoices")
      .update({ status: "canceled" })
      .eq("workspace_id", ctx.workspace.id)
      .eq("invoice_kind", "subscription")
      .eq("status", "pending");

    const charge = await provider.createSubscriptionCharge({
      workspaceId: ctx.workspace.id,
      plan: data.plan,
      billingCycle: data.billingCycle,
      billingType: data.billingType,
      billingName: data.billingName,
      billingTaxId: data.billingTaxId,
      billingEmail: data.billingEmail,
    });

    const periodEnd = new Date(
      Date.now() + (data.billingCycle === "yearly" ? 365 : 30) * 86400_000
    ).toISOString();
    const nowIso = new Date().toISOString();

    if (charge.status === "paid") {
      if (
        hasActivePaidPeriod &&
        currentSub?.provider_subscription_id &&
        charge.providerSubscriptionId &&
        currentSub.provider_subscription_id !== charge.providerSubscriptionId
      ) {
        try {
          await provider.cancelSubscription(currentSub.provider_subscription_id);
        } catch {
          // Segue ativando nova assinatura mesmo se antiga já tiver encerrado
        }
      }

      await admin.from("workspace_subscriptions").upsert({
        workspace_id: ctx.workspace.id,
        plan: data.plan,
        status: "active",
        billing_cycle: data.billingCycle,
        provider: provider.name,
        provider_customer_id: charge.providerCustomerId,
        provider_subscription_id: charge.providerSubscriptionId,
        billing_name: data.billingName,
        billing_tax_id: data.billingTaxId,
        billing_email: data.billingEmail,
        current_period_end: periodEnd,
        grace_until: null,
        cancel_reason: null,
        canceled_at: null,
        updated_at: nowIso,
      });
    } else {
      // Mantém o plano atual e a assinatura ativa anterior (em caso de upgrade pendente)
      // até o webhook confirmar o pagamento da nova fatura.
      await admin.from("workspace_subscriptions").upsert({
        workspace_id: ctx.workspace.id,
        plan: hasActivePaidPeriod ? currentSub.plan : "free",
        status: hasActivePaidPeriod ? currentSub.status : "active",
        billing_cycle: data.billingCycle,
        provider: provider.name,
        provider_customer_id: charge.providerCustomerId,
        provider_subscription_id: hasActivePaidPeriod
          ? currentSub.provider_subscription_id
          : charge.providerSubscriptionId,
        billing_name: data.billingName,
        billing_tax_id: data.billingTaxId,
        billing_email: data.billingEmail,
        updated_at: nowIso,
      });
    }

    const { data: invoice } = await admin
      .from("saas_invoices")
      .insert({
        workspace_id: ctx.workspace.id,
        plan: data.plan,
        billing_cycle: data.billingCycle,
        billing_type: data.billingType,
        amount_cents: charge.amountCents,
        status: charge.status === "paid" ? "paid" : "pending",
        external_payment_id: charge.externalPaymentId,
        invoice_url: charge.invoiceUrl,
        pix_qr_code: charge.pixQrCode,
        due_date: charge.dueDate,
        paid_at: charge.status === "paid" ? nowIso : null,
      })
      .select("*")
      .single();

    await notifyBillingEmail({
      email: data.billingEmail,
      subject: `Fatura Painefy: Plano ${PLANS[data.plan].name}`,
      title:
        charge.status === "paid"
          ? `Assinatura ${PLANS[data.plan].name} ativada`
          : `Fatura gerada para o plano ${PLANS[data.plan].name}`,
      paragraphs: [
        `Valor: R$ ${(charge.amountCents / 100).toFixed(2)} (${data.billingType}).`,
        charge.status === "paid"
          ? `Seu plano ${PLANS[data.plan].name} já está ativo com os novos limites liberados.`
          : "Seu workspace permanece no plano Grátis até a confirmação automática do pagamento.",
        charge.invoiceUrl
          ? `Acesse sua fatura: ${charge.invoiceUrl}`
          : "Você pode acompanhar os detalhes no painel em Configurações → Plano.",
      ],
    });

    await recordAuditLog(admin, {
      workspaceId: ctx.workspace.id,
      actorId: ctx.userId,
      actorType: "user",
      action: "billing.subscription_created",
      targetType: "workspace_subscription",
      targetId: ctx.workspace.id,
      metadata: {
        plan: data.plan,
        billingCycle: data.billingCycle,
        billingType: data.billingType,
        chargeStatus: charge.status,
      },
      ip,
    });

    return NextResponse.json({ ok: true, charge, invoice });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Não foi possível gerar cobrança.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "billing:manage"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = cancelSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Motivo obrigatório." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: sub } = await admin
    .from("workspace_subscriptions")
    .select("plan, current_period_end, provider_subscription_id")
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (sub?.provider_subscription_id) {
    try {
      await getSaasBillingProvider().cancelSubscription(
        sub.provider_subscription_id
      );
    } catch {
      // Prossegue com cancelamento local mesmo se provedor já tiver encerrado
    }
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const hasRemainingPaidPeriod =
    sub &&
    sub.plan !== "free" &&
    sub.current_period_end &&
    new Date(sub.current_period_end).getTime() > nowMs;

  await Promise.all([
    admin
      .from("saas_invoices")
      .update({ status: "canceled" })
      .eq("workspace_id", ctx.workspace.id)
      .eq("invoice_kind", "subscription")
      .eq("status", "pending"),
    admin
      .from("workspace_overage_settings")
      .update({
        auto_overage_enabled: false,
        renew_extra_capacity: false,
        updated_at: nowIso,
      })
      .eq("workspace_id", ctx.workspace.id),
    admin
      .from("workspace_subscriptions")
      .update({
        plan: hasRemainingPaidPeriod ? sub.plan : "free",
        status: "canceled",
        cancel_reason: parsed.data.reason,
        canceled_at: nowIso,
        updated_at: nowIso,
      })
      .eq("workspace_id", ctx.workspace.id),
  ]);

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "billing.subscription_canceled",
    targetType: "workspace_subscription",
    targetId: ctx.workspace.id,
    metadata: {
      reason: parsed.data.reason,
      activeUntil: hasRemainingPaidPeriod ? sub.current_period_end : null,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({
    ok: true,
    activeUntil: hasRemainingPaidPeriod ? sub.current_period_end : null,
  });
}
