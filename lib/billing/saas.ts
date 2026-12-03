import type { SupabaseClient } from "@supabase/supabase-js";
import { PLANS, type PlanDefinition, type PlanId } from "@/lib/plans";
import { sendTransactionalEmail } from "@/lib/email/resend";
import { dispatchWorkspaceNotification } from "@/lib/notifications/server";
import { ROUTES } from "@/lib/routes";
import {
  getActiveSaasBillingProviderName,
  getSaasBillingMode,
  isSaasCheckoutEnabled,
  resolveEffectiveSubscriptionState,
  type SaasSubscriptionStatus,
  type WorkspaceSubscriptionRow,
} from "@/lib/billing/logic";
import {
  digitsOnly,
  getSyncPayAccessToken,
  getSyncPayBaseUrl,
  isSyncPayPaidStatus,
} from "@/lib/billing/syncpay";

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
}

export interface WorkspaceSubscriptionSummary {
  subscription: WorkspaceSubscriptionRow;
  effectivePlan: PlanDefinition;
  usage: WorkspaceUsageStats;
  downgradeNotice: string | null;
}

export interface SaasChargeRequest {
  workspaceId: string;
  plan: Exclude<PlanId, "free">;
  billingCycle: "monthly" | "yearly";
  billingType: "PIX" | "BOLETO" | "CREDIT_CARD";
  billingName: string;
  billingTaxId: string;
  billingEmail: string;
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

  private async ensureCustomer(input: SaasChargeRequest): Promise<string> {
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
  const [
    { count: commCount },
    { count: membersCount },
    { count: pendingInvitesCount },
    { count: keysCount },
    { count: teamCount },
    blueprintRunsRes,
    activeFlowsRes,
    flowSessionsRes,
  ] = await Promise.all([
    admin
      .from("communities")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId),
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
  ]);

  return {
    subscription: sub,
    effectivePlan: PLANS[resolved.effectivePlanId] ?? PLANS.free,
    usage: {
      communities: commCount ?? 0,
      members: membersCount ?? 0,
      apiKeys: keysCount ?? 0,
      teamMembers: (teamCount ?? 1) + (pendingInvitesCount ?? 0),
      blueprintAppliesMonth: blueprintRunsRes.error ? 0 : (blueprintRunsRes.count ?? 0),
      activeFlows: activeFlowsRes.error ? 0 : (activeFlowsRes.count ?? 0),
      flowSessionsMonth: flowSessionsRes.error ? 0 : (flowSessionsRes.count ?? 0),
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
      error: `Webhooks exigem o plano Criador ou Pro (plano atual: ${effectivePlan.name}).`,
      summary,
    };
  }
  if (resource === "mcp" && !effectivePlan.features.mcp) {
    return {
      allowed: false,
      error: `O servidor MCP exige o plano Criador ou Pro (plano atual: ${effectivePlan.name}).`,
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
