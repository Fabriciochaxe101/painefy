import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import {
  applySpendingCap,
  canAuthorizeNewOverage,
  clampGraceDays,
  computeMidCycleProration,
  evaluateThreeChoices,
} from "@/lib/billing/overages";
import {
  getSaasBillingProvider,
  getWorkspaceSubscriptionSummary,
  isSaasCheckoutEnabled,
  notifyBillingEmail,
} from "@/lib/billing/saas";
import { invalidateWorkspaceMonitoringCache } from "@/lib/billing/usage";
import { dispatchWorkspaceNotification } from "@/lib/notifications/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { ROUTES } from "@/lib/routes";

const overageActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("preview"),
    requestedBlocks: z.number().int().min(0).max(500).default(1),
  }),
  z.object({
    action: z.literal("update_settings"),
    autoOverageEnabled: z.boolean(),
    monthlySpendingCapCents: z.number().int().min(0).max(10_000_000),
    renewExtraCapacity: z.boolean().default(true),
    graceDays: z.number().int().min(3).max(7).default(5),
    consentConfirmed: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("disable_renewal"),
  }),
  z.object({
    action: z.literal("authorize_blocks"),
    requestedBlocks: z.number().int().min(1).max(200),
    monthlySpendingCapCents: z.number().int().min(0).max(10_000_000).optional(),
    graceDays: z.number().int().min(3).max(7).optional(),
    billingType: z.enum(["PIX", "BOLETO", "CREDIT_CARD"]).default("PIX"),
    billingName: z.string().trim().min(2).max(120).optional(),
    billingTaxId: z.string().trim().min(11).max(18).optional(),
    billingEmail: z.string().trim().email().toLowerCase().optional(),
    consentConfirmed: z.boolean(),
    prorationPolicy: z.enum(["prorated", "full_cycle"]).optional(),
  }),
  z.object({
    action: z.literal("cancel_pending_overage"),
    invoiceId: z.string().uuid(),
  }),
]);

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
      { error: "Apenas proprietários e administradores podem gerenciar excedentes." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = overageActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Parâmetros inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const ip = extractRequestIp(request);
  const data = parsed.data;
  const summary = await getWorkspaceSubscriptionSummary(admin, ctx.workspace.id);

  if (data.action === "preview") {
    const preview = evaluateThreeChoices({
      planId: summary.effectivePlan.id,
      contract: summary.enterpriseContract,
      settings: summary.overage.settings,
      currentMembers: summary.usage.members,
      currentPeriodEnd: summary.subscription.current_period_end,
      requestedBlocks: data.requestedBlocks,
    });
    return NextResponse.json({ preview });
  }

  if (data.action === "disable_renewal") {
    const nowIso = new Date().toISOString();
    await admin.from("workspace_overage_settings").upsert(
      {
        workspace_id: ctx.workspace.id,
        renew_extra_capacity: false,
        auto_overage_enabled: false,
        updated_at: nowIso,
      },
      { onConflict: "workspace_id" }
    );

    await admin.from("workspace_overage_authorizations").insert({
      workspace_id: ctx.workspace.id,
      actor_user_id: ctx.userId,
      plan_id: summary.effectivePlan.id,
      pricing_version: summary.overage.pricingVersion,
      action: "disable_renewal",
      blocks_authorized: summary.overage.settings.approved_extra_blocks,
      block_size_members: summary.overage.limits.overageRule.blockSizeMembers,
      unit_price_cents: summary.overage.limits.overageRule.blockPriceCents,
      total_amount_cents: 0,
      spending_cap_cents: summary.overage.settings.monthly_spending_cap_cents,
      grace_days: summary.overage.settings.grace_days,
      consent_confirmed: true,
    });

    await recordAuditLog(admin, {
      workspaceId: ctx.workspace.id,
      actorId: ctx.userId,
      actorType: "user",
      action: "overage.renewal_disabled",
      targetType: "workspace_overage_settings",
      targetId: ctx.workspace.id,
      ip,
    });

    invalidateWorkspaceMonitoringCache(ctx.workspace.id);
    return NextResponse.json({
      ok: true,
      message:
        "Renovação automática de capacidade adicional desativada. Cobranças já emitidas ou do ciclo vigente continuam preservadas.",
    });
  }

  if (data.action === "update_settings") {
    if (data.autoOverageEnabled && !summary.overage.limits.overageRule.allowed) {
      return NextResponse.json(
        {
          error:
            "Excedentes não estão disponíveis no plano Grátis. Faça upgrade para Criador ou Pro.",
        },
        { status: 400 }
      );
    }
    if (data.autoOverageEnabled && !data.consentConfirmed) {
      return NextResponse.json(
        {
          error:
            "Confirme expressamente a autorização antes de habilitar excedentes automáticos.",
        },
        { status: 400 }
      );
    }
    if (
      data.autoOverageEnabled &&
      data.monthlySpendingCapCents <
        summary.overage.limits.overageRule.blockPriceCents
    ) {
      return NextResponse.json(
        {
          error: `Defina um teto mensal de pelo menos R$ ${(summary.overage.limits.overageRule.blockPriceCents / 100).toFixed(2)} para comportar ao menos 1 bloco adicional.`,
        },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const graceDays = clampGraceDays(data.graceDays);

    await admin.from("workspace_overage_settings").upsert(
      {
        workspace_id: ctx.workspace.id,
        auto_overage_enabled: data.autoOverageEnabled,
        monthly_spending_cap_cents: data.monthlySpendingCapCents,
        renew_extra_capacity: data.renewExtraCapacity,
        grace_days: graceDays,
        pricing_version: summary.overage.pricingVersion,
        ...(data.consentConfirmed
          ? { last_consent_at: nowIso, last_consent_by: ctx.userId }
          : {}),
        updated_at: nowIso,
      },
      { onConflict: "workspace_id" }
    );

    await admin.from("workspace_overage_authorizations").insert({
      workspace_id: ctx.workspace.id,
      actor_user_id: ctx.userId,
      plan_id: summary.effectivePlan.id,
      pricing_version: summary.overage.pricingVersion,
      action: data.autoOverageEnabled ? "enable_overage" : "update_cap",
      blocks_authorized: summary.overage.settings.approved_extra_blocks,
      block_size_members: summary.overage.limits.overageRule.blockSizeMembers,
      unit_price_cents: summary.overage.limits.overageRule.blockPriceCents,
      total_amount_cents: 0,
      spending_cap_cents: data.monthlySpendingCapCents,
      grace_days: graceDays,
      consent_confirmed: Boolean(data.consentConfirmed ?? true),
    });

    await recordAuditLog(admin, {
      workspaceId: ctx.workspace.id,
      actorId: ctx.userId,
      actorType: "user",
      action: "overage.settings_updated",
      targetType: "workspace_overage_settings",
      targetId: ctx.workspace.id,
      metadata: {
        autoOverageEnabled: data.autoOverageEnabled,
        monthlySpendingCapCents: data.monthlySpendingCapCents,
        renewExtraCapacity: data.renewExtraCapacity,
        graceDays,
      },
      ip,
    });

    invalidateWorkspaceMonitoringCache(ctx.workspace.id);
    return NextResponse.json({ ok: true });
  }

  if (data.action === "cancel_pending_overage") {
    const { data: inv } = await admin
      .from("saas_invoices")
      .select("id, workspace_id, status, invoice_kind")
      .eq("id", data.invoiceId)
      .eq("workspace_id", ctx.workspace.id)
      .eq("invoice_kind", "overage")
      .maybeSingle();

    if (!inv || inv.status !== "pending") {
      return NextResponse.json(
        { error: "Fatura de excedente pendente não encontrada." },
        { status: 404 }
      );
    }

    await admin
      .from("saas_invoices")
      .update({ status: "canceled" })
      .eq("id", inv.id)
      .eq("workspace_id", ctx.workspace.id);

    await recordAuditLog(admin, {
      workspaceId: ctx.workspace.id,
      actorId: ctx.userId,
      actorType: "user",
      action: "overage.pending_invoice_canceled",
      targetType: "saas_invoice",
      targetId: inv.id,
      ip,
    });

    invalidateWorkspaceMonitoringCache(ctx.workspace.id);
    return NextResponse.json({ ok: true });
  }

  // action === "authorize_blocks" (Opção B)
  if (!data.consentConfirmed) {
    return NextResponse.json(
      { error: "É obrigatório confirmar a autorização de cobrança antes de contratar blocos adicionais." },
      { status: 400 }
    );
  }

  const { data: pendingInvRows } = await admin
    .from("saas_invoices")
    .select("id, status, idempotency_key, invoice_url, pix_qr_code, amount_cents, due_date, additional_blocks")
    .eq("workspace_id", ctx.workspace.id)
    .eq("invoice_kind", "overage")
    .in("status", ["pending", "overdue"])
    .order("created_at", { ascending: false })
    .limit(1);

  const existingOpenOverage = pendingInvRows?.[0] ?? null;

  const eligibility = canAuthorizeNewOverage({
    planId: summary.effectivePlan.id,
    subscriptionStatus: summary.subscription.status,
    financialState: summary.overage.financialState,
    hasUnpaidOverageInvoice: Boolean(existingOpenOverage),
  });
  if (!eligibility.allowed) {
    return NextResponse.json(
      {
        error: eligibility.reason ?? "Não é possível autorizar novos excedentes neste momento.",
        pendingOverageInvoice: existingOpenOverage,
      },
      { status: 409 }
    );
  }

  const effectiveCapCents =
    data.monthlySpendingCapCents ??
    summary.overage.settings.monthly_spending_cap_cents;
  const alreadyCommittedCents =
    summary.overage.limits.activeExtraBlocks *
    summary.overage.limits.overageRule.blockPriceCents;

  const capCheck =
    effectiveCapCents > 0
      ? applySpendingCap({
          requestedBlocks: data.requestedBlocks,
          unitPriceCents: summary.overage.limits.overageRule.blockPriceCents,
          capCents: effectiveCapCents,
          alreadyCommittedCents,
        })
      : {
          requestedBlocks: data.requestedBlocks,
          allowedBlocks: data.requestedBlocks,
          blockedByCap: false,
          maxAffordableBlocks: data.requestedBlocks,
          unitPriceCents: summary.overage.limits.overageRule.blockPriceCents,
          totalAmountCents:
            data.requestedBlocks *
            summary.overage.limits.overageRule.blockPriceCents,
          capCents: 0,
        };

  if (capCheck.allowedBlocks <= 0) {
    return NextResponse.json(
      {
        error:
          "O teto mensal de gastos não comporta novos blocos adicionais. Aumente o teto antes de contratar.",
      },
      { status: 400 }
    );
  }

  // Calcula valor no servidor (nunca confia em preço enviado pelo frontend)
  const proration = computeMidCycleProration({
    blocks: capCheck.allowedBlocks,
    unitMonthlyCents: summary.overage.limits.overageRule.blockPriceCents,
    currentPeriodEnd: summary.subscription.current_period_end,
    policyOverride: data.prorationPolicy,
  });

  if (!isSaasCheckoutEnabled()) {
    return NextResponse.json(
      {
        error:
          "Cobranças de excedente estão temporariamente desativadas enquanto BILLING_BETA_FREE_ONLY=true.",
        simulation: {
          blocks: capCheck.allowedBlocks,
          amountCents: proration.totalChargeCents,
          prorationPolicy: proration.policy,
          nextCycleRecurringCents: proration.nextCycleRecurringCents,
        },
      },
      { status: 503 }
    );
  }

  const billingName =
    data.billingName || summary.subscription.billing_name || "";
  const billingTaxId =
    data.billingTaxId || summary.subscription.billing_tax_id || "";
  const billingEmail =
    data.billingEmail || summary.subscription.billing_email || "";

  if (!billingName || !billingTaxId || !billingEmail) {
    return NextResponse.json(
      {
        error:
          "Preencha nome/razão social, CPF/CNPJ e e-mail financeiro em Dados de cobrança antes de gerar a fatura.",
      },
      { status: 400 }
    );
  }

  const provider = getSaasBillingProvider();
  if (!provider.createOneTimeCharge) {
    return NextResponse.json(
      {
        error:
          "O provedor de cobrança ativo não suporta cobrança avulsa de excedente. Configure Asaas.",
      },
      { status: 400 }
    );
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const periodStartIso = nowIso;
  const periodEndIso =
    summary.subscription.current_period_end ??
    new Date(nowMs + 30 * 86400_000).toISOString();
  const graceDays = clampGraceDays(
    data.graceDays ??
      summary.enterpriseContract?.grace_days ??
      summary.overage.settings.grace_days
  );
  const graceUntilIso = new Date(nowMs + graceDays * 86400_000).toISOString();
  const dueDateIso = graceUntilIso.slice(0, 10);
  const periodKey = `${new Date(nowMs).getUTCFullYear()}-${String(
    new Date(nowMs).getUTCMonth() + 1
  ).padStart(2, "0")}`;
  const idempotencyKey = `overage:${ctx.workspace.id}:${periodKey}:${summary.overage.limits.activeExtraBlocks + capCheck.allowedBlocks}:${capCheck.allowedBlocks}`;

  const { data: existingIdempotent } = await admin
    .from("saas_invoices")
    .select("*")
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existingIdempotent) {
    return NextResponse.json({
      ok: true,
      idempotent: true,
      invoice: existingIdempotent,
    });
  }

  try {
    const charge = await provider.createOneTimeCharge({
      workspaceId: ctx.workspace.id,
      description: `Painefy Excedente: +${(capCheck.allowedBlocks * summary.overage.limits.overageRule.blockSizeMembers).toLocaleString("pt-BR")} membros (${summary.effectivePlan.name})`,
      amountCents: proration.totalChargeCents,
      dueDate: dueDateIso,
      billingType: data.billingType,
      billingName,
      billingTaxId,
      billingEmail,
      externalReference: idempotencyKey,
    });

    const { data: authRecord } = await admin
      .from("workspace_overage_authorizations")
      .insert({
        workspace_id: ctx.workspace.id,
        actor_user_id: ctx.userId,
        plan_id: summary.effectivePlan.id,
        pricing_version: summary.overage.pricingVersion,
        action: "purchase_blocks",
        blocks_authorized: capCheck.allowedBlocks,
        block_size_members: summary.overage.limits.overageRule.blockSizeMembers,
        unit_price_cents: summary.overage.limits.overageRule.blockPriceCents,
        total_amount_cents: proration.totalChargeCents,
        spending_cap_cents: effectiveCapCents,
        grace_days: graceDays,
        proration_policy: proration.policy,
        billing_period_start: periodStartIso,
        billing_period_end: periodEndIso,
        consent_confirmed: true,
        metadata: {
          billingType: data.billingType,
          idempotencyKey,
          remainingDays: proration.remainingDays,
        },
      })
      .select("id")
      .single();

    const { data: invoice } = await admin
      .from("saas_invoices")
      .insert({
        workspace_id: ctx.workspace.id,
        plan: summary.effectivePlan.id,
        billing_cycle: summary.subscription.billing_cycle,
        billing_type: data.billingType,
        amount_cents: charge.amountCents,
        status: charge.status === "paid" ? "paid" : "pending",
        external_payment_id: charge.externalPaymentId,
        invoice_url: charge.invoiceUrl,
        pix_qr_code: charge.pixQrCode,
        due_date: graceUntilIso,
        paid_at: charge.status === "paid" ? nowIso : null,
        invoice_kind: "overage",
        overage_authorization_id: authRecord?.id ?? null,
        billing_period_start: periodStartIso,
        billing_period_end: periodEndIso,
        pricing_version: summary.overage.pricingVersion,
        additional_blocks: capCheck.allowedBlocks,
        grace_days: graceDays,
        grace_until: graceUntilIso,
        idempotency_key: idempotencyKey,
      })
      .select("*")
      .single();

    await admin.from("workspace_overage_settings").upsert(
      {
        workspace_id: ctx.workspace.id,
        monthly_spending_cap_cents: effectiveCapCents,
        grace_days: graceDays,
        financial_state:
          charge.status === "paid" ? "excedente_autorizado" : "fatura_pendente",
        ...(charge.status === "paid"
          ? {
              approved_extra_blocks:
                summary.overage.limits.activeExtraBlocks + capCheck.allowedBlocks,
            }
          : {}),
        last_consent_at: nowIso,
        last_consent_by: ctx.userId,
        updated_at: nowIso,
      },
      { onConflict: "workspace_id" }
    );

    await dispatchWorkspaceNotification(admin, {
      workspaceId: ctx.workspace.id,
      type: "billing",
      severity: "info",
      title: "Fatura de capacidade adicional gerada",
      body: `Fatura de R$ ${(charge.amountCents / 100).toFixed(2)} para +${capCheck.allowedBlocks} bloco(s) disponível. Prazo de tolerância de ${graceDays} dias.`,
      linkHref: ROUTES.configuracoesPlano,
      dedupKey: `overage-created-${invoice?.id ?? idempotencyKey}`,
    });

    await notifyBillingEmail({
      email: billingEmail,
      subject: "Fatura de capacidade adicional | Painefy",
      title: `Excedente autorizado (${capCheck.allowedBlocks} bloco(s))`,
      paragraphs: [
        `Valor: R$ ${(charge.amountCents / 100).toFixed(2)} (${proration.policy === "prorated" ? `proporcional a ${proration.remainingDays} dia(s)` : "ciclo completo"}).`,
        `Vencimento / tolerância até ${new Date(graceUntilIso).toLocaleDateString("pt-BR")} (${graceDays} dias).`,
      ],
    });

    await recordAuditLog(admin, {
      workspaceId: ctx.workspace.id,
      actorId: ctx.userId,
      actorType: "user",
      action: "overage.blocks_authorized",
      targetType: "saas_invoice",
      targetId: invoice?.id ?? ctx.workspace.id,
      metadata: {
        blocks: capCheck.allowedBlocks,
        amountCents: charge.amountCents,
        prorationPolicy: proration.policy,
        graceDays,
      },
      ip,
    });

    invalidateWorkspaceMonitoringCache(ctx.workspace.id);
    return NextResponse.json({ ok: true, charge, invoice });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Erro ao gerar cobrança de excedente.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
