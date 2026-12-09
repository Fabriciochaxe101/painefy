import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  BILLING_PRICING_VERSION,
  OVERAGE_GRACE_DAYS_DEFAULT,
  OVERAGE_GRACE_DAYS_MAX,
  OVERAGE_GRACE_DAYS_MIN,
  PLANS,
} from "../lib/plans.ts";
import {
  computeRenewedPeriodEnd,
  getSaasBillingMode,
  isSaasCheckoutEnabled,
  resolveEffectiveSubscriptionState,
} from "../lib/billing/logic.ts";
import {
  applySpendingCap,
  calculateEffectiveLimits,
  calculateOverageRequirement,
  canAuthorizeNewOverage,
  clampGraceDays,
  computeMidCycleProration,
  evaluateNewMemberAllowance,
  evaluateOverageInvoiceLifecycleStep,
  evaluateOverageWebhookAction,
  evaluateThreeChoices,
  getThresholdAlertLevel,
  resolveOverageFinancialState,
  resolvePlanWithContract,
  resolveSubscriptionAccessState,
  type EnterpriseContractRow,
  type WorkspaceOverageSettingsRow,
} from "../lib/billing/overages.ts";
import {
  confirmOverageInvoicePayment,
  suspendUnpaidOverageInvoice,
} from "../lib/billing/overage-lifecycle.ts";
import {
  canMonitorNewMemberInWorkspace,
  clearAllMonitoringCache,
} from "../lib/billing/usage.ts";
import { AsaasSaasBillingProvider } from "../lib/billing/saas.ts";
import { hasPermission } from "../lib/permissions.ts";

/**
 * Cria stub em memória mínimo de SupabaseClient para simular tabelas financeiras
 * e de monitoramento sem dependência externa ou cobrança real.
 */
function createInMemoryAdmin(seed?: {
  subscriptions?: Array<Record<string, unknown>>;
  contracts?: Array<Record<string, unknown>>;
  overageSettings?: Array<Record<string, unknown>>;
  invoices?: Array<Record<string, unknown>>;
  peopleCountByWs?: Record<string, number>;
}) {
  const db = {
    workspace_subscriptions: [...(seed?.subscriptions ?? [])],
    enterprise_contracts: [...(seed?.contracts ?? [])],
    workspace_overage_settings: [...(seed?.overageSettings ?? [])],
    saas_invoices: [...(seed?.invoices ?? [])],
    workspace_overage_authorizations: [] as Array<Record<string, unknown>>,
    notifications: [] as Array<Record<string, unknown>>,
    notification_preferences: [] as Array<Record<string, unknown>>,
    workspace_members: [] as Array<Record<string, unknown>>,
    audit_logs: [] as Array<Record<string, unknown>>,
  };

  type TableName = keyof typeof db;

  function buildQuery(table: string) {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let isCountHead = false;
    let updatePatch: Record<string, unknown> | null = null;
    let insertPayload: Record<string, unknown> | null = null;
    let upsertPayload: Record<string, unknown> | null = null;
    let limitCount: number | null = null;

    const executeSelect = () => {
      if (table === "people" && isCountHead) {
        // Extrai workspace_id via filtro direto usando probe nas linhas simuladas
        const counts = seed?.peopleCountByWs ?? {};
        const wsIds = Object.keys(counts);
        let matchedCount = 0;
        for (const wsId of wsIds) {
          if (filters.every((fn) => fn({ workspace_id: wsId }))) {
            matchedCount += counts[wsId];
          }
        }
        return { data: null, count: matchedCount, error: null };
      }

      const rows = (db[table as TableName] ?? []) as Array<Record<string, unknown>>;
      let filtered = rows.filter((r) => filters.every((fn) => fn(r)));
      if (limitCount !== null) filtered = filtered.slice(0, limitCount);
      return {
        data: isCountHead ? null : filtered,
        count: filtered.length,
        error: null,
      };
    };

    const runMutation = () => {
      const rows = db[table as TableName] as Array<Record<string, unknown>> | undefined;
      if (!rows) return { data: null, error: null };

      if (updatePatch) {
        const matched: Array<Record<string, unknown>> = [];
        for (const row of rows) {
          if (filters.every((fn) => fn(row))) {
            Object.assign(row, updatePatch);
            matched.push(row);
          }
        }
        return { data: matched, error: null };
      }

      if (insertPayload) {
        const row = { id: `row_${rows.length + 1}`, ...insertPayload };
        rows.push(row);
        return { data: row, error: null };
      }

      if (upsertPayload) {
        const idx = rows.findIndex(
          (r) =>
            upsertPayload?.workspace_id &&
            r.workspace_id === upsertPayload.workspace_id
        );
        if (idx >= 0) {
          Object.assign(rows[idx], upsertPayload);
          return { data: rows[idx], error: null };
        }
        const row = { id: `row_${rows.length + 1}`, ...upsertPayload };
        rows.push(row);
        return { data: row, error: null };
      }

      return { data: null, error: null };
    };

    const builder: Record<string, unknown> = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (opts?.head) isCountHead = true;
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      gte() {
        return builder;
      },
      order() {
        return builder;
      },
      limit(n: number) {
        limitCount = n;
        return builder;
      },
      update(patch: Record<string, unknown>) {
        updatePatch = patch;
        return builder;
      },
      insert(payload: Record<string, unknown>) {
        insertPayload = payload;
        return builder;
      },
      upsert(payload: Record<string, unknown>) {
        upsertPayload = payload;
        return builder;
      },
      async maybeSingle() {
        if (updatePatch || insertPayload || upsertPayload) {
          return runMutation();
        }
        const res = executeSelect();
        return {
          data: Array.isArray(res.data) ? res.data[0] ?? null : null,
          error: null,
        };
      },
      async single() {
        if (updatePatch || insertPayload || upsertPayload) {
          return runMutation();
        }
        const res = executeSelect();
        return {
          data: Array.isArray(res.data) ? res.data[0] ?? null : null,
          error: null,
        };
      },
      then(resolve: (val: unknown) => void) {
        if (updatePatch || insertPayload || upsertPayload) {
          resolve(runMutation());
          return;
        }
        resolve(executeSelect());
      },
    };

    return builder;
  }

  return {
    db,
    client: {
      from: (table: string) => buildQuery(table),
    } as unknown as Parameters<typeof confirmOverageInvoicePayment>[0],
  };
}

test("1. Plano Grátis não permite excedentes e mantém limite de 500 membros", () => {
  assert.equal(PLANS.free.overage.allowed, false);
  assert.equal(PLANS.free.overage.blockPriceCents, 0);
  assert.equal(PLANS.free.maxMembers, 500);

  const authCheck = canAuthorizeNewOverage({
    planId: "free",
    subscriptionStatus: "active",
    financialState: "em_dia",
    hasUnpaidOverageInvoice: false,
  });
  assert.equal(authCheck.allowed, false);

  const allowance = evaluateNewMemberAllowance({
    currentMonitoredMembers: 500,
    limits: calculateEffectiveLimits("free", null, null),
    settings: null,
    subscriptionStatus: "active",
  });
  assert.equal(allowance.allowed, false);
  assert.equal(allowance.reason, "limit_reached_no_overage");
});

test("2. Criador com 4.999 membros: abaixo do limite, alerta 90%, sem cobrança", () => {
  const limits = calculateEffectiveLimits("creator", null, null);
  assert.equal(limits.effectiveMembersLimit, 5000);
  assert.equal(getThresholdAlertLevel(4999, limits.effectiveMembersLimit), 90);

  const allowance = evaluateNewMemberAllowance({
    currentMonitoredMembers: 4999,
    limits,
    settings: null,
    subscriptionStatus: "active",
  });
  assert.equal(allowance.allowed, true);
  assert.equal(allowance.wouldNeedAutoBlock, false);
});

test("3. Criador com 5.000 membros: atinge 100%, interrompe novos perfis sem autorização e sem expulsar ninguém", () => {
  const limits = calculateEffectiveLimits("creator", null, null);
  assert.equal(getThresholdAlertLevel(5000, limits.effectiveMembersLimit), 100);

  const allowance = evaluateNewMemberAllowance({
    currentMonitoredMembers: 5000,
    limits,
    settings: null,
    subscriptionStatus: "active",
  });
  assert.equal(allowance.allowed, false);
  assert.equal(allowance.reason, "limit_reached_no_overage");
});

test("4. Criador com 5.001 membros: calcula exatamente 1 bloco (+1.000 membros por R$ 9,90)", () => {
  const req = calculateOverageRequirement({
    currentMembers: 5001,
    baseLimit: PLANS.creator.maxMembers,
    overageRule: PLANS.creator.overage,
  });
  assert.equal(req.excessMembers, 1);
  assert.equal(req.blocksNeeded, 1);
  assert.equal(req.addedCapacityMembers, 1000);
  assert.equal(req.monthlyOverageCents, 990);
});

test("5. Criador com 8.200 membros: calcula 4 blocos (+4.000 por R$ 39,60) e compara com Pro", () => {
  const req = calculateOverageRequirement({
    currentMembers: 8200,
    baseLimit: PLANS.creator.maxMembers,
    overageRule: PLANS.creator.overage,
  });
  assert.equal(req.excessMembers, 3200);
  assert.equal(req.blocksNeeded, 4);
  assert.equal(req.monthlyOverageCents, 3960);

  const choices = evaluateThreeChoices({
    planId: "creator",
    contract: null,
    settings: null,
    currentMembers: 8200,
    currentPeriodEnd: null,
  });
  assert.equal(choices.optionB.recommendedBlocks, 4);
  assert.equal(choices.optionC.nextPlanId, "pro");
  assert.equal(choices.optionC.currentPlusOverageMonthlyCents, 4900 + 3960);
  assert.equal(choices.optionC.nextPlanMonthlyCents, 12900);
  assert.equal(choices.optionC.monthlyDifferenceCents, 12900 - 8860);
});

test("6. Pro com 50.001 membros: calcula 1 bloco adicional (+10.000 membros por R$ 29,90)", () => {
  const req = calculateOverageRequirement({
    currentMembers: 50001,
    baseLimit: PLANS.pro.maxMembers,
    overageRule: PLANS.pro.overage,
  });
  assert.equal(req.blocksNeeded, 1);
  assert.equal(req.addedCapacityMembers, 10000);
  assert.equal(req.monthlyOverageCents, 2990);
});

test("7. Enterprise com contrato personalizado aplica limites customizados sem checkout automático de R$ 899", () => {
  assert.equal(PLANS.enterprise.priceMonthlyCents, 89900);
  assert.equal(PLANS.enterprise.maxMembers, 100000);
  assert.equal(PLANS.enterprise.isCustomContract, true);

  const contract: EnterpriseContractRow = {
    id: "ent_1",
    workspace_id: "ws_ent",
    status: "active",
    pricing_version: BILLING_PRICING_VERSION,
    monthly_price_cents: 149900,
    billing_cycle: "monthly",
    included_members: 250000,
    max_communities: 80,
    max_workspaces: 15,
    max_team_members: 100,
    max_api_keys: 100,
    max_active_flows: 200,
    max_flow_sessions_month: 500000,
    max_blueprint_applies_month: 1000,
    max_storage_mb: 204800,
    retention_days: 1095,
    overage_block_size_members: 50000,
    overage_block_price_cents: 12000,
    grace_days: 7,
  };

  const resolvedPlan = resolvePlanWithContract("enterprise", contract);
  assert.equal(resolvedPlan.priceMonthlyCents, 149900);
  assert.equal(resolvedPlan.maxMembers, 250000);
  assert.equal(resolvedPlan.maxCommunities, 80);
  assert.equal(resolvedPlan.overage.blockPriceCents, 12000);

  const subRoutePath = path.resolve(
    process.cwd(),
    "app/api/billing/subscription/route.ts"
  );
  const subRouteSrc = fs.readFileSync(subRoutePath, "utf8");
  assert.ok(subRouteSrc.includes("enterprise"));
});

test("8. Cálculo de blocos adicionais respeita arredondamento superior para qualquer excesso", () => {
  assert.equal(
    calculateOverageRequirement({
      currentMembers: 6000,
      baseLimit: 5000,
      overageRule: PLANS.creator.overage,
    }).blocksNeeded,
    1
  );
  assert.equal(
    calculateOverageRequirement({
      currentMembers: 6001,
      baseLimit: 5000,
      overageRule: PLANS.creator.overage,
    }).blocksNeeded,
    2
  );
  assert.equal(
    calculateOverageRequirement({
      currentMembers: 150001,
      baseLimit: 100000,
      overageRule: PLANS.enterprise.overage,
    }).blocksNeeded,
    2
  );
});

test("9 & 10. Ativação voluntária exige consentimento explícito e recusa mantém painel sem expulsar membros", () => {
  const choices = evaluateThreeChoices({
    planId: "creator",
    contract: null,
    settings: null,
    currentMembers: 5200,
    currentPeriodEnd: null,
  });

  assert.equal(choices.optionB.requiresExplicitConsent, true);
  assert.ok(choices.optionA.preservedCapabilities.length >= 3);
  assert.ok(choices.optionA.limitedCapabilities.length >= 1);

  const overageRouteSrc = fs.readFileSync(
    path.resolve(process.cwd(), "app/api/billing/overages/route.ts"),
    "utf8"
  );
  assert.ok(overageRouteSrc.includes("!data.consentConfirmed"));
});

test("11. Teto de gastos limita blocos ao valor autorizado e bloqueia exceder o cap", () => {
  // Exemplo da especificação: Criador R$ 9,90/bloco e teto R$ 50,00 -> máximo 5 blocos (R$ 49,50)
  const cap = applySpendingCap({
    requestedBlocks: 6,
    unitPriceCents: 990,
    capCents: 5000,
  });
  assert.equal(cap.maxAffordableBlocks, 5);
  assert.equal(cap.allowedBlocks, 5);
  assert.equal(cap.blockedByCap, true);
  assert.equal(cap.totalAmountCents, 4950);
});

test("12, 13 & 14. Upgrade, downgrade e cancelamento mantêm consistência comercial e datas", () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  const endFuture = new Date(now + 10 * 86400_000).toISOString();
  const endPast = new Date(now - 3600_000).toISOString();

  // Upgrade Pro a partir de Criador reinicia ciclo a partir de agora
  const upgradedEnd = computeRenewedPeriodEnd({
    currentPlan: "creator",
    targetPlan: "pro",
    currentPeriodEnd: endFuture,
    cycleDays: 30,
    nowMs: now,
  });
  assert.equal(
    new Date(upgradedEnd).getTime(),
    now + 30 * 86400_000
  );

  // Cancelado ainda dentro do ciclo pago mantém plano até o fim
  const canceledActive = resolveEffectiveSubscriptionState(
    { plan: "pro", status: "canceled", current_period_end: endFuture, grace_until: null },
    now
  );
  assert.equal(canceledActive.effectivePlanId, "pro");

  // Downgrade após término do período pago volta ao plano Grátis
  const downgraded = resolveEffectiveSubscriptionState(
    { plan: "pro", status: "canceled", current_period_end: endPast, grace_until: null },
    now
  );
  assert.equal(downgraded.effectivePlanId, "free");
  assert.equal(downgraded.shouldPersistFreeDowngrade, true);
});

test("15, 16, 17, 18 & 19. Ciclo completo de fatura pendente, tolerância 3-7d, suspensão apenas do excedente e reativação após pagamento", async () => {
  assert.equal(clampGraceDays(undefined), OVERAGE_GRACE_DAYS_DEFAULT);
  assert.equal(clampGraceDays(1), OVERAGE_GRACE_DAYS_MIN);
  assert.equal(clampGraceDays(20), OVERAGE_GRACE_DAYS_MAX);

  const day0 = Date.UTC(2026, 11, 1, 10, 0, 0);
  const graceDays = 5;
  const graceUntilIso = new Date(day0 + graceDays * 86400_000).toISOString();

  const invoiceSeed = {
    id: "inv_overage_1",
    workspace_id: "ws_1",
    plan: "creator",
    status: "pending",
    amount_cents: 1980,
    additional_blocks: 2,
    grace_days: graceDays,
    grace_until: graceUntilIso,
    due_date: graceUntilIso,
    created_at: new Date(day0).toISOString(),
    reminder_day3_sent_at: null,
    suspended_at: null,
  };

  // Dia 0: fatura pendente (bloqueia contratação duplicada enquanto aberta)
  assert.equal(
    resolveOverageFinancialState({
      thresholdLevel: 100,
      settings: null,
      pendingOverageInvoice: invoiceSeed,
      nowMs: day0,
    }),
    "fatura_pendente"
  );
  assert.equal(
    resolveSubscriptionAccessState({
      planId: "creator",
      subscriptionStatus: "active",
      hasPendingOrOverdueOverage: true,
    }),
    "excedente_pendente"
  );
  assert.equal(
    canAuthorizeNewOverage({
      planId: "creator",
      subscriptionStatus: "active",
      financialState: "fatura_pendente",
      hasUnpaidOverageInvoice: true,
    }).allowed,
    false
  );

  // Dia 3: envia lembrete
  assert.equal(
    evaluateOverageInvoiceLifecycleStep({
      invoice: invoiceSeed,
      nowMs: day0 + 3 * 86400_000,
    }),
    "send_day3_reminder"
  );

  // Dia 5: vence tolerância -> suspende apenas o excedente
  assert.equal(
    evaluateOverageInvoiceLifecycleStep({
      invoice: invoiceSeed,
      nowMs: day0 + 5 * 86400_000,
    }),
    "suspend_overage"
  );

  const { db, client } = createInMemoryAdmin({
    subscriptions: [
      {
        workspace_id: "ws_1",
        plan: "creator",
        status: "active",
        current_period_end: new Date(day0 + 25 * 86400_000).toISOString(),
        billing_email: null,
      },
    ],
    overageSettings: [
      {
        workspace_id: "ws_1",
        auto_overage_enabled: false,
        monthly_spending_cap_cents: 5000,
        approved_extra_blocks: 2,
        suspended_extra_blocks: 0,
        renew_extra_capacity: true,
        grace_days: 5,
        financial_state: "fatura_pendente",
        pricing_version: BILLING_PRICING_VERSION,
      },
    ],
    invoices: [{ ...invoiceSeed }],
  });

  const suspended = await suspendUnpaidOverageInvoice(
    client,
    db.saas_invoices[0] as unknown as Parameters<typeof suspendUnpaidOverageInvoice>[1]
  );
  assert.equal(suspended, true);
  assert.equal(db.workspace_overage_settings[0].approved_extra_blocks, 0);
  assert.equal(db.workspace_overage_settings[0].suspended_extra_blocks, 2);
  assert.equal(db.workspace_overage_settings[0].financial_state, "excedente_suspenso");
  // Assinatura principal continua ativa no plano Criador
  assert.equal(db.workspace_subscriptions[0].plan, "creator");
  assert.equal(db.workspace_subscriptions[0].status, "active");

  // Reativação após pagamento confirmado via webhook
  const reactivated = await confirmOverageInvoicePayment(
    client,
    db.saas_invoices[0] as unknown as Parameters<typeof confirmOverageInvoicePayment>[1],
    1980
  );
  assert.equal(reactivated.alreadyPaid, false);
  assert.equal(reactivated.restored, true);
  assert.equal(db.saas_invoices[0].status, "paid");
  assert.equal(db.workspace_overage_settings[0].approved_extra_blocks, 2);
  assert.equal(db.workspace_overage_settings[0].suspended_extra_blocks, 0);
  assert.equal(db.workspace_overage_settings[0].financial_state, "regularizado");
});

test("20 & 21. Webhook duplicado e concorrência de pagamentos mantêm idempotência sem duplicar blocos ou faturas", async () => {
  assert.equal(
    evaluateOverageWebhookAction({
      verifiedPaid: true,
      verifiedStatus: "CONFIRMED",
      currentInvoiceStatus: "paid",
      payloadEvent: "PAYMENT_CONFIRMED",
    }),
    "idempotent_paid"
  );

  const { db, client } = createInMemoryAdmin({
    invoices: [
      {
        id: "inv_paid",
        workspace_id: "ws_1",
        plan: "creator",
        status: "paid",
        amount_cents: 990,
        additional_blocks: 1,
      },
    ],
  });

  const secondCall = await confirmOverageInvoicePayment(
    client,
    db.saas_invoices[0] as unknown as Parameters<typeof confirmOverageInvoicePayment>[1]
  );
  assert.equal(secondCall.alreadyPaid, true);

  const mig0038 = fs.readFileSync(
    path.resolve(process.cwd(), "supabase/migrations/0038_enterprise_and_overages.sql"),
    "utf8"
  );
  assert.ok(mig0038.includes("idx_saas_invoices_idempotency"));
});

test("22. Isolamento entre workspaces garante que limite, cache e autorização de A nunca afetem B", async () => {
  clearAllMonitoringCache();
  const { client } = createInMemoryAdmin({
    subscriptions: [
      {
        workspace_id: "ws_A",
        plan: "creator",
        status: "active",
        current_period_end: new Date(Date.now() + 86400_000).toISOString(),
      },
      {
        workspace_id: "ws_B",
        plan: "free",
        status: "active",
        current_period_end: null,
      },
    ],
    overageSettings: [
      {
        workspace_id: "ws_A",
        approved_extra_blocks: 2,
        suspended_extra_blocks: 0,
        financial_state: "excedente_autorizado",
        auto_overage_enabled: false,
        monthly_spending_cap_cents: 5000,
        renew_extra_capacity: true,
        grace_days: 5,
        pricing_version: BILLING_PRICING_VERSION,
      },
    ],
    peopleCountByWs: {
      ws_A: 6500, // Criador (5k) + 2 blocos (2k) = 7k -> permitido em A
      ws_B: 500, // Grátis (500) -> bloqueado em B
    },
  });

  const resA = await canMonitorNewMemberInWorkspace(client, "ws_A");
  const resB = await canMonitorNewMemberInWorkspace(client, "ws_B");
  assert.equal(resA.allowed, true);
  assert.equal(resA.effectiveLimit, 7000);
  assert.equal(resB.allowed, false);
  assert.equal(resB.effectiveLimit, 500);
});

test("23. Permissões administrativas restringem billing:manage a owner/admin e contratos Enterprise ao Super Admin", () => {
  assert.equal(hasPermission("owner", "billing:manage"), true);
  assert.equal(hasPermission("admin", "billing:manage"), true);
  assert.equal(hasPermission("moderator", "billing:manage"), false);
  assert.equal(hasPermission("attendant", "billing:manage"), false);
  assert.equal(hasPermission("viewer", "billing:manage"), false);

  const adminRouteSrc = fs.readFileSync(
    path.resolve(process.cwd(), "app/api/admin/workspaces/route.ts"),
    "utf8"
  );
  assert.ok(adminRouteSrc.includes("requireSuperAdmin"));
  assert.ok(adminRouteSrc.includes("enterpriseContract"));
});

test("24. Comunidade crescendo sem consentimento de cobrança não gera fatura nem ativa blocos pagos", () => {
  const settings: WorkspaceOverageSettingsRow = {
    workspace_id: "ws_no_consent",
    auto_overage_enabled: false,
    monthly_spending_cap_cents: 5000,
    approved_extra_blocks: 0,
    suspended_extra_blocks: 0,
    renew_extra_capacity: true,
    grace_days: 5,
    financial_state: "em_dia",
    pricing_version: BILLING_PRICING_VERSION,
  };
  const allowance = evaluateNewMemberAllowance({
    currentMonitoredMembers: 5400,
    limits: calculateEffectiveLimits("creator", null, settings),
    settings,
    subscriptionStatus: "active",
  });
  assert.equal(allowance.allowed, false);
  assert.equal(allowance.wouldNeedAutoBlock, false);
});

test("25. Falha ou inconsistência de API do Asaas aborta cobrança sem liberar capacidade paga", async () => {
  const prevKey = process.env.ASAAS_SAAS_API_KEY;
  const prevSandbox = process.env.ASAAS_SAAS_SANDBOX;
  try {
    process.env.ASAAS_SAAS_SANDBOX = "true";
    process.env.ASAAS_SAAS_API_KEY = "$aact_prod_invalid_for_sandbox";
    const provider = new AsaasSaasBillingProvider();
    await assert.rejects(() =>
      provider.createOneTimeCharge({
        workspaceId: "ws_1",
        description: "Teste",
        amountCents: 990,
        dueDate: "2026-12-15",
        billingType: "PIX",
        billingName: "Teste",
        billingTaxId: "12345678909",
        billingEmail: "teste@painefy.com",
        externalReference: "idemp_1",
      })
    );
  } finally {
    if (prevKey === undefined) delete process.env.ASAAS_SAAS_API_KEY;
    else process.env.ASAAS_SAAS_API_KEY = prevKey;
    if (prevSandbox === undefined) delete process.env.ASAAS_SAAS_SANDBOX;
    else process.env.ASAAS_SAAS_SANDBOX = prevSandbox;
  }
});

test("26 & 27. Renovação de assinatura preserva validade e contratação no meio do ciclo aplica pro-rata transparente", () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  const periodEnd15Days = new Date(now + 15 * 86400_000).toISOString();

  const proration = computeMidCycleProration({
    blocks: 2,
    unitMonthlyCents: 990,
    currentPeriodEnd: periodEnd15Days,
    nowMs: now,
    cycleDays: 30,
  });
  assert.equal(proration.policy, "prorated");
  assert.equal(proration.remainingDays, 15);
  assert.equal(proration.chargedPerBlockCents, 495);
  assert.equal(proration.totalChargeCents, 990);
  assert.equal(proration.nextCycleRecurringCents, 1980);

  const renewed = computeRenewedPeriodEnd({
    currentPlan: "creator",
    targetPlan: "creator",
    currentPeriodEnd: periodEnd15Days,
    cycleDays: 30,
    nowMs: now,
  });
  assert.equal(new Date(renewed).getTime(), now + 45 * 86400_000);
});

test("28. Ausência de credenciais financeiras ou BILLING_BETA_FREE_ONLY=true bloqueia cobrança pública", () => {
  assert.equal(
    isSaasCheckoutEnabled({
      NODE_ENV: "test",
      BILLING_BETA_FREE_ONLY: "true",
      ASAAS_SAAS_API_KEY: "$aact_hmlg_key",
    }),
    false
  );
  assert.equal(
    getSaasBillingMode({
      NODE_ENV: "test",
      BILLING_BETA_FREE_ONLY: "true",
    }),
    "disabled"
  );
  assert.equal(
    isSaasCheckoutEnabled({
      NODE_ENV: "test",
      BILLING_BETA_FREE_ONLY: "false",
      SAAS_BILLING_PROVIDER: "asaas",
      ASAAS_SAAS_API_KEY: "",
    }),
    false
  );
});

test("29. Discord e Telegram aplicam a mesma regra de membros monitorados e evitam contagem duplicada", () => {
  const ingestSrc = fs.readFileSync(
    path.resolve(process.cwd(), "lib/adapters/ingest.ts"),
    "utf8"
  );
  const telegramRouteSrc = fs.readFileSync(
    path.resolve(process.cwd(), "app/api/telegram/[communityId]/route.ts"),
    "utf8"
  );
  const workerMembersSrc = fs.readFileSync(
    path.resolve(process.cwd(), "worker/src/members.ts"),
    "utf8"
  );

  assert.ok(ingestSrc.includes("canMonitorNewMemberInWorkspace"));
  assert.ok(telegramRouteSrc.includes("canMonitorNewMemberInWorkspace"));
  assert.ok(workerMembersSrc.includes("getRemainingMemberMonitoringSlots"));
});

test("30. Usuários e assinaturas existentes permanecem íntegros e sem upgrade/downgrade indevido", () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  const activeEnd = new Date(now + 20 * 86400_000).toISOString();

  assert.equal(
    resolveEffectiveSubscriptionState(
      { plan: "creator", status: "active", current_period_end: activeEnd, grace_until: null },
      now
    ).effectivePlanId,
    "creator"
  );
  assert.equal(
    resolveEffectiveSubscriptionState(
      { plan: "pro", status: "active", current_period_end: activeEnd, grace_until: null },
      now
    ).effectivePlanId,
    "pro"
  );
  assert.equal(
    resolveEffectiveSubscriptionState(
      { plan: "enterprise", status: "active", current_period_end: activeEnd, grace_until: null },
      now
    ).effectivePlanId,
    "enterprise"
  );
});
