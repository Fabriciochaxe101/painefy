import {
  BILLING_PRICING_VERSION,
  OVERAGE_GRACE_DAYS_DEFAULT,
  OVERAGE_GRACE_DAYS_MAX,
  OVERAGE_GRACE_DAYS_MIN,
  PLANS,
  type OveragePricingRule,
  type PlanDefinition,
  type PlanId,
} from "../plans.ts";

export type FinancialState =
  | "em_dia"
  | "proximo_do_limite"
  | "excedente_autorizado"
  | "fatura_pendente"
  | "em_tolerancia"
  | "excedente_suspenso"
  | "regularizado";

export type SubscriptionAccessState =
  | "assinatura_ativa"
  | "excedente_pendente"
  | "assinatura_vencida"
  | "assinatura_cancelada";

export type OverageProrationPolicy = "prorated" | "full_cycle";

export interface EnterpriseContractRow {
  id: string;
  workspace_id: string;
  status: "draft" | "active" | "suspended" | "canceled";
  pricing_version: string;
  monthly_price_cents: number;
  billing_cycle: "monthly" | "yearly";
  included_members: number;
  max_communities: number;
  max_workspaces: number;
  max_team_members: number;
  max_api_keys: number;
  max_active_flows: number;
  max_flow_sessions_month: number;
  max_blueprint_applies_month: number;
  max_storage_mb: number;
  retention_days: number;
  overage_block_size_members: number;
  overage_block_price_cents: number;
  grace_days: number;
  approved_by?: string | null;
  approved_at?: string | null;
  notes?: string | null;
}

export interface WorkspaceOverageSettingsRow {
  workspace_id: string;
  auto_overage_enabled: boolean;
  monthly_spending_cap_cents: number;
  approved_extra_blocks: number;
  suspended_extra_blocks: number;
  renew_extra_capacity: boolean;
  grace_days: number;
  financial_state: FinancialState;
  pricing_version: string;
  last_consent_at?: string | null;
  last_consent_by?: string | null;
}

export interface OverageInvoiceSnapshot {
  id?: string;
  status: string;
  amount_cents: number;
  additional_blocks: number;
  grace_days: number | null;
  grace_until: string | null;
  due_date: string | null;
  created_at?: string;
  reminder_day3_sent_at?: string | null;
  suspended_at?: string | null;
  restored_at?: string | null;
}

export interface EffectiveWorkspaceLimits {
  planId: PlanId;
  pricingVersion: string;
  baseMembersLimit: number;
  activeExtraBlocks: number;
  extraMembersCapacity: number;
  effectiveMembersLimit: number;
  maxCommunities: number;
  maxWorkspaces: number;
  maxTeamMembers: number;
  maxApiKeys: number;
  maxActiveFlows: number;
  maxFlowSessionsMonth: number;
  maxBlueprintAppliesMonth: number;
  maxStorageMb: number;
  retentionDays: number;
  overageRule: OveragePricingRule;
  monthlyBasePriceCents: number;
}

export interface SpendingCapResult {
  requestedBlocks: number;
  allowedBlocks: number;
  blockedByCap: boolean;
  maxAffordableBlocks: number;
  unitPriceCents: number;
  totalAmountCents: number;
  capCents: number;
}

export interface MidCycleChargePreview {
  policy: OverageProrationPolicy;
  remainingDays: number;
  cycleDays: number;
  unitMonthlyCents: number;
  chargedPerBlockCents: number;
  totalChargeCents: number;
  nextCycleRecurringCents: number;
}

export interface ThreeChoicesEvaluation {
  thresholdLevel: 0 | 80 | 90 | 100;
  currentMembers: number;
  effectiveLimit: number;
  baseLimit: number;
  excessAboveCurrentLimit: number;
  optionA: {
    title: string;
    description: string;
    preservedCapabilities: string[];
    limitedCapabilities: string[];
  };
  optionB: {
    eligible: boolean;
    reasonUnavailable: string | null;
    currentPlanName: string;
    includedLimit: number;
    currentUsage: number;
    recommendedBlocks: number;
    additionalMembers: number;
    blockSizeMembers: number;
    unitPriceCents: number;
    prorationPolicy: OverageProrationPolicy;
    chargedNowCents: number;
    nextCycleEstimateCents: number;
    dueDateIso: string;
    graceDays: number;
    spendingCapCents: number;
    cappedBlocks: number;
    blockedByCap: boolean;
    requiresExplicitConsent: true;
  };
  optionC: {
    available: boolean;
    nextPlanId: PlanId | null;
    nextPlanName: string | null;
    currentPlusOverageMonthlyCents: number;
    nextPlanMonthlyCents: number | null;
    monthlyDifferenceCents: number | null;
    isUpgradeCheaperOrEqual: boolean;
    extraBenefits: string[];
    requiresContactSales: boolean;
  };
}

export function clampGraceDays(days: number | null | undefined): number {
  const n = Number(days ?? OVERAGE_GRACE_DAYS_DEFAULT);
  if (!Number.isFinite(n)) return OVERAGE_GRACE_DAYS_DEFAULT;
  return Math.min(
    OVERAGE_GRACE_DAYS_MAX,
    Math.max(OVERAGE_GRACE_DAYS_MIN, Math.round(n))
  );
}

/**
 * Mescla as definições padrão do plano com um contrato Enterprise ativo quando existir.
 * Garante limites técnicos finitos (nunca "ilimitado" sem teto técnico).
 */
export function resolvePlanWithContract(
  planId: PlanId,
  contract: EnterpriseContractRow | null | undefined
): PlanDefinition {
  const base = PLANS[planId] ?? PLANS.free;
  if (planId !== "enterprise" || !contract || contract.status !== "active") {
    return base;
  }

  return {
    ...base,
    priceMonthlyCents: Math.max(89900, contract.monthly_price_cents),
    priceYearlyMonthlyCents: Math.max(89900, contract.monthly_price_cents),
    maxCommunities: Math.max(1, contract.max_communities),
    maxWorkspaces: Math.max(1, contract.max_workspaces),
    maxMembers: Math.max(1000, contract.included_members),
    retentionDays: Math.max(30, contract.retention_days),
    maxApiKeys: Math.max(1, contract.max_api_keys),
    maxTeamMembers: Math.max(1, contract.max_team_members),
    maxStorageMb: Math.max(100, contract.max_storage_mb),
    maxBlueprintAppliesMonth: Math.max(1, contract.max_blueprint_applies_month),
    maxActiveFlows: Math.max(1, contract.max_active_flows),
    maxFlowSessionsMonth: Math.max(100, contract.max_flow_sessions_month),
    overage: {
      allowed: true,
      blockSizeMembers: Math.max(1000, contract.overage_block_size_members),
      blockPriceCents: Math.max(0, contract.overage_block_price_cents),
    },
    highlights: [
      `Até ${contract.included_members.toLocaleString("pt-BR")} membros monitorados em contrato`,
      `Até ${contract.max_communities.toLocaleString("pt-BR")} comunidades e ${contract.max_workspaces} workspaces`,
      "Workspaces e equipes avançadas",
      "API, webhooks HMAC e Servidor MCP",
      "IA com chave própria (BYOK)",
      `Retenção configurada de ${contract.retention_days} dias`,
      "Suporte prioritário e contratos individuais",
      `Excedente contratado: +${contract.overage_block_size_members.toLocaleString("pt-BR")} membros`,
    ],
  };
}

/**
 * Calcula limites efetivos considerando plano base, contrato Enterprise e blocos adicionais ativos
 * (blocos suspensos por inadimplência não ampliam o limite).
 */
export function calculateEffectiveLimits(
  planId: PlanId,
  contract: EnterpriseContractRow | null | undefined,
  overageSettings: Pick<
    WorkspaceOverageSettingsRow,
    "approved_extra_blocks" | "suspended_extra_blocks" | "financial_state" | "pricing_version"
  > | null | undefined
): EffectiveWorkspaceLimits {
  const effectivePlan = resolvePlanWithContract(planId, contract);
  const pricingVersion =
    contract?.status === "active"
      ? contract.pricing_version
      : overageSettings?.pricing_version || BILLING_PRICING_VERSION;

  const isSuspended =
    overageSettings?.financial_state === "excedente_suspenso" ||
    (overageSettings?.suspended_extra_blocks ?? 0) > 0;

  const activeExtraBlocks =
    effectivePlan.overage.allowed && !isSuspended
      ? Math.max(0, overageSettings?.approved_extra_blocks ?? 0)
      : 0;

  const extraMembersCapacity =
    activeExtraBlocks * effectivePlan.overage.blockSizeMembers;

  return {
    planId,
    pricingVersion,
    baseMembersLimit: effectivePlan.maxMembers,
    activeExtraBlocks,
    extraMembersCapacity,
    effectiveMembersLimit: effectivePlan.maxMembers + extraMembersCapacity,
    maxCommunities: effectivePlan.maxCommunities,
    maxWorkspaces: effectivePlan.maxWorkspaces,
    maxTeamMembers: effectivePlan.maxTeamMembers,
    maxApiKeys: effectivePlan.maxApiKeys,
    maxActiveFlows: effectivePlan.maxActiveFlows,
    maxFlowSessionsMonth: effectivePlan.maxFlowSessionsMonth,
    maxBlueprintAppliesMonth: effectivePlan.maxBlueprintAppliesMonth,
    maxStorageMb: effectivePlan.maxStorageMb,
    retentionDays: effectivePlan.retentionDays,
    overageRule: effectivePlan.overage,
    monthlyBasePriceCents: effectivePlan.priceMonthlyCents,
  };
}

/**
 * Calcula quantos blocos adicionais seriam necessários para atender uma quantidade
 * de membros acima do limite base.
 */
export function calculateOverageRequirement(input: {
  currentMembers: number;
  baseLimit: number;
  overageRule: OveragePricingRule;
}): {
  excessMembers: number;
  blocksNeeded: number;
  addedCapacityMembers: number;
  monthlyOverageCents: number;
} {
  const excessMembers = Math.max(0, Math.floor(input.currentMembers) - Math.floor(input.baseLimit));
  if (
    excessMembers <= 0 ||
    !input.overageRule.allowed ||
    input.overageRule.blockSizeMembers <= 0
  ) {
    return {
      excessMembers: input.overageRule.allowed ? excessMembers : Math.max(0, excessMembers),
      blocksNeeded: 0,
      addedCapacityMembers: 0,
      monthlyOverageCents: 0,
    };
  }

  const blocksNeeded = Math.ceil(excessMembers / input.overageRule.blockSizeMembers);
  return {
    excessMembers,
    blocksNeeded,
    addedCapacityMembers: blocksNeeded * input.overageRule.blockSizeMembers,
    monthlyOverageCents: blocksNeeded * input.overageRule.blockPriceCents,
  };
}

/**
 * Aplica o teto mensal de gastos autorizado ao número de blocos solicitados.
 * Nunca aprova blocos que ultrapassem `capCents`.
 */
export function applySpendingCap(input: {
  requestedBlocks: number;
  unitPriceCents: number;
  capCents: number;
  alreadyCommittedCents?: number;
}): SpendingCapResult {
  const requestedBlocks = Math.max(0, Math.floor(input.requestedBlocks));
  const unitPriceCents = Math.max(0, Math.floor(input.unitPriceCents));
  const capCents = Math.max(0, Math.floor(input.capCents));
  const alreadyCommittedCents = Math.max(0, Math.floor(input.alreadyCommittedCents ?? 0));
  const remainingBudgetCents = Math.max(0, capCents - alreadyCommittedCents);

  if (requestedBlocks === 0) {
    return {
      requestedBlocks: 0,
      allowedBlocks: 0,
      blockedByCap: false,
      maxAffordableBlocks:
        unitPriceCents === 0 ? 0 : Math.floor(remainingBudgetCents / unitPriceCents),
      unitPriceCents,
      totalAmountCents: 0,
      capCents,
    };
  }

  if (unitPriceCents === 0) {
    return {
      requestedBlocks,
      allowedBlocks: capCents > 0 ? requestedBlocks : 0,
      blockedByCap: capCents <= 0,
      maxAffordableBlocks: capCents > 0 ? requestedBlocks : 0,
      unitPriceCents: 0,
      totalAmountCents: 0,
      capCents,
    };
  }

  const maxAffordableBlocks = Math.floor(remainingBudgetCents / unitPriceCents);
  const allowedBlocks = Math.min(requestedBlocks, maxAffordableBlocks);

  return {
    requestedBlocks,
    allowedBlocks,
    blockedByCap: allowedBlocks < requestedBlocks,
    maxAffordableBlocks,
    unitPriceCents,
    totalAmountCents: allowedBlocks * unitPriceCents,
    capCents,
  };
}

/**
 * Política transparente de cobrança no meio do ciclo:
 * - Se há um ciclo pago ativo com dias restantes (entre 1 e cycleDays - 1),
 *   aplica cobrança proporcional aos dias restantes do ciclo atual (`prorated`).
 * - Caso contrário, cobra o ciclo completo de 30 dias (`full_cycle`).
 */
export function computeMidCycleProration(input: {
  blocks: number;
  unitMonthlyCents: number;
  currentPeriodEnd: string | null;
  policyOverride?: OverageProrationPolicy;
  nowMs?: number;
  cycleDays?: number;
}): MidCycleChargePreview {
  const nowMs = input.nowMs ?? Date.now();
  const cycleDays = input.cycleDays ?? 30;
  const blocks = Math.max(0, Math.floor(input.blocks));
  const unitMonthlyCents = Math.max(0, Math.floor(input.unitMonthlyCents));
  const nextCycleRecurringCents = blocks * unitMonthlyCents;

  if (blocks === 0 || unitMonthlyCents === 0) {
    return {
      policy: input.policyOverride ?? "full_cycle",
      remainingDays: cycleDays,
      cycleDays,
      unitMonthlyCents,
      chargedPerBlockCents: 0,
      totalChargeCents: 0,
      nextCycleRecurringCents: 0,
    };
  }

  const periodEndMs = input.currentPeriodEnd
    ? new Date(input.currentPeriodEnd).getTime()
    : Number.NaN;
  const remainingDaysRaw = Number.isFinite(periodEndMs)
    ? Math.ceil((periodEndMs - nowMs) / 86400_000)
    : cycleDays;

  const canProrate =
    input.policyOverride !== "full_cycle" &&
    Number.isFinite(periodEndMs) &&
    remainingDaysRaw >= 1 &&
    remainingDaysRaw < cycleDays;

  if (!canProrate) {
    return {
      policy: "full_cycle",
      remainingDays: cycleDays,
      cycleDays,
      unitMonthlyCents,
      chargedPerBlockCents: unitMonthlyCents,
      totalChargeCents: nextCycleRecurringCents,
      nextCycleRecurringCents,
    };
  }

  const remainingDays = Math.min(cycleDays, Math.max(1, remainingDaysRaw));
  const chargedPerBlockCents = Math.max(
    100,
    Math.round((unitMonthlyCents * remainingDays) / cycleDays)
  );

  return {
    policy: "prorated",
    remainingDays,
    cycleDays,
    unitMonthlyCents,
    chargedPerBlockCents,
    totalChargeCents: chargedPerBlockCents * blocks,
    nextCycleRecurringCents,
  };
}

/**
 * Níveis discretos de aviso: 80%, 90% e 100%.
 */
export function getThresholdAlertLevel(
  currentUsage: number,
  effectiveLimit: number
): 0 | 80 | 90 | 100 {
  if (effectiveLimit <= 0) return currentUsage > 0 ? 100 : 0;
  const ratio = (currentUsage / effectiveLimit) * 100;
  if (ratio >= 100) return 100;
  if (ratio >= 90) return 90;
  if (ratio >= 80) return 80;
  return 0;
}

/**
 * Verifica se é permitido monitorar um novo membro inédito no workspace.
 * Nunca expulsa membros existentes e nunca bloqueia atualização de identidades já monitoradas.
 */
export function evaluateNewMemberAllowance(input: {
  currentMonitoredMembers: number;
  limits: EffectiveWorkspaceLimits;
  settings: WorkspaceOverageSettingsRow | null | undefined;
  subscriptionStatus: string;
}): {
  allowed: boolean;
  reason: "within_limit" | "auto_cap_reached" | "limit_reached_no_overage" | "overage_suspended" | "subscription_inactive";
  wouldNeedAutoBlock: boolean;
} {
  if (input.subscriptionStatus === "canceled" && input.limits.planId === "free") {
    // Mesmo cancelado no Free mantém teto do Free sem excedentes
  }

  if (input.currentMonitoredMembers < input.limits.effectiveMembersLimit) {
    return {
      allowed: true,
      reason: "within_limit",
      wouldNeedAutoBlock: false,
    };
  }

  if (input.settings?.financial_state === "excedente_suspenso") {
    return {
      allowed: false,
      reason: "overage_suspended",
      wouldNeedAutoBlock: false,
    };
  }

  if (!input.limits.overageRule.allowed) {
    return {
      allowed: false,
      reason: "limit_reached_no_overage",
      wouldNeedAutoBlock: false,
    };
  }

  if (input.subscriptionStatus === "past_due") {
    return {
      allowed: false,
      reason: "subscription_inactive",
      wouldNeedAutoBlock: false,
    };
  }

  if (input.settings?.auto_overage_enabled) {
    const nextExtraBlocks = input.limits.activeExtraBlocks + 1;
    const capCheck = applySpendingCap({
      requestedBlocks: nextExtraBlocks,
      unitPriceCents: input.limits.overageRule.blockPriceCents,
      capCents: input.settings.monthly_spending_cap_cents,
    });
    if (capCheck.allowedBlocks >= nextExtraBlocks) {
      return {
        allowed: true,
        reason: "within_limit",
        wouldNeedAutoBlock: true,
      };
    }
    return {
      allowed: false,
      reason: "auto_cap_reached",
      wouldNeedAutoBlock: false,
    };
  }

  return {
    allowed: false,
    reason: "limit_reached_no_overage",
    wouldNeedAutoBlock: false,
  };
}

/**
 * Determina o estado financeiro de excedentes e distingue o estado da assinatura principal.
 */
export function resolveSubscriptionAccessState(input: {
  planId: PlanId;
  subscriptionStatus: string;
  hasPendingOrOverdueOverage: boolean;
}): SubscriptionAccessState {
  if (input.subscriptionStatus === "past_due") {
    return "assinatura_vencida";
  }
  if (input.subscriptionStatus === "canceled" && input.planId === "free") {
    return "assinatura_cancelada";
  }
  if (input.hasPendingOrOverdueOverage) {
    return "excedente_pendente";
  }
  return "assinatura_ativa";
}

export function resolveOverageFinancialState(input: {
  thresholdLevel: 0 | 80 | 90 | 100;
  settings: WorkspaceOverageSettingsRow | null | undefined;
  pendingOverageInvoice: OverageInvoiceSnapshot | null | undefined;
  recentlyRegularized?: boolean;
  nowMs?: number;
}): FinancialState {
  const nowMs = input.nowMs ?? Date.now();
  const inv = input.pendingOverageInvoice;

  if (
    input.settings?.financial_state === "excedente_suspenso" ||
    (input.settings?.suspended_extra_blocks ?? 0) > 0
  ) {
    return "excedente_suspenso";
  }

  if (inv && (inv.status === "pending" || inv.status === "overdue")) {
    const graceUntilMs = inv.grace_until ? new Date(inv.grace_until).getTime() : Number.NaN;
    const dueMs = inv.due_date ? new Date(inv.due_date).getTime() : Number.NaN;

    if (inv.status === "overdue" || (Number.isFinite(dueMs) && nowMs > dueMs)) {
      if (Number.isFinite(graceUntilMs) && nowMs > graceUntilMs) {
        return "excedente_suspenso";
      }
      return "em_tolerancia";
    }
    return "fatura_pendente";
  }

  if (input.recentlyRegularized) {
    return "regularizado";
  }

  if ((input.settings?.approved_extra_blocks ?? 0) > 0) {
    return "excedente_autorizado";
  }

  if (input.thresholdLevel >= 80) {
    return "proximo_do_limite";
  }

  return "em_dia";
}

/**
 * Regras de elegibilidade para contratar novo excedente:
 * Não permite novos excedentes em plano Grátis, quando houver inadimplência incompatível
 * (assinatura principal vencida ou excedente já suspenso sem regularização).
 */
export function canAuthorizeNewOverage(input: {
  planId: PlanId;
  subscriptionStatus: string;
  financialState: FinancialState;
  hasUnpaidOverageInvoice: boolean;
}): { allowed: boolean; reason: string | null } {
  if (input.planId === "free") {
    return {
      allowed: false,
      reason: "O plano Grátis não possui contratação de excedentes. Faça upgrade para Criador ou Pro.",
    };
  }
  if (input.subscriptionStatus === "past_due") {
    return {
      allowed: false,
      reason: "Sua assinatura principal está em atraso. Regularize a mensalidade antes de contratar excedentes.",
    };
  }
  if (input.financialState === "excedente_suspenso" || input.hasUnpaidOverageInvoice) {
    return {
      allowed: false,
      reason: "Existe uma fatura de excedente pendente ou suspensa. Quite a pendência existente antes de adicionar novos blocos.",
    };
  }
  return { allowed: true, reason: null };
}

/**
 * Fluxo cronológico de tolerância configurável de 3 a 7 dias (padrão 5 dias):
 * - Dia 0: fatura gerada
 * - Dia 3: envia lembrete (se não enviado ainda e se ainda não venceu a tolerância)
 * - Dia >= grace_days: suspende apenas os blocos adicionais não pagos (nunca a conta inteira)
 */
export function evaluateOverageInvoiceLifecycleStep(input: {
  invoice: OverageInvoiceSnapshot;
  nowMs?: number;
}): "noop" | "send_day3_reminder" | "suspend_overage" {
  const nowMs = input.nowMs ?? Date.now();
  const status = input.invoice.status;
  if (status !== "pending" && status !== "overdue") {
    return "noop";
  }

  const graceDays = clampGraceDays(input.invoice.grace_days);
  const createdMs = input.invoice.created_at
    ? new Date(input.invoice.created_at).getTime()
    : nowMs;
  const graceUntilMs = input.invoice.grace_until
    ? new Date(input.invoice.grace_until).getTime()
    : createdMs + graceDays * 86400_000;

  if (nowMs >= graceUntilMs && !input.invoice.suspended_at) {
    return "suspend_overage";
  }

  const day3Ms = createdMs + 3 * 86400_000;
  if (
    nowMs >= day3Ms &&
    nowMs < graceUntilMs &&
    !input.invoice.reminder_day3_sent_at
  ) {
    return "send_day3_reminder";
  }

  return "noop";
}

export function evaluateOverageWebhookAction(input: {
  verifiedPaid: boolean;
  verifiedStatus: string;
  currentInvoiceStatus: string;
  payloadEvent?: string | null;
}): "idempotent_paid" | "activate_overage_paid" | "mark_overage_overdue" | "mark_overage_refunded" | "ignore" {
  const statusUpper = String(input.verifiedStatus ?? "").toUpperCase();
  const eventUpper = String(input.payloadEvent ?? "").toUpperCase();

  if (
    statusUpper === "REFUNDED" ||
    statusUpper === "CHARGEBACK_REQUESTED" ||
    eventUpper === "PAYMENT_REFUNDED" ||
    eventUpper === "PAYMENT_CHARGEBACK_REQUESTED"
  ) {
    return input.currentInvoiceStatus === "refunded" ? "ignore" : "mark_overage_refunded";
  }

  if (input.verifiedPaid && input.currentInvoiceStatus === "paid") {
    return "idempotent_paid";
  }
  if (input.verifiedPaid) {
    return "activate_overage_paid";
  }
  if (eventUpper === "PAYMENT_OVERDUE" || statusUpper === "OVERDUE") {
    return "mark_overage_overdue";
  }
  return "ignore";
}

/**
 * Avalia as 3 escolhas (Opções A, B e C) para exibição transparente ao cliente.
 */
export function evaluateThreeChoices(input: {
  planId: PlanId;
  contract: EnterpriseContractRow | null | undefined;
  settings: WorkspaceOverageSettingsRow | null | undefined;
  currentMembers: number;
  currentPeriodEnd: string | null;
  requestedBlocks?: number;
  nowMs?: number;
}): ThreeChoicesEvaluation {
  const nowMs = input.nowMs ?? Date.now();
  const effectivePlan = resolvePlanWithContract(input.planId, input.contract);
  const limits = calculateEffectiveLimits(input.planId, input.contract, input.settings);
  const thresholdLevel = getThresholdAlertLevel(
    input.currentMembers,
    limits.effectiveMembersLimit
  );
  const excessAboveCurrentLimit = Math.max(
    0,
    input.currentMembers - limits.effectiveMembersLimit
  );

  const rawRecommended =
    excessAboveCurrentLimit > 0 && limits.overageRule.allowed
      ? Math.ceil(excessAboveCurrentLimit / limits.overageRule.blockSizeMembers)
      : limits.overageRule.allowed
        ? 1
        : 0;

  const targetBlocks =
    typeof input.requestedBlocks === "number" && input.requestedBlocks >= 0
      ? Math.floor(input.requestedBlocks)
      : rawRecommended;

  const totalExtraAfter = limits.activeExtraBlocks + targetBlocks;
  const capCents = input.settings?.monthly_spending_cap_cents ?? 0;
  const effectiveCapForPreview =
    capCents > 0
      ? applySpendingCap({
          requestedBlocks: totalExtraAfter,
          unitPriceCents: limits.overageRule.blockPriceCents,
          capCents,
        })
      : {
          requestedBlocks: targetBlocks,
          allowedBlocks: targetBlocks,
          blockedByCap: false,
          maxAffordableBlocks: targetBlocks,
          unitPriceCents: limits.overageRule.blockPriceCents,
          totalAmountCents: targetBlocks * limits.overageRule.blockPriceCents,
          capCents: 0,
        };

  const blocksToQuote =
    capCents > 0
      ? Math.max(0, effectiveCapForPreview.allowedBlocks - limits.activeExtraBlocks)
      : targetBlocks;

  const proration = computeMidCycleProration({
    blocks: blocksToQuote,
    unitMonthlyCents: limits.overageRule.blockPriceCents,
    currentPeriodEnd: input.currentPeriodEnd,
    nowMs,
  });

  const graceDays = clampGraceDays(
    input.contract?.status === "active"
      ? input.contract.grace_days
      : input.settings?.grace_days
  );
  const dueDateIso = new Date(nowMs + graceDays * 86400_000)
    .toISOString()
    .slice(0, 10);

  const nextPlanMap: Record<PlanId, PlanId | null> = {
    free: "creator",
    creator: "pro",
    pro: "enterprise",
    enterprise: null,
  };
  const nextPlanId = nextPlanMap[input.planId];
  const nextPlanDef = nextPlanId ? PLANS[nextPlanId] : null;
  const currentPlusOverageMonthlyCents =
    limits.monthlyBasePriceCents +
    totalExtraAfter * limits.overageRule.blockPriceCents;
  const nextPlanMonthlyCents = nextPlanDef ? nextPlanDef.priceMonthlyCents : null;
  const monthlyDifferenceCents =
    nextPlanMonthlyCents !== null
      ? nextPlanMonthlyCents - currentPlusOverageMonthlyCents
      : null;

  const extraBenefits: string[] = [];
  if (nextPlanDef) {
    if (nextPlanDef.maxMembers > effectivePlan.maxMembers) {
      extraBenefits.push(
        `Até ${nextPlanDef.maxMembers.toLocaleString("pt-BR")} membros monitorados incluídos`
      );
    }
    if (nextPlanDef.maxCommunities > effectivePlan.maxCommunities) {
      extraBenefits.push(
        `Até ${nextPlanDef.maxCommunities} comunidades conectadas`
      );
    }
    if (nextPlanDef.maxActiveFlows > effectivePlan.maxActiveFlows) {
      extraBenefits.push(
        `Até ${nextPlanDef.maxActiveFlows} fluxos ativos`
      );
    }
    if (nextPlanDef.features.webhooks && !effectivePlan.features.webhooks) {
      extraBenefits.push("Webhooks HMAC e Servidor MCP incluídos");
    }
  }

  return {
    thresholdLevel,
    currentMembers: input.currentMembers,
    effectiveLimit: limits.effectiveMembersLimit,
    baseLimit: limits.baseMembersLimit,
    excessAboveCurrentLimit,
    optionA: {
      title: "Continuar sem pagar",
      description:
        "Mantém o limite contratado e pausa apenas a ampliação de novos membros monitorados além da capacidade atual.",
      preservedCapabilities: [
        "Login, painel, inbox e histórico existente continuam funcionando",
        "Bots permanecem conectados sem expulsar membros nem alterar cargos",
        "Acesso às configurações e à área financeira preservado",
      ],
      limitedCapabilities: [
        `Novos perfis além de ${limits.effectiveMembersLimit.toLocaleString("pt-BR")} membros não ampliam o monitoramento`,
      ],
    },
    optionB: {
      eligible: limits.overageRule.allowed,
      reasonUnavailable: limits.overageRule.allowed
        ? null
        : "Excedentes não estão disponíveis no plano Grátis. Faça upgrade para Criador ou Pro.",
      currentPlanName: effectivePlan.name,
      includedLimit: limits.baseMembersLimit,
      currentUsage: input.currentMembers,
      recommendedBlocks: blocksToQuote,
      additionalMembers: blocksToQuote * limits.overageRule.blockSizeMembers,
      blockSizeMembers: limits.overageRule.blockSizeMembers,
      unitPriceCents: limits.overageRule.blockPriceCents,
      prorationPolicy: proration.policy,
      chargedNowCents: proration.totalChargeCents,
      nextCycleEstimateCents:
        limits.monthlyBasePriceCents +
        (limits.activeExtraBlocks + blocksToQuote) * limits.overageRule.blockPriceCents,
      dueDateIso,
      graceDays,
      spendingCapCents: capCents,
      cappedBlocks: blocksToQuote,
      blockedByCap: capCents > 0 && effectiveCapForPreview.blockedByCap,
      requiresExplicitConsent: true,
    },
    optionC: {
      available: Boolean(nextPlanDef),
      nextPlanId,
      nextPlanName: nextPlanDef?.name ?? null,
      currentPlusOverageMonthlyCents,
      nextPlanMonthlyCents,
      monthlyDifferenceCents,
      isUpgradeCheaperOrEqual:
        monthlyDifferenceCents !== null && monthlyDifferenceCents <= 0,
      extraBenefits,
      requiresContactSales: nextPlanId === "enterprise",
    },
  };
}
