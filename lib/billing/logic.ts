import type { PlanId } from "@/lib/plans";

export type SaasSubscriptionStatus = "active" | "past_due" | "canceled";

export interface WorkspaceSubscriptionRow {
  workspace_id: string;
  plan: PlanId;
  status: SaasSubscriptionStatus | string;
  billing_cycle: "monthly" | "yearly";
  current_period_end: string | null;
  grace_until: string | null;
  provider: string;
  provider_customer_id: string | null;
  provider_subscription_id: string | null;
  billing_name: string | null;
  billing_tax_id: string | null;
  billing_email: string | null;
  cancel_reason: string | null;
  canceled_at: string | null;
}

export interface ResolvedSubscriptionState {
  effectivePlanId: PlanId;
  shouldPersistFreeDowngrade: boolean;
  downgradeNotice: string | null;
  downgradeReason: "grace_expired" | "period_ended" | "unconfirmed" | null;
}

/**
 * Resolve o plano efetivo do workspace sem confiar apenas na coluna `plan`:
 * - `active` com plano pago e `current_period_end` definido -> mantém plano pago.
 * - `canceled` com pagamento confirmado -> mantém plano pago até `current_period_end`; após vencer -> `free`.
 * - `past_due` -> mantém plano pago durante os 3 dias de tolerância (`grace_until`); após vencer -> `free`.
 * - Qualquer outro caso sem pagamento confirmado -> `free`.
 */
export function resolveEffectiveSubscriptionState(
  sub: Pick<
    WorkspaceSubscriptionRow,
    "plan" | "status" | "current_period_end" | "grace_until"
  >,
  nowMs = Date.now()
): ResolvedSubscriptionState {
  const rawPlan: PlanId =
    sub.plan === "creator" ||
    sub.plan === "pro" ||
    sub.plan === "enterprise"
      ? sub.plan
      : "free";

  if (rawPlan === "free") {
    return {
      effectivePlanId: "free",
      shouldPersistFreeDowngrade: sub.status !== "active" && sub.status !== "canceled",
      downgradeNotice: null,
      downgradeReason: null,
    };
  }

  const periodEndMs = sub.current_period_end
    ? new Date(sub.current_period_end).getTime()
    : Number.NaN;
  const graceUntilMs = sub.grace_until
    ? new Date(sub.grace_until).getTime()
    : Number.NaN;

  if (sub.status === "active") {
    // Sem current_period_end significa que não há ciclo pago confirmado
    if (!Number.isFinite(periodEndMs)) {
      return {
        effectivePlanId: "free",
        shouldPersistFreeDowngrade: true,
        downgradeNotice: null,
        downgradeReason: "unconfirmed",
      };
    }

    return {
      effectivePlanId: rawPlan,
      shouldPersistFreeDowngrade: false,
      downgradeNotice: null,
      downgradeReason: null,
    };
  }

  if (sub.status === "canceled") {
    if (Number.isFinite(periodEndMs) && periodEndMs > nowMs) {
      return {
        effectivePlanId: rawPlan,
        shouldPersistFreeDowngrade: false,
        downgradeNotice: null,
        downgradeReason: null,
      };
    }

    return {
      effectivePlanId: "free",
      shouldPersistFreeDowngrade: true,
      downgradeNotice:
        "O ciclo pago da sua assinatura cancelada chegou ao fim. Seu workspace voltou automaticamente para o plano Grátis.",
      downgradeReason: "period_ended",
    };
  }

  if (sub.status === "past_due") {
    if (Number.isFinite(graceUntilMs) && graceUntilMs > nowMs) {
      return {
        effectivePlanId: rawPlan,
        shouldPersistFreeDowngrade: false,
        downgradeNotice: null,
        downgradeReason: null,
      };
    }

    return {
      effectivePlanId: "free",
      shouldPersistFreeDowngrade: true,
      downgradeNotice:
        "Após 3 dias de tolerância sem confirmação do pagamento, seu workspace foi rebaixado para o plano Grátis.",
      downgradeReason: "grace_expired",
    };
  }

  // Qualquer outro status legado (ex.: trialing) ou não confirmado volta para Grátis
  return {
    effectivePlanId: "free",
    shouldPersistFreeDowngrade: true,
    downgradeNotice: null,
    downgradeReason: "unconfirmed",
  };
}

export type SaasWebhookDecision =
  | "idempotent_paid"
  | "activate_paid"
  | "mark_overdue"
  | "mark_refunded"
  | "ignore";

/**
 * Decide a transição do webhook Asaas do SaaS garantindo idempotência em faturas já pagas.
 */
export function evaluateSaasWebhookAction(input: {
  verifiedPaid: boolean;
  verifiedStatus: string;
  currentInvoiceStatus: string;
  payloadEvent?: string | null;
}): SaasWebhookDecision {
  const statusUpper = String(input.verifiedStatus ?? "").toUpperCase();
  const eventUpper = String(input.payloadEvent ?? "").toUpperCase();

  if (
    statusUpper === "REFUNDED" ||
    statusUpper === "CHARGEBACK_REQUESTED" ||
    eventUpper === "PAYMENT_REFUNDED" ||
    eventUpper === "PAYMENT_CHARGEBACK_REQUESTED"
  ) {
    return input.currentInvoiceStatus === "refunded"
      ? "ignore"
      : "mark_refunded";
  }

  if (input.verifiedPaid && input.currentInvoiceStatus === "paid") {
    return "idempotent_paid";
  }
  if (input.verifiedPaid) {
    return "activate_paid";
  }
  if (eventUpper === "PAYMENT_OVERDUE" || statusUpper === "OVERDUE") {
    return "mark_overdue";
  }
  return "ignore";
}

/**
 * Estende a validade a partir do fim do ciclo vigente em renovações antecipadas,
 * ou a partir de agora em upgrades/novas ativações.
 */
export function computeRenewedPeriodEnd(input: {
  currentPlan: string;
  targetPlan: string;
  currentPeriodEnd: string | null;
  cycleDays: number;
  nowMs?: number;
}): string {
  const nowMs = input.nowMs ?? Date.now();
  const existingEndMs = input.currentPeriodEnd
    ? new Date(input.currentPeriodEnd).getTime()
    : 0;
  const baseMs =
    input.currentPlan === input.targetPlan &&
    Number.isFinite(existingEndMs) &&
    existingEndMs > nowMs
      ? existingEndMs
      : nowMs;
  return new Date(baseMs + input.cycleDays * 24 * 60 * 60 * 1000).toISOString();
}

export type SaasBillingProviderName = "syncpay" | "asaas";

export function getActiveSaasBillingProviderName(
  env: NodeJS.ProcessEnv = process.env
): SaasBillingProviderName {
  const explicit = env.SAAS_BILLING_PROVIDER?.trim().toLowerCase();
  if (explicit === "syncpay") return "syncpay";
  if (explicit === "asaas") return "asaas";
  if (env.SYNCPAY_CLIENT_ID?.trim() && env.SYNCPAY_CLIENT_SECRET?.trim()) {
    return "syncpay";
  }
  return "asaas";
}

export function isSaasCheckoutEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.BILLING_BETA_FREE_ONLY === "true") {
    return false;
  }
  const provider = getActiveSaasBillingProviderName(env);
  if (provider === "syncpay") {
    return Boolean(
      env.SYNCPAY_CLIENT_ID?.trim() && env.SYNCPAY_CLIENT_SECRET?.trim()
    );
  }
  return Boolean(env.ASAAS_SAAS_API_KEY?.trim());
}

export function getSaasBillingMode(
  env: NodeJS.ProcessEnv = process.env
): "disabled" | "sandbox" | "production" {
  if (!isSaasCheckoutEnabled(env)) {
    return "disabled";
  }
  const provider = getActiveSaasBillingProviderName(env);
  if (provider === "syncpay") {
    return "production";
  }
  return env.ASAAS_SAAS_SANDBOX === "true" ? "sandbox" : "production";
}
