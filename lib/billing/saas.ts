import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BILLING_PRICING_VERSION,
  PLANS,
  type PlanDefinition,
  type PlanId,
} from "../plans.ts";
import {
  calculateEffectiveLimits,
  clampGraceDays,
  evaluateThreeChoices,
  getThresholdAlertLevel,
  resolveOverageFinancialState,
  resolvePlanWithContract,
  resolveSubscriptionAccessState,
  type EffectiveWorkspaceLimits,
  type EnterpriseContractRow,
  type FinancialState,
  type SubscriptionAccessState,
  type ThreeChoicesEvaluation,
  type WorkspaceOverageSettingsRow,
} from "./overages.ts";
import { sendTransactionalEmail } from "../email/resend.ts";
import { dispatchWorkspaceNotification } from "../notifications/server.ts";
import { ROUTES } from "../routes.ts";
import {
  getActiveSaasBillingProviderName,
  getSaasBillingMode,
  isSaasCheckoutEnabled,
  resolveEffectiveSubscriptionState,
  type SaasSubscriptionStatus,
  type WorkspaceSubscriptionRow,
} from "./logic.ts";
import {
  digitsOnly,
  getSyncPayAccessToken,
  getSyncPayBaseUrl,
  isSyncPayPaidStatus,
} from "./syncpay.ts";

export type { SaasSubscriptionStatus, WorkspaceSubscriptionRow };
export {
  getActiveSaasBillingProviderName,
  getSaasBillingMode,
  isSaasCheckoutEnabled,
  resolveEffectiveSubscriptionState,
};

export interface WorkspaceUsageStats {
  communities: number;
  members: number;
  apiKeys: number;
  teamMembers: number;
  blueprintAppliesMonth: number;
  activeFlows: number;
  flowSessionsMonth: number;
  messagesProcessedMonth: number;
  automationRunsMonth: number;
  apiCallsMonth: number;
  storageMb: number;
}

export interface WorkspaceOverageOverview {
  pricingVersion: string;
  settings: WorkspaceOverageSettingsRow;
  limits: EffectiveWorkspaceLimits;
  financialState: FinancialState;
  subscriptionAccessState: SubscriptionAccessState;
  thresholdLevel: 0 | 80 | 90 | 100;
  threeChoices: ThreeChoicesEvaluation;
  nextCycleEstimateCents: number;
}

export interface WorkspaceSubscriptionSummary {
  subscription: WorkspaceSubscriptionRow;
  effectivePlan: PlanDefinition;
  enterpriseContract: EnterpriseContractRow | null;
  overage: WorkspaceOverageOverview;
  usage: WorkspaceUsageStats;
  downgradeNotice: string | null;
}

export interface SaasChargeRequest {
  workspaceId: string;
  plan: Exclude<PlanId, "free" | "enterprise">;
  billingCycle: "monthly" | "yearly";
  billingType: "PIX" | "BOLETO" | "CREDIT_CARD";
  billingName: string;
  billingTaxId: string;
  billingEmail: string;
}

export interface OverageOneTimeChargeRequest {
  workspaceId: string;
  description: string;
  amountCents: number;
  dueDate: string;
  billingType: "PIX" | "BOLETO" | "CREDIT_CARD";
  billingName: string;
  billingTaxId: string;
  billingEmail: string;
  externalReference: string;
}

export interface SaasChargeResult {
  providerCustomerId: string;
  providerSubscriptionId: string | null;
  externalPaymentId: string;
  invoiceUrl: string | null;
  pixQrCode: string | null;
  status: "pending" | "paid";
  amountCents: number;
  dueDate: string;
}

export interface SaasBillingProvider {
  readonly name: string;
  createSubscriptionCharge(input: SaasChargeRequest): Promise<SaasChargeResult>;
  createOneTimeCharge?(input: OverageOneTimeChargeRequest): Promise<SaasChargeResult>;
  verifyPayment(externalPaymentId: string): Promise<{
    paid: boolean;
    status: string;
    amountCents: number;
    subscriptionId?: string | null;
    externalReference?: string | null;
    billingType?: "PIX" | "BOLETO" | "CREDIT_CARD" | null;
    dueDate?: string | null;
    invoiceUrl?: string | null;
  }>;
  cancelSubscription(providerSubscriptionId: string): Promise<void>;
}

/**
 * Implementação SaaS usando Asaas (suporta Pix, Boleto e Cartão de Crédito recorrente).
 * Segredos (ASAAS_SAAS_API_KEY) ficam exclusivamente no servidor.
 */
export class AsaasSaasBillingProvider implements SaasBillingProvider {
  readonly name = "asaas";
  private apiKey: string;
  private baseUrl: string;
  private sandbox: boolean;

  constructor() {
    this.apiKey = process.env.ASAAS_SAAS_API_KEY?.trim() || "";
    this.sandbox = process.env.ASAAS_SAAS_SANDBOX === "true";
    this.baseUrl = this.sandbox
      ? "https://sandbox.asaas.com/api/v3"
      : "https://api.asaas.com/v3";
  }

  private assertConfigured() {
    if (!this.apiKey) {
      throw new Error(
        "ASAAS_SAAS_API_KEY não configurada no servidor para cobrança recorrente."
      );
    }
    if (this.sandbox && this.apiKey.startsWith("$aact_prod_")) {
      throw new Error(
        "Configuração inconsistente: ASAAS_SAAS_SANDBOX=true, mas ASAAS_SAAS_API_KEY é uma chave de produção ($aact_prod_). Use uma chave Sandbox ($aact_hmlg_) nos testes."
      );
    }
    if (!this.sandbox && this.apiKey.startsWith("$aact_hmlg_")) {
      throw new Error(
        "Configuração inconsistente: ASAAS_SAAS_SANDBOX=false, mas ASAAS_SAAS_API_KEY é uma chave Sandbox ($aact_hmlg_)."
      );
    }
  }

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    this.assertConfigured();
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        access_token: this.apiKey,
        "Content-Type": "application/json",
        "User-Agent": "Painefy/1.0",
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
    const data = (await res.json()) as T & {
      errors?: Array<{ description?: string }>;
    };
    if (!res.ok) {
      const msg = data.errors?.[0]?.description || `HTTP ${res.status}`;
      throw new Error(`Asaas SaaS erro: ${msg}`);
    }
    return data;
  }

  private async ensureCustomer(input: {
    billingEmail: string;
    billingName: string;
    billingTaxId: string;
  }): Promise<string> {
    const search = await this.req<{ data?: Array<{ id: string }> }>(
      `/customers?email=${encodeURIComponent(input.billingEmail)}`
    );
    if (search.data && search.data.length > 0) {
      return search.data[0].id;
    }

    const created = await this.req<{ id: string }>("/customers", {
      method: "POST",
      body: JSON.stringify({
        name: input.billingName,
        email: input.billingEmail,
        cpfCnpj: input.billingTaxId.replace(/\D/g, ""),
      }),
    });
    return created.id;
  }

  async createOneTimeCharge(
    input: OverageOneTimeChargeRequest
  ): Promise<SaasChargeResult> {
    const customerId = await this.ensureCustomer(input);
    const asaasBillingType =
      input.billingType === "CREDIT_CARD" ? "UNDEFINED" : input.billingType;

    const payment = await this.req<{
      id: string;
      status: string;
      invoiceUrl?: string;
      bankSlipUrl?: string;
      dueDate?: string;
    }>("/payments", {
      method: "POST",
      body: JSON.stringify({
        customer: customerId,
        billingType: asaasBillingType,
        value: Number((input.amountCents / 100).toFixed(2)),
        dueDate: input.dueDate,
        description: input.description,
        externalReference: input.externalReference,
      }),
    });

    let pixQrCode: string | null = null;
    if (payment.id && input.billingType === "PIX") {
      try {
        const qr = await this.req<{ payload?: string }>(
          `/payments/${payment.id}/pixQrCode`
        );
        pixQrCode = qr.payload ?? null;
      } catch {
        pixQrCode = null;
      }
    }

    const paid =
      payment.status === "RECEIVED" || payment.status === "CONFIRMED";

    return {
      providerCustomerId: customerId,
      providerSubscriptionId: null,
      externalPaymentId: payment.id,
      invoiceUrl: payment.invoiceUrl ?? payment.bankSlipUrl ?? null,
      pixQrCode,
      status: paid ? "paid" : "pending",
      amountCents: input.amountCents,
      dueDate: payment.dueDate ?? input.dueDate,
    };
  }

  async createSubscriptionCharge(
    input: SaasChargeRequest
  ): Promise<SaasChargeResult> {
    const def = PLANS[input.plan];
    const amountCents =
      input.billingCycle === "yearly"
        ? def.priceYearlyMonthlyCents * 12
        : def.priceMonthlyCents;

    const customerId = await this.ensureCustomer(input);
    const nextDueDate = new Date(Date.now() + 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    // Assinatura recorrente no Asaas: para Cartão sem coleta PCI no app, usamos UNDEFINED
    // para que a primeira cobrança gere invoiceUrl segura hospedada pelo Asaas.
    const asaasBillingType =
      input.billingType === "CREDIT_CARD" ? "UNDEFINED" : input.billingType;

    const subscription = await this.req<{ id: string }>("/subscriptions", {
      method: "POST",
      body: JSON.stringify({
        customer: customerId,
        billingType: asaasBillingType,
        value: Number((amountCents / 100).toFixed(2)),
        nextDueDate,
        cycle: input.billingCycle === "yearly" ? "YEARLY" : "MONTHLY",
        description: `Painefy Plano ${def.name} (${input.billingCycle === "yearly" ? "Anual" : "Mensal"})`,
        externalReference: input.workspaceId,
      }),
    });

    // Busca primeira cobrança gerada para disponibilizar QR Code Pix / link imediatamente
    const payments = await this.req<{
      data?: Array<{
        id: string;
        status: string;
        invoiceUrl?: string;
        bankSlipUrl?: string;
        dueDate?: string;
      }>;
    }>(`/subscriptions/${subscription.id}/payments?limit=1`);

    const first = payments.data?.[0];
    let pixQrCode: string | null = null;
    if (first?.id && input.billingType === "PIX") {
      try {
        const qr = await this.req<{ payload?: string }>(
          `/payments/${first.id}/pixQrCode`
        );
        pixQrCode = qr.payload ?? null;
      } catch {
        pixQrCode = null;
      }
    }

    const paid =
      first?.status === "RECEIVED" || first?.status === "CONFIRMED";

    return {
      providerCustomerId: customerId,
      providerSubscriptionId: subscription.id,
      externalPaymentId: first?.id ?? subscription.id,
      invoiceUrl: first?.invoiceUrl ?? first?.bankSlipUrl ?? null,
      pixQrCode,
      status: paid ? "paid" : "pending",
      amountCents,
      dueDate: first?.dueDate ?? nextDueDate,
    };
  }

  async verifyPayment(externalPaymentId: string) {
    const payment = await this.req<{
      id: string;
      status: string;
      value: number;
      subscription?: string;
      externalReference?: string;
      billingType?: string;
      dueDate?: string;
      invoiceUrl?: string;
      bankSlipUrl?: string;
    }>(`/payments/${encodeURIComponent(externalPaymentId)}`);

    const normalizedBillingType: "PIX" | "BOLETO" | "CREDIT_CARD" | null =
      payment.billingType === "PIX" ||
      payment.billingType === "BOLETO" ||
      payment.billingType === "CREDIT_CARD"
        ? payment.billingType
        : null;

    return {
      paid: payment.status === "RECEIVED" || payment.status === "CONFIRMED",
      status: payment.status,
      amountCents: Math.round((payment.value ?? 0) * 100),
      subscriptionId: payment.subscription ?? null,
      externalReference: payment.externalReference ?? null,
      billingType: normalizedBillingType,
      dueDate: payment.dueDate ?? null,
      invoiceUrl: payment.invoiceUrl ?? payment.bankSlipUrl ?? null,
    };
  }

  async cancelSubscription(providerSubscriptionId: string): Promise<void> {
    await this.req(`/subscriptions/${encodeURIComponent(providerSubscriptionId)}`, {
      method: "DELETE",
    });
  }
}

/**
 * Implementação SaaS usando SyncPay (https://docs.syncpayments.com.br/).
 * Autentica via OAuth client_credentials (`POST /api/partner/v1/auth-token`),
 * gera cobrança Pix (`POST /api/partner/v1/cash-in`) e consulta V2 (`GET /api/partner/v2/transactions/{reference_id}`).
 */
export class SyncPaySaasBillingProvider implements SaasBillingProvider {
  readonly name = "syncpay";
  private baseUrl: string;

  constructor() {
    this.baseUrl = getSyncPayBaseUrl();
  }

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const token = await getSyncPayAccessToken({ baseUrl: this.baseUrl });
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });

    const data = (await res.json().catch(() => ({}))) as T & {
      message?: string;
      errors?: Record<string, string[]>;
    };

    if (!res.ok) {
      const firstValidation = data.errors
        ? Object.values(data.errors).flat()[0]
        : undefined;
      const msg = firstValidation || data.message || `HTTP ${res.status}`;
      throw new Error(`SyncPay erro: ${msg}`);
    }
    return data;
  }

  async createSubscriptionCharge(
    input: SaasChargeRequest
  ): Promise<SaasChargeResult> {
    if (input.billingType !== "PIX") {
      throw new Error(
        "Com SyncPay configurado, selecione Pix para gerar o código Copia e Cola instantâneo."
      );
    }

    const plan = PLANS[input.plan];
    const amountCents =
      input.billingCycle === "yearly"
        ? plan.priceYearlyMonthlyCents * 12
        : plan.priceMonthlyCents;
    const amountReais = Number((amountCents / 100).toFixed(2));

    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
    const webhookUrl =
      appUrl && appUrl.startsWith("https://")
        ? `${appUrl}/api/billing/webhooks/syncpay`
        : undefined;

    const cleanDoc = digitsOnly(input.billingTaxId);
    const created = await this.req<{
      message?: string;
      pix_code?: string;
      identifier?: string;
    }>("/api/partner/v1/cash-in", {
      method: "POST",
      body: JSON.stringify({
        amount: amountReais,
        description: `Painefy - Plano ${plan.name} (${
          input.billingCycle === "yearly" ? "Anual" : "Mensal"
        })`,
        ...(webhookUrl ? { webhook_url: webhookUrl } : {}),
        client: {
          name: input.billingName,
          document: cleanDoc,
          email: input.billingEmail,
          phone: "11999999999",
        },
      }),
    });

    if (!created.identifier || !created.pix_code) {
      throw new Error(
        "SyncPay não retornou identifier ou código Pix na geração da cobrança."
      );
    }

    return {
      providerCustomerId: cleanDoc || input.billingEmail,
      providerSubscriptionId: null,
      externalPaymentId: created.identifier,
      invoiceUrl: null,
      pixQrCode: created.pix_code,
      status: "pending",
      amountCents,
      dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10),
    };
  }

  async verifyPayment(externalPaymentId: string) {
    // Respeitar o limite da SyncPay (máx. 5 consultas por transação): usar apenas para validação de webhook / contingência.
    const res = await this.req<{
      data?: {
        transaction?: {
          reference_id?: string;
          status?: string;
          amount?: number;
        };
      };
    }>(`/api/partner/v2/transactions/${encodeURIComponent(externalPaymentId)}`);

    const tx = res.data?.transaction;
    const status = tx?.status ?? "pending";
    return {
      paid: isSyncPayPaidStatus(status),
      status,
      amountCents: Math.round(Number(tx?.amount ?? 0) * 100),
    };
  }

  async cancelSubscription(providerSubscriptionId: string): Promise<void> {
    if (!providerSubscriptionId.trim()) return;
    await this.req(
      `/api/partner/v1/subscriptions/${encodeURIComponent(providerSubscriptionId)}/cancel`,
      {
        method: "PATCH",
        body: JSON.stringify({ reason: "Cancelamento solicitado no Painefy" }),
      }
    ).catch(() => undefined);
  }
}

export function getSaasBillingProvider(): SaasBillingProvider {
  if (getActiveSaasBillingProviderName() === "syncpay") {
    return new SyncPaySaasBillingProvider();
  }
  return new AsaasSaasBillingProvider();
}

function getMonthKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export async function getWorkspaceSubscriptionSummary(
  admin: SupabaseClient,
  workspaceId: string
): Promise<WorkspaceSubscriptionSummary> {
  const { data: existing } = await admin
    .from("workspace_subscriptions")
    .select("*")
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  let sub: WorkspaceSubscriptionRow = (existing as WorkspaceSubscriptionRow | null) ?? {
    workspace_id: workspaceId,
    plan: "free",
    status: "active",
    billing_cycle: "monthly",
    current_period_end: null,
    grace_until: null,
    provider: "asaas",
    provider_customer_id: null,
    provider_subscription_id: null,
    billing_name: null,
    billing_tax_id: null,
    billing_email: null,
    cancel_reason: null,
    canceled_at: null,
  };

  if (!existing) {
    await admin
      .from("workspace_subscriptions")
      .upsert({ workspace_id: workspaceId, plan: "free", status: "active" });
  }

  const now = Date.now();
  const resolved = resolveEffectiveSubscriptionState(sub, now);

  if (resolved.shouldPersistFreeDowngrade) {
    const nowIso = new Date(now).toISOString();
    const nextStatus: SaasSubscriptionStatus =
      resolved.downgradeReason === "grace_expired" ||
      resolved.downgradeReason === "period_ended"
        ? "canceled"
        : "active";

    sub = {
      ...sub,
      plan: "free",
      status: nextStatus,
      current_period_end: null,
      grace_until: null,
      canceled_at:
        nextStatus === "canceled" ? sub.canceled_at ?? nowIso : null,
    };

    await admin
      .from("workspace_subscriptions")
      .update({
        plan: "free",
        status: nextStatus,
        current_period_end: null,
        grace_until: null,
        canceled_at: sub.canceled_at,
        updated_at: nowIso,
      })
      .eq("workspace_id", workspaceId);

    if (resolved.downgradeNotice && resolved.downgradeReason === "grace_expired") {
      await dispatchWorkspaceNotification(admin, {
        workspaceId,
        type: "billing",
        severity: "warning",
        title: "Plano rebaixado para Grátis",
        body: resolved.downgradeNotice,
        linkHref: ROUTES.configuracoesPlano,
        dedupKey: `saas-downgrade-${workspaceId}`,
      });
    }
  }

  const monthKey = getMonthKey();
  const monthStartIso = `${monthKey}-01T00:00:00.000Z`;
  const nowIso = new Date(now).toISOString();

  const { data: commIdsRows } = await admin
    .from("communities")
    .select("id")
    .eq("workspace_id", workspaceId);
  const commIds = (commIdsRows ?? []).map((c) => c.id as string);

  const [
    { count: membersCount },
    { count: pendingInvitesCount },
    { count: keysCount },
    { count: teamCount },
    blueprintRunsRes,
    activeFlowsRes,
    flowSessionsRes,
    contractRes,
    overageSettingsRes,
    pendingOverageInvRes,
    messagesMonthRes,
    eventsMonthRes,
    apiCallsMonthRes,
    mediaAssetsRes,
  ] = await Promise.all([
    admin
      .from("people")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId),
    admin
      .from("workspace_invites")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("status", "pending")
      .or(`expires_at.is.null,expires_at.gt.${nowIso}`),
    admin
      .from("api_keys")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .is("revoked_at", null),
    admin
      .from("workspace_members")
      .select("user_id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId),
    admin
      .from("blueprint_runs")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .gte("created_at", monthStartIso)
      .in("status", ["pendente", "aplicando", "aplicado"]),
    admin
      .from("flows")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("status", "ativo"),
    admin
      .from("flow_sessions")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .gte("criado_em", monthStartIso),
    admin
      .from("enterprise_contracts")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("status", "active")
      .maybeSingle(),
    admin
      .from("workspace_overage_settings")
      .select("*")
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
    admin
      .from("saas_invoices")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("invoice_kind", "overage")
      .in("status", ["pending", "overdue"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    commIds.length > 0
      ? admin
          .from("messages")
          .select("id", { count: "exact", head: true })
          .in("community_id", commIds)
          .gte("created_at", monthStartIso)
      : Promise.resolve({ count: 0 }),
    admin
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .gte("created_at", monthStartIso),
    admin
      .from("audit_logs")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("actor_type", "api_key")
      .gte("created_at", monthStartIso),
    admin
      .from("media_assets")
      .select("size_bytes")
      .eq("workspace_id", workspaceId)
      .limit(500),
  ]);

  const contract = (contractRes.error ? null : contractRes.data) as EnterpriseContractRow | null;
  const defaultSettings: WorkspaceOverageSettingsRow = {
    workspace_id: workspaceId,
    auto_overage_enabled: false,
    monthly_spending_cap_cents: 0,
    approved_extra_blocks: 0,
    suspended_extra_blocks: 0,
    renew_extra_capacity: true,
    grace_days: clampGraceDays(contract?.grace_days),
    financial_state: "em_dia",
    pricing_version: BILLING_PRICING_VERSION,
  };
  const overageSettings = ((overageSettingsRes.error ? null : overageSettingsRes.data) ??
    defaultSettings) as WorkspaceOverageSettingsRow;

  const effectivePlan = resolvePlanWithContract(resolved.effectivePlanId, contract);
  const limits = calculateEffectiveLimits(
    resolved.effectivePlanId,
    contract,
    overageSettings
  );
  const currentMembers = membersCount ?? 0;
  const thresholdLevel = getThresholdAlertLevel(
    currentMembers,
    limits.effectiveMembersLimit
  );
  const pendingOverageInvoice = pendingOverageInvRes.error
    ? null
    : pendingOverageInvRes.data;
  const financialState = resolveOverageFinancialState({
    thresholdLevel,
    settings: overageSettings,
    pendingOverageInvoice,
    recentlyRegularized: overageSettings.financial_state === "regularizado",
    nowMs: now,
  });
  const subscriptionAccessState = resolveSubscriptionAccessState({
    planId: resolved.effectivePlanId,
    subscriptionStatus: sub.status,
    hasPendingOrOverdueOverage: Boolean(pendingOverageInvoice),
  });
  const threeChoices = evaluateThreeChoices({
    planId: resolved.effectivePlanId,
    contract,
    settings: overageSettings,
    currentMembers,
    currentPeriodEnd: sub.current_period_end,
    nowMs: now,
  });

  const storageBytes = (mediaAssetsRes.data ?? []).reduce(
    (acc, row) => acc + Number((row as { size_bytes?: number }).size_bytes ?? 0),
    0
  );
  const storageMb = Number((storageBytes / (1024 * 1024)).toFixed(2));
  const recurringOverageCents = overageSettings.renew_extra_capacity
    ? limits.activeExtraBlocks * limits.overageRule.blockPriceCents
    : 0;

  return {
    subscription: sub,
    effectivePlan,
    enterpriseContract: contract,
    overage: {
      pricingVersion: limits.pricingVersion,
      settings: overageSettings,
      limits,
      financialState,
      subscriptionAccessState,
      thresholdLevel,
      threeChoices,
      nextCycleEstimateCents:
        limits.monthlyBasePriceCents + recurringOverageCents,
    },
    usage: {
      communities: commIds.length,
      members: currentMembers,
      apiKeys: keysCount ?? 0,
      teamMembers: (teamCount ?? 1) + (pendingInvitesCount ?? 0),
      blueprintAppliesMonth: blueprintRunsRes.error ? 0 : (blueprintRunsRes.count ?? 0),
      activeFlows: activeFlowsRes.error ? 0 : (activeFlowsRes.count ?? 0),
      flowSessionsMonth: flowSessionsRes.error ? 0 : (flowSessionsRes.count ?? 0),
      messagesProcessedMonth: messagesMonthRes.count ?? 0,
      automationRunsMonth: eventsMonthRes.count ?? 0,
      apiCallsMonth: apiCallsMonthRes.count ?? 0,
      storageMb,
    },
    downgradeNotice: resolved.downgradeNotice,
  };
}

export async function enforcePlanQuota(
  admin: SupabaseClient,
  workspaceId: string,
  resource:
    | "community"
    | "team_member"
    | "api_key"
    | "webhook"
    | "mcp"
    | "blueprint_apply"
    | "flow_active"
    | "flow_session"
): Promise<{ allowed: boolean; error?: string; summary: WorkspaceSubscriptionSummary }> {
  const summary = await getWorkspaceSubscriptionSummary(admin, workspaceId);
  const { effectivePlan, usage } = summary;

  if (resource === "community" && usage.communities >= effectivePlan.maxCommunities) {
    return {
      allowed: false,
      error: `Limite de ${effectivePlan.maxCommunities} comunidade(s) do plano ${effectivePlan.name} atingido. Faça upgrade em Configurações → Plano.`,
      summary,
    };
  }
  if (resource === "team_member" && usage.teamMembers >= effectivePlan.maxTeamMembers) {
    return {
      allowed: false,
      error: `Limite de ${effectivePlan.maxTeamMembers} membro(s) na equipe do plano ${effectivePlan.name} atingido.`,
      summary,
    };
  }
  if (resource === "api_key" && usage.apiKeys >= effectivePlan.maxApiKeys) {
    return {
      allowed: false,
      error: `Limite de ${effectivePlan.maxApiKeys} chave(s) de API do plano ${effectivePlan.name} atingido.`,
      summary,
    };
  }
  if (resource === "webhook" && !effectivePlan.features.webhooks) {
    return {
      allowed: false,
      error: `Webhooks exigem o plano Criador, Pro ou Enterprise (plano atual: ${effectivePlan.name}).`,
      summary,
    };
  }
  if (resource === "mcp" && !effectivePlan.features.mcp) {
    return {
      allowed: false,
      error: `O servidor MCP exige o plano Criador, Pro ou Enterprise (plano atual: ${effectivePlan.name}).`,
      summary,
    };
  }
  if (
    resource === "blueprint_apply" &&
    usage.blueprintAppliesMonth >= effectivePlan.maxBlueprintAppliesMonth
  ) {
    return {
      allowed: false,
      error: `Limite mensal de ${effectivePlan.maxBlueprintAppliesMonth} aplicação(ões) do Montador de Servidor no plano ${effectivePlan.name} atingido.`,
      summary,
    };
  }
  if (
    resource === "flow_active" &&
    usage.activeFlows >= effectivePlan.maxActiveFlows
  ) {
    return {
      allowed: false,
      error: `Limite de ${effectivePlan.maxActiveFlows} fluxo(s) ativo(s) do plano ${effectivePlan.name} atingido. Pause outro fluxo ou faça upgrade em Configurações → Plano.`,
      summary,
    };
  }
  if (
    resource === "flow_session" &&
    usage.flowSessionsMonth >= effectivePlan.maxFlowSessionsMonth
  ) {
    return {
      allowed: false,
      error: `Limite mensal de ${effectivePlan.maxFlowSessionsMonth} sessões de fluxo do plano ${effectivePlan.name} atingido.`,
      summary,
    };
  }

  return { allowed: true, summary };
}

export async function notifyBillingEmail(opts: {
  email: string;
  subject: string;
  title: string;
  paragraphs: string[];
}) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") || "";
  await sendTransactionalEmail({
    to: opts.email,
    subject: opts.subject,
    title: opts.title,
    paragraphs: opts.paragraphs,
    ctaLabel: appUrl ? "Ver assinatura no painel" : undefined,
    ctaUrl: appUrl ? `${appUrl}${ROUTES.configuracoesPlano}` : undefined,
  });
}
