"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  PlusCircle,
  QrCode,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import {
  PLAN_LIST,
  PLANS,
  formatCurrencyBrlCents,
  formatPlanPriceBrl,
  type PlanDefinition,
  type PlanId,
} from "@/lib/plans";
import type {
  EnterpriseContractRow,
  FinancialState,
  SubscriptionAccessState,
  ThreeChoicesEvaluation,
  WorkspaceOverageSettingsRow,
  EffectiveWorkspaceLimits,
} from "@/lib/billing/overages";
import { ROUTES } from "@/lib/routes";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";

interface InvoiceRow {
  id: string;
  plan: string;
  billing_cycle: string;
  billing_type: string;
  amount_cents: number;
  status: string;
  invoice_url: string | null;
  pix_qr_code: string | null;
  due_date: string | null;
  created_at: string;
  invoice_kind?: "subscription" | "overage";
  additional_blocks?: number;
  grace_days?: number | null;
  grace_until?: string | null;
}

interface BillingPayload {
  subscription: {
    plan: PlanId;
    status: "active" | "past_due" | "canceled";
    billing_cycle: "monthly" | "yearly";
    current_period_end: string | null;
    grace_until: string | null;
    billing_name: string | null;
    billing_tax_id: string | null;
    billing_email: string | null;
  };
  effectivePlan: PlanDefinition;
  enterpriseContract?: EnterpriseContractRow | null;
  overage?: {
    pricingVersion: string;
    settings: WorkspaceOverageSettingsRow;
    limits: EffectiveWorkspaceLimits;
    financialState: FinancialState;
    subscriptionAccessState: SubscriptionAccessState;
    thresholdLevel: 0 | 80 | 90 | 100;
    threeChoices: ThreeChoicesEvaluation;
    nextCycleEstimateCents: number;
  };
  usage: {
    communities: number;
    members: number;
    apiKeys: number;
    teamMembers: number;
    activeFlows: number;
    flowSessionsMonth?: number;
    messagesProcessedMonth?: number;
    automationRunsMonth?: number;
    apiCallsMonth?: number;
    storageMb?: number;
  };
  downgradeNotice: string | null;
  invoices: InvoiceRow[];
  pendingInvoice: InvoiceRow | null;
  pendingOverageInvoice?: InvoiceRow | null;
  canManage: boolean;
}

const FINANCIAL_STATE_LABELS: Record<FinancialState, { label: string; variant: "success" | "warning" | "error" | "primary" | "neutral" }> = {
  em_dia: { label: "Em dia", variant: "success" },
  proximo_do_limite: { label: "Próximo do limite", variant: "warning" },
  excedente_autorizado: { label: "Excedente autorizado", variant: "primary" },
  fatura_pendente: { label: "Fatura pendente", variant: "warning" },
  em_tolerancia: { label: "Em tolerância", variant: "warning" },
  excedente_suspenso: { label: "Excedente suspenso", variant: "error" },
  regularizado: { label: "Regularizado", variant: "success" },
};

const SUB_ACCESS_LABELS: Record<SubscriptionAccessState, string> = {
  assinatura_ativa: "Assinatura principal ativa",
  excedente_pendente: "Assinatura ativa · Excedente pendente",
  assinatura_vencida: "Assinatura principal vencida",
  assinatura_cancelada: "Assinatura cancelada",
};

const CANCEL_REASONS = [
  "Preço acima do orçamento",
  "Não utilizei todos os recursos",
  "Faltou alguma integração específica",
  "Vou pausar minha comunidade temporariamente",
  "Outro motivo",
];

const INVOICE_STATUS_LABELS: Record<string, string> = {
  paid: "Paga",
  pending: "Aguardando pagamento",
  overdue: "Vencida",
  canceled: "Cancelada",
  refunded: "Reembolsada",
};

function UsageMeter({
  label,
  current,
  limit,
}: {
  label: string;
  current: number;
  limit: number;
}) {
  const pct = limit > 0 ? Math.min(100, Math.round((current / limit) * 100)) : 0;
  return (
    <div className="space-y-1.5 rounded-2xl border border-border-default bg-surface p-3.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-text-secondary">{label}</span>
        <span className="font-mono font-semibold text-text-primary">
          {current}/{limit}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
        <div
          className={
            pct >= 90
              ? "h-full rounded-full bg-error"
              : pct >= 70
                ? "h-full rounded-full bg-warning"
                : "h-full rounded-full bg-accent"
          }
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function BillingPlanClient() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<BillingPayload | null>(null);

  const [billingName, setBillingName] = useState("");
  const [billingTaxId, setBillingTaxId] = useState("");
  const [billingEmail, setBillingEmail] = useState("");
  const [savingBilling, setSavingBilling] = useState(false);

  const [selectedCycle, setSelectedCycle] = useState<"monthly" | "yearly">("monthly");
  const [billingType, setBillingType] = useState<"PIX" | "BOLETO" | "CREDIT_CARD">("PIX");
  const [subscribingPlan, setSubscribingPlan] = useState<string | null>(null);
  const [cancelingPending, setCancelingPending] = useState(false);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState(CANCEL_REASONS[0]);
  const [canceling, setCanceling] = useState(false);
  const [pixQrDataUrl, setPixQrDataUrl] = useState<string | null>(null);

  // Controle de gastos e compra de excedentes (Etapas 4, 5, 6 e 9)
  const [autoOverageEnabled, setAutoOverageEnabled] = useState(false);
  const [capReais, setCapReais] = useState("50");
  const [graceDaysInput, setGraceDaysInput] = useState(5);
  const [renewExtraCapacity, setRenewExtraCapacity] = useState(true);
  const [settingsConsent, setSettingsConsent] = useState(false);
  const [savingOverageSettings, setSavingOverageSettings] = useState(false);

  const [buyOverageOpen, setBuyOverageOpen] = useState(false);
  const [requestedBlocks, setRequestedBlocks] = useState(1);
  const [buyConsentConfirmed, setBuyConsentConfirmed] = useState(false);
  const [buyingOverage, setBuyingOverage] = useState(false);
  const [overagePreview, setOveragePreview] = useState<ThreeChoicesEvaluation | null>(null);
  const [showContinueWithoutPaying, setShowContinueWithoutPaying] = useState(false);

  const loadBilling = useCallback(async (silent = false, swr = false) => {
    const cacheKey = "billing_subscription";
    try {
      if (swr) {
        const hit = readPanelCache<BillingPayload>(cacheKey, 45_000);
        if (hit) {
          setData(hit.data);
          setBillingName(hit.data.subscription.billing_name ?? "");
          setBillingTaxId(hit.data.subscription.billing_tax_id ?? "");
          setBillingEmail(hit.data.subscription.billing_email ?? "");
          setLoading(false);
          if (hit.isFresh && !hit.data.pendingInvoice) return;
        } else if (!silent) {
          setLoading(true);
        }
      } else if (!silent) {
        setLoading(true);
      }
      const res = await fetch("/api/billing/subscription", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as BillingPayload;
      setData(json);
      writePanelCache(cacheKey, json);
      if (!silent) {
        setBillingName(json.subscription.billing_name ?? "");
        setBillingTaxId(json.subscription.billing_tax_id ?? "");
        setBillingEmail(json.subscription.billing_email ?? "");
        if (json.overage?.settings) {
          setAutoOverageEnabled(json.overage.settings.auto_overage_enabled);
          setCapReais(
            String(Math.round((json.overage.settings.monthly_spending_cap_cents ?? 0) / 100))
          );
          setGraceDaysInput(json.overage.settings.grace_days ?? 5);
          setRenewExtraCapacity(json.overage.settings.renew_extra_capacity);
        }
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBilling(false, true);
  }, [loadBilling]);

  useEffect(() => {
    const onFocusOrVisible = () => {
      if (document.visibilityState === "visible") {
        void loadBilling(true);
      }
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [loadBilling]);

  const hasPendingInvoice = Boolean(data?.pendingInvoice);
  useEffect(() => {
    if (!hasPendingInvoice) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadBilling(true);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [hasPendingInvoice, loadBilling]);

  const pendingPixPayload = data?.pendingInvoice?.pix_qr_code?.trim() ?? "";
  useEffect(() => {
    let cancelled = false;
    if (!pendingPixPayload) {
      setPixQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(pendingPixPayload, {
      width: 176,
      margin: 1,
      errorCorrectionLevel: "M",
    })
      .then((url) => {
        if (!cancelled) setPixQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPixQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pendingPixPayload]);

  async function handleSubscribe(plan: "creator" | "pro") {
    if (!billingName.trim() || !billingTaxId.trim() || !billingEmail.trim()) {
      toast({
        type: "error",
        title: "Preencha os dados de cobrança",
        description: "Informe nome/razão social, CPF/CNPJ e e-mail antes de assinar.",
      });
      return;
    }

    try {
      setSubscribingPlan(plan);
      const res = await fetch("/api/billing/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "subscribe",
          plan,
          billingCycle: selectedCycle,
          billingType,
          billingName,
          billingTaxId,
          billingEmail,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        charge?: { status?: "pending" | "paid" };
      };
      if (!res.ok) throw new Error(json.error || "Erro ao gerar cobrança.");
      toast({
        type: "success",
        title:
          json.charge?.status === "paid"
            ? "Assinatura confirmada"
            : "Cobrança gerada",
        description:
          json.charge?.status === "paid"
            ? "Seu plano já foi atualizado com os novos limites."
            : "Efetue o pagamento abaixo. O plano é liberado automaticamente após a confirmação.",
      });
      await loadBilling();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao assinar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSubscribingPlan(null);
    }
  }

  async function handleCancelPending() {
    try {
      setCancelingPending(true);
      const res = await fetch("/api/billing/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel_pending" }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Erro ao cancelar cobrança.");
      toast({
        type: "success",
        title: "Cobrança pendente cancelada",
      });
      await loadBilling();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCancelingPending(false);
    }
  }

  async function handleSaveBillingInfo(e: FormEvent) {
    e.preventDefault();
    try {
      setSavingBilling(true);
      const res = await fetch("/api/billing/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_billing_info",
          billingName,
          billingTaxId,
          billingEmail,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Erro ao salvar.");
      toast({ type: "success", title: "Dados de cobrança salvos" });
      await loadBilling();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingBilling(false);
    }
  }

  async function handleCancel() {
    try {
      setCanceling(true);
      const res = await fetch("/api/billing/subscription", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason }),
      });
      const json = (await res.json()) as {
        error?: string;
        activeUntil?: string | null;
      };
      if (!res.ok) throw new Error(json.error || "Erro ao cancelar.");
      toast({
        type: "success",
        title: "Assinatura cancelada",
        description: json.activeUntil
          ? `Você mantém os limites do plano até ${new Date(json.activeUntil).toLocaleDateString("pt-BR")}.`
          : "Seu workspace retornou ao plano Grátis.",
      });
      setCancelOpen(false);
      await loadBilling();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao cancelar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCanceling(false);
    }
  }

  async function copyPixCode(code: string) {
    await navigator.clipboard.writeText(code);
    toast({ type: "success", title: "Código Pix copiado" });
  }

  async function refreshOveragePreview(blocks: number) {
    try {
      const res = await fetch("/api/billing/overages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", requestedBlocks: blocks }),
      });
      if (!res.ok) return;
      const json = (await res.json()) as { preview?: ThreeChoicesEvaluation };
      if (json.preview) setOveragePreview(json.preview);
    } catch {
      // Silencioso no preview
    }
  }

  async function handleSaveOverageSettings(e: FormEvent) {
    e.preventDefault();
    try {
      setSavingOverageSettings(true);
      const capCents = Math.max(0, Math.round(Number(capReais || 0) * 100));
      const res = await fetch("/api/billing/overages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_settings",
          autoOverageEnabled,
          monthlySpendingCapCents: capCents,
          renewExtraCapacity,
          graceDays: graceDaysInput,
          consentConfirmed: settingsConsent || !autoOverageEnabled,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Erro ao salvar regras de excedente.");
      toast({ type: "success", title: "Controle de gastos salvo" });
      await loadBilling();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao atualizar controle",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingOverageSettings(false);
    }
  }

  async function handleDisableOverageRenewal() {
    try {
      setSavingOverageSettings(true);
      const res = await fetch("/api/billing/overages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disable_renewal" }),
      });
      const json = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || "Erro ao desativar renovação.");
      toast({
        type: "success",
        title: "Renovação de excedente desativada",
        description: json.message,
      });
      await loadBilling();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingOverageSettings(false);
    }
  }

  async function handleAuthorizeOverageBlocks() {
    try {
      setBuyingOverage(true);
      const capCents = Math.max(0, Math.round(Number(capReais || 0) * 100));
      const res = await fetch("/api/billing/overages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "authorize_blocks",
          requestedBlocks,
          monthlySpendingCapCents: capCents > 0 ? capCents : undefined,
          graceDays: graceDaysInput,
          billingType,
          billingName: billingName || undefined,
          billingTaxId: billingTaxId || undefined,
          billingEmail: billingEmail || undefined,
          consentConfirmed: buyConsentConfirmed,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Não foi possível autorizar excedente.");
      toast({
        type: "success",
        title: "Fatura de excedente gerada",
        description: "A capacidade será liberada após a confirmação automática do pagamento.",
      });
      setBuyOverageOpen(false);
      setBuyConsentConfirmed(false);
      await loadBilling();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao contratar capacidade",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBuyingOverage(false);
    }
  }

  async function handleCancelPendingOverage(invoiceId: string) {
    try {
      const res = await fetch("/api/billing/overages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel_pending_overage", invoiceId }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Erro ao cancelar fatura.");
      toast({ type: "success", title: "Fatura de excedente cancelada" });
      await loadBilling();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  if (loading || !data) {
    return (
      <Card padding="lg" className="space-y-4">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-28 w-full" />
      </Card>
    );
  }

  const {
    subscription,
    effectivePlan,
    usage,
    invoices,
    pendingInvoice,
    pendingOverageInvoice,
    overage,
    canManage,
    downgradeNotice,
  } = data;

  const isCanceledWithActivePeriod =
    subscription.status === "canceled" && effectivePlan.id !== "free";

  const pendingTargetPlan =
    pendingInvoice &&
    (pendingInvoice.plan === "creator" || pendingInvoice.plan === "pro")
      ? PLANS[pendingInvoice.plan]
      : null;

  const limits = overage?.limits;
  const activeChoices = overagePreview ?? overage?.threeChoices ?? null;
  const financialMeta = overage
    ? FINANCIAL_STATE_LABELS[overage.financialState]
    : FINANCIAL_STATE_LABELS.em_dia;

  return (
    <div className="space-y-6">
      {downgradeNotice && (
        <div className="flex items-start gap-3 rounded-3xl border border-warning/30 bg-warning-soft p-4 text-sm text-text-primary">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <p>{downgradeNotice}</p>
        </div>
      )}

      {/* Aguardando pagamento */}
      {pendingInvoice && (
        <Card padding="lg" className="space-y-4 border-warning/40 bg-warning-soft/40">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-warning" />
                <Badge variant="warning">Aguardando pagamento</Badge>
                <span className="text-sm font-semibold text-text-primary">
                  Plano {pendingTargetPlan?.name ?? pendingInvoice.plan} · R${" "}
                  {(pendingInvoice.amount_cents / 100).toFixed(2)} (
                  {pendingInvoice.billing_type})
                </span>
              </div>
              <p className="text-xs text-text-secondary">
                Seu workspace permanece no plano {effectivePlan.name} até a
                confirmação automática do pagamento.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {pendingInvoice.invoice_url && (
                <a
                  href={pendingInvoice.invoice_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Button
                    variant="primary"
                    size="sm"
                    rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
                  >
                    {pendingInvoice.billing_type === "CREDIT_CARD"
                      ? "Pagar com cartão"
                      : pendingInvoice.billing_type === "BOLETO"
                        ? "Abrir boleto"
                        : "Pagar fatura"}
                  </Button>
                </a>
              )}
              {canManage && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-error hover:bg-error-soft"
                  loading={cancelingPending}
                  onClick={handleCancelPending}
                >
                  Cancelar cobrança
                </Button>
              )}
            </div>
          </div>

          {pendingInvoice.pix_qr_code ? (
            <div className="flex flex-col gap-4 rounded-2xl border border-border-default bg-primary p-4 sm:flex-row sm:items-center">
              <div className="flex h-40 w-40 shrink-0 items-center justify-center self-center rounded-2xl border border-border-default bg-white p-2.5 sm:self-auto">
                {pixQrDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={pixQrDataUrl}
                    alt="QR Code Pix"
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <QrCode className="h-10 w-10 text-neutral-400" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2.5">
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wider text-text-secondary">
                    QR Code e Pix Copia e Cola
                  </p>
                  <p className="mt-0.5 text-xs text-text-secondary">
                    Escaneie o QR Code no aplicativo do seu banco ou copie o código abaixo. A liberação ocorre automaticamente.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-default bg-surface px-3 py-2">
                  <p className="min-w-0 flex-1 truncate font-mono text-xs text-text-primary">
                    {pendingInvoice.pix_qr_code}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Copy className="h-3.5 w-3.5" />}
                    onClick={() => void copyPixCode(pendingInvoice.pix_qr_code!)}
                  >
                    Copiar Pix
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            pendingInvoice.invoice_url && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-default bg-primary p-3.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-text-secondary">
                    {pendingInvoice.billing_type === "CREDIT_CARD"
                      ? "Pagamento com Cartão de Crédito"
                      : "Pagamento da Fatura"}
                  </p>
                  <p className="mt-1 text-xs text-text-secondary">
                    {pendingInvoice.billing_type === "CREDIT_CARD"
                      ? 'Clique em "Pagar com cartão" para inserir os dados do cartão com segurança na página da fatura (Asaas). Após a aprovação, o plano ativa automaticamente.'
                      : "Abra a fatura no botão acima para concluir o pagamento e liberar o plano automaticamente."}
                  </p>
                </div>
              </div>
            )
          )}
        </Card>
      )}

      {/* Aguardando pagamento de excedente */}
      {pendingOverageInvoice && (
        <Card padding="lg" className="space-y-3 border-warning/40 bg-warning-soft/30">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Clock className="h-4 w-4 text-warning" />
                <Badge variant={pendingOverageInvoice.status === "overdue" ? "error" : "warning"}>
                  {pendingOverageInvoice.status === "overdue"
                    ? "Excedente em tolerância"
                    : "Fatura de excedente pendente"}
                </Badge>
                <span className="text-sm font-semibold text-text-primary">
                  +{pendingOverageInvoice.additional_blocks ?? 0} bloco(s) ·{" "}
                  {formatCurrencyBrlCents(pendingOverageInvoice.amount_cents)}
                </span>
              </div>
              <p className="text-xs text-text-secondary">
                Prazo de tolerância:{" "}
                {pendingOverageInvoice.grace_until
                  ? `até ${new Date(pendingOverageInvoice.grace_until).toLocaleDateString("pt-BR")} (${pendingOverageInvoice.grace_days ?? 5} dias)`
                  : `${pendingOverageInvoice.grace_days ?? 5} dias`}
                . Sua assinatura principal e seus bots permanecem ativos normalmente.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {pendingOverageInvoice.invoice_url && (
                <a
                  href={pendingOverageInvoice.invoice_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Button variant="primary" size="sm" rightIcon={<ExternalLink className="h-3.5 w-3.5" />}>
                    Pagar excedente
                  </Button>
                </a>
              )}
              {pendingOverageInvoice.pix_qr_code && (
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Copy className="h-3.5 w-3.5" />}
                  onClick={() => void copyPixCode(pendingOverageInvoice.pix_qr_code!)}
                >
                  Copiar Pix
                </Button>
              )}
              {canManage && pendingOverageInvoice.status === "pending" && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-error hover:bg-error-soft"
                  onClick={() => void handleCancelPendingOverage(pendingOverageInvoice.id)}
                >
                  Cancelar fatura
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Uso e limites (Etapa 4, 5 e 9) */}
      <Card padding="lg" className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
              Uso e limites
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold text-text-primary">
                Plano atual: {effectivePlan.name}
              </h2>
              <Badge variant={financialMeta.variant}>{financialMeta.label}</Badge>
              {overage && (
                <Badge variant="neutral">
                  {SUB_ACCESS_LABELS[overage.subscriptionAccessState]}
                </Badge>
              )}
            </div>
            <p className="mt-1 text-sm text-text-secondary">
              {isCanceledWithActivePeriod && subscription.current_period_end
                ? `Assinatura cancelada sem renovação. Você mantém acesso ao plano ${effectivePlan.name} até ${new Date(subscription.current_period_end).toLocaleDateString("pt-BR")}.`
                : subscription.current_period_end && effectivePlan.id !== "free"
                  ? `Ciclo vigente até ${new Date(subscription.current_period_end).toLocaleDateString("pt-BR")}.`
                  : effectivePlan.tagline}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManage && overage?.limits.overageRule.allowed && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<PlusCircle className="h-4 w-4" />}
                onClick={() => {
                  const rec = Math.max(1, overage.threeChoices.optionB.recommendedBlocks || 1);
                  setRequestedBlocks(rec);
                  void refreshOveragePreview(rec);
                  setBuyOverageOpen(true);
                }}
              >
                Comprar capacidade adicional
              </Button>
            )}
            <a href="#historico-faturas">
              <Button variant="secondary" size="sm">
                Consultar faturas
              </Button>
            </a>
            {canManage &&
              effectivePlan.id !== "free" &&
              subscription.status !== "canceled" && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-error hover:bg-error-soft"
                  leftIcon={<XCircle className="h-4 w-4" />}
                  onClick={() => setCancelOpen(true)}
                >
                  Cancelar assinatura
                </Button>
              )}
          </div>
        </div>

        {/* Avisos discretos 80%, 90% e 100% */}
        {overage && overage.thresholdLevel >= 80 && (
          <div className="rounded-2xl border border-warning/35 bg-warning-soft/35 p-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                <div className="space-y-1">
                  <p className="font-semibold text-text-primary">
                    {overage.thresholdLevel >= 100
                      ? "Capacidade de membros monitorados atingida (100%)"
                      : `Consumo de membros monitorados atingiu ${overage.thresholdLevel}% do limite`}
                  </p>
                  <p className="text-text-secondary">
                    O Painefy nunca expulsa membros das comunidades nem desconecta seus bots. Escolha como deseja prosseguir:
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowContinueWithoutPaying((v) => !v)}
                >
                  Continuar sem pagar
                </Button>
                {overage.limits.overageRule.allowed && canManage && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const rec = Math.max(1, overage.threeChoices.optionB.recommendedBlocks || 1);
                      setRequestedBlocks(rec);
                      void refreshOveragePreview(rec);
                      setBuyOverageOpen(true);
                    }}
                  >
                    Ativar capacidade adicional
                  </Button>
                )}
                {overage.threeChoices.optionC.available && (
                  <Link
                    href={
                      overage.threeChoices.optionC.requiresContactSales
                        ? `${ROUTES.contato}?plano=enterprise`
                        : "#escolher-plano"
                    }
                  >
                    <Button size="sm" variant="secondary" rightIcon={<ArrowUpRight className="h-3.5 w-3.5" />}>
                      Comparar upgrade ({overage.threeChoices.optionC.nextPlanName})
                    </Button>
                  </Link>
                )}
              </div>
            </div>

            {showContinueWithoutPaying && (
              <div className="mt-3 grid gap-3 border-t border-border-default pt-3 sm:grid-cols-2">
                <div>
                  <p className="font-semibold text-text-primary">Continua funcionando normalmente:</p>
                  <ul className="mt-1 space-y-1 text-text-secondary">
                    {overage.threeChoices.optionA.preservedCapabilities.map((item) => (
                      <li key={item}>• {item}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="font-semibold text-text-primary">O que fica limitado sem excedente:</p>
                  <ul className="mt-1 space-y-1 text-text-secondary">
                    {overage.threeChoices.optionA.limitedCapabilities.map((item) => (
                      <li key={item}>• {item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Resumo financeiro & capacidade contratada */}
        {overage && limits && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-border-default bg-surface p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-text-secondary">
                Limite contratado + extra
              </p>
              <p className="mt-1 text-lg font-semibold text-text-primary">
                {limits.effectiveMembersLimit.toLocaleString("pt-BR")} membros
              </p>
              <p className="text-[11px] text-text-secondary">
                Base {limits.baseMembersLimit.toLocaleString("pt-BR")} +{" "}
                {limits.extraMembersCapacity.toLocaleString("pt-BR")} adicionais (
                {limits.activeExtraBlocks} bloco(s))
              </p>
            </div>
            <div className="rounded-2xl border border-border-default bg-surface p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-text-secondary">
                Excedentes autorizados
              </p>
              <p className="mt-1 text-lg font-semibold text-text-primary">
                {overage.settings.auto_overage_enabled ? "Automático ativo" : "Sob solicitação"}
              </p>
              <p className="text-[11px] text-text-secondary">
                {overage.settings.renew_extra_capacity
                  ? "Renovação mensal habilitada"
                  : "Renovação desativada para o próximo ciclo"}
              </p>
            </div>
            <div className="rounded-2xl border border-border-default bg-surface p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-text-secondary">
                Teto mensal configurado
              </p>
              <p className="mt-1 text-lg font-semibold text-text-primary">
                {overage.settings.monthly_spending_cap_cents > 0
                  ? formatCurrencyBrlCents(overage.settings.monthly_spending_cap_cents)
                  : "Não definido"}
              </p>
              <p className="text-[11px] text-text-secondary">
                Tolerância configurada: {overage.settings.grace_days} dias
              </p>
            </div>
            <div className="rounded-2xl border border-border-default bg-surface p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-text-secondary">
                Previsão próxima cobrança
              </p>
              <p className="mt-1 text-lg font-semibold text-text-primary">
                {formatCurrencyBrlCents(overage.nextCycleEstimateCents)}
              </p>
              <p className="text-[11px] text-text-secondary">
                Inclui plano + capacidade extra com renovação
              </p>
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <UsageMeter
            label="Comunidades"
            current={usage.communities}
            limit={limits?.maxCommunities ?? effectivePlan.maxCommunities}
          />
          <UsageMeter
            label="Membros monitorados"
            current={usage.members}
            limit={limits?.effectiveMembersLimit ?? effectivePlan.maxMembers}
          />
          <UsageMeter
            label="Equipe"
            current={usage.teamMembers}
            limit={limits?.maxTeamMembers ?? effectivePlan.maxTeamMembers}
          />
          <UsageMeter
            label="Chaves API"
            current={usage.apiKeys}
            limit={limits?.maxApiKeys ?? effectivePlan.maxApiKeys}
          />
          <UsageMeter
            label="Fluxos ativos"
            current={usage.activeFlows}
            limit={limits?.maxActiveFlows ?? effectivePlan.maxActiveFlows}
          />
        </div>

        {/* Medição técnica complementar (sem cobrança automática adicional) */}
        <div className="grid gap-3 border-t border-border-default pt-4 text-xs text-text-secondary sm:grid-cols-4">
          <div>
            <span className="font-medium text-text-primary">Mensagens/mês:</span>{" "}
            {(usage.messagesProcessedMonth ?? 0).toLocaleString("pt-BR")}
          </div>
          <div>
            <span className="font-medium text-text-primary">Automações/mês:</span>{" "}
            {(usage.automationRunsMonth ?? 0).toLocaleString("pt-BR")}
          </div>
          <div>
            <span className="font-medium text-text-primary">Execuções de fluxo/mês:</span>{" "}
            {(usage.flowSessionsMonth ?? 0).toLocaleString("pt-BR")}/
            {(limits?.maxFlowSessionsMonth ?? effectivePlan.maxFlowSessionsMonth).toLocaleString("pt-BR")}
          </div>
          <div>
            <span className="font-medium text-text-primary">Armazenamento / API:</span>{" "}
            {(usage.storageMb ?? 0).toFixed(1)} MB · {(usage.apiCallsMonth ?? 0).toLocaleString("pt-BR")} reqs
          </div>
        </div>
      </Card>

      {/* Controle de gastos e renovação de excedentes (Etapa 5) */}
      {overage && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-text-primary">
                Controle de gastos e excedentes
              </h3>
              <p className="text-xs text-text-secondary">
                {overage.limits.overageRule.allowed
                  ? `Bloco do plano ${effectivePlan.name}: +${overage.limits.overageRule.blockSizeMembers.toLocaleString("pt-BR")} membros por ${formatCurrencyBrlCents(overage.limits.overageRule.blockPriceCents)}/mês. Nenhuma cobrança ocorre sem autorização.`
                  : "Plano Grátis não permite excedentes. Faça upgrade para Criador ou Pro para contratar blocos adicionais."}
              </p>
            </div>
            {canManage &&
              overage.limits.activeExtraBlocks > 0 &&
              overage.settings.renew_extra_capacity && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-error hover:bg-error-soft"
                  loading={savingOverageSettings}
                  onClick={() => void handleDisableOverageRenewal()}
                >
                  Desativar renovação adicional
                </Button>
              )}
          </div>

          <form onSubmit={handleSaveOverageSettings} className="grid gap-4 sm:grid-cols-3">
            <label className="flex items-start gap-2.5 rounded-2xl border border-border-default bg-surface p-3.5 text-xs">
              <input
                type="checkbox"
                checked={autoOverageEnabled}
                onChange={(e) => setAutoOverageEnabled(e.target.checked)}
                disabled={!canManage || !overage.limits.overageRule.allowed}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <span>
                <strong className="block text-text-primary">
                  Excedentes automáticos autorizados
                </strong>
                <span className="text-text-secondary">
                  Permite ampliar dentro do teto sem parar o monitoramento.
                </span>
              </span>
            </label>

            <Input
              label="Teto mensal adicional (R$)"
              type="number"
              min={0}
              step={1}
              value={capReais}
              onChange={(e) => setCapReais(e.target.value)}
              disabled={!canManage}
            />

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-text-secondary">
                Prazo de tolerância (3 a 7 dias)
              </label>
              <select
                value={graceDaysInput}
                onChange={(e) => setGraceDaysInput(Number(e.target.value))}
                disabled={!canManage}
                className="h-11 w-full rounded-2xl border border-border-default bg-surface px-4 text-sm text-text-primary"
              >
                {[3, 4, 5, 6, 7].map((d) => (
                  <option key={d} value={d}>
                    {d} dias corridos {d === 5 ? "(padrão)" : ""}
                  </option>
                ))}
              </select>
            </div>

            {autoOverageEnabled && (
              <label className="flex items-center gap-2 text-xs text-text-secondary sm:col-span-3">
                <input
                  type="checkbox"
                  checked={settingsConsent}
                  onChange={(e) => setSettingsConsent(e.target.checked)}
                  disabled={!canManage}
                  className="h-4 w-4 accent-accent"
                />
                <span>
                  Autorizo expressamente a cobrança de blocos adicionais somente até o teto mensal configurado acima.
                </span>
              </label>
            )}

            {canManage && (
              <div className="sm:col-span-3">
                <Button
                  type="submit"
                  variant="secondary"
                  loading={savingOverageSettings}
                >
                  Salvar controle de gastos
                </Button>
              </div>
            )}
          </form>
        </Card>
      )}

      {/* Dados de cobrança + troca de plano */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card padding="lg">
          <h3 className="text-lg font-semibold text-text-primary">
            Dados de cobrança e nota
          </h3>
          <form onSubmit={handleSaveBillingInfo} className="mt-4 space-y-3">
            <Input
              label="Nome completo ou Razão Social"
              value={billingName}
              onChange={(e) => setBillingName(e.target.value)}
              disabled={!canManage}
              required
            />
            <Input
              label="CPF ou CNPJ"
              value={billingTaxId}
              onChange={(e) => setBillingTaxId(e.target.value)}
              disabled={!canManage}
              required
            />
            <Input
              label="E-mail financeiro"
              type="email"
              value={billingEmail}
              onChange={(e) => setBillingEmail(e.target.value)}
              disabled={!canManage}
              required
            />
            {canManage && (
              <Button type="submit" variant="secondary" loading={savingBilling}>
                Salvar dados de cobrança
              </Button>
            )}
          </form>
        </Card>

        <Card padding="lg" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-semibold text-text-primary">
              Escolher ou atualizar plano
            </h3>
            <div className="flex items-center gap-2 text-xs">
              <select
                value={selectedCycle}
                onChange={(e) =>
                  setSelectedCycle(e.target.value as "monthly" | "yearly")
                }
                className="h-9 rounded-full border border-border-default bg-surface px-3 text-text-primary"
              >
                <option value="monthly">Mensal</option>
                <option value="yearly">Anual (~20% off)</option>
              </select>
              <select
                value={billingType}
                onChange={(e) =>
                  setBillingType(
                    e.target.value as "PIX" | "BOLETO" | "CREDIT_CARD"
                  )
                }
                className="h-9 rounded-full border border-border-default bg-surface px-3 text-text-primary"
              >
                <option value="PIX">Pix</option>
                <option value="CREDIT_CARD">Cartão</option>
                <option value="BOLETO">Boleto</option>
              </select>
            </div>
          </div>

          <p className="text-xs text-text-secondary">
            {billingType === "CREDIT_CARD"
              ? 'No cartão, após clicar em assinar, clique em "Pagar com cartão" para preencher os dados com segurança no checkout hospedado do Asaas.'
              : billingType === "BOLETO"
                ? "No boleto, o link da fatura para pagamento fica disponível logo após clicar em assinar."
                : "No Pix, o QR Code e o código Copia e Cola aparecem imediatamente abaixo após clicar em assinar."}
          </p>

          <div id="escolher-plano" className="space-y-3">
            {PLAN_LIST.filter((p) => p.id !== "free").map((plan) => {
              const isEnterprise = plan.id === "enterprise";
              const cents =
                selectedCycle === "yearly"
                  ? plan.priceYearlyMonthlyCents
                  : plan.priceMonthlyCents;
              const isCurrent =
                effectivePlan.id === plan.id && subscription.status === "active";
              const isPendingForThisPlan = pendingInvoice?.plan === plan.id;

              return (
                <div
                  key={plan.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-default bg-surface p-4"
                >
                  <div>
                    <p className="font-semibold text-text-primary">
                      {plan.name} ·{" "}
                      {isEnterprise
                        ? `A partir de ${formatPlanPriceBrl(cents)}/mês (sob contrato)`
                        : `${formatPlanPriceBrl(cents)}/mês`}
                    </p>
                    <p className="text-xs text-text-secondary">
                      {isEnterprise
                        ? `A partir de ${plan.maxMembers.toLocaleString("pt-BR")} membros • Comunidades sob contrato • IA BYOK`
                        : `Até ${plan.maxCommunities} comunidades • ${plan.maxMembers.toLocaleString("pt-BR")} membros • IA BYOK`}
                    </p>
                  </div>
                  {canManage &&
                    (isEnterprise ? (
                      <Link href={`${ROUTES.contato}?plano=enterprise`}>
                        <Button
                          variant={isCurrent ? "secondary" : "outline"}
                          size="sm"
                          disabled={isCurrent}
                        >
                          {isCurrent ? "Contrato ativo" : "Falar com vendas"}
                        </Button>
                      </Link>
                    ) : (
                      <Button
                        variant={
                          isCurrent || isPendingForThisPlan ? "secondary" : "primary"
                        }
                        size="sm"
                        disabled={isCurrent || isPendingForThisPlan}
                        loading={subscribingPlan === plan.id}
                        leftIcon={
                          isCurrent ? (
                            <Check className="h-4 w-4" />
                          ) : isPendingForThisPlan ? (
                            <Clock className="h-4 w-4" />
                          ) : (
                            <CreditCard className="h-4 w-4" />
                          )
                        }
                        onClick={() =>
                          handleSubscribe(plan.id as "creator" | "pro")
                        }
                      >
                        {isCurrent
                          ? "Plano atual"
                          : isPendingForThisPlan
                            ? "Aguardando pagamento"
                            : `Assinar ${plan.name}`}
                      </Button>
                    ))}
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Histórico de faturas */}
      <Card id="historico-faturas" padding="lg" className="space-y-4">
        <h3 className="text-lg font-semibold text-text-primary">
          Histórico de faturas ({invoices.length})
        </h3>

        {invoices.length === 0 ? (
          <EmptyState
            title="Nenhuma fatura gerada ainda"
            description="Ao assinar o plano Criador, Pro ou autorizar capacidade adicional, suas cobranças e recibos aparecerão aqui."
          />
        ) : (
          <div className="divide-y divide-border-default">
            {invoices.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs first:pt-0 last:pb-0"
              >
                <div className="space-y-0.5">
                  <p className="font-semibold text-text-primary">
                    {inv.invoice_kind === "overage"
                      ? `Excedente (+${inv.additional_blocks ?? 0} bloco(s)) · ${inv.plan}`
                      : `Plano ${inv.plan} (${inv.billing_cycle})`}{" "}
                    • {inv.billing_type}
                  </p>
                  <p className="text-text-secondary">
                    Valor: {formatCurrencyBrlCents(inv.amount_cents)} • Emitida em{" "}
                    {new Date(inv.created_at).toLocaleDateString("pt-BR")}
                    {inv.grace_until
                      ? ` • Tolerância até ${new Date(inv.grace_until).toLocaleDateString("pt-BR")}`
                      : ""}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      inv.status === "paid"
                        ? "success"
                        : inv.status === "overdue"
                          ? "error"
                          : inv.status === "pending"
                            ? "warning"
                            : "neutral"
                    }
                  >
                    {INVOICE_STATUS_LABELS[inv.status] ?? inv.status}
                  </Badge>
                  {inv.invoice_url && inv.status !== "canceled" && (
                    <a
                      href={inv.invoice_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                    >
                      Abrir fatura <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Cancelar assinatura"
        description="Conte rapidamente por que está cancelando. Você manterá os benefícios até o fim do período já pago e depois o workspace voltará para o plano Grátis."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>
              Manter assinatura
            </Button>
            <Button variant="danger" loading={canceling} onClick={handleCancel}>
              Confirmar cancelamento
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <label className="text-xs font-medium text-text-secondary">
            Motivo principal
          </label>
          <select
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            className="h-11 w-full rounded-full border border-border-default bg-primary px-4 text-sm text-text-primary"
          >
            {CANCEL_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </Modal>

      {/* Modal Opção B: Autorizar capacidade adicional + confirmação explícita */}
      <Modal
        open={buyOverageOpen}
        onClose={() => setBuyOverageOpen(false)}
        title="Ativar capacidade adicional (excedente)"
        description="Revise todos os valores abaixo antes de confirmar. Nenhuma cobrança é ativada sem sua autorização."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBuyOverageOpen(false)}>
              Voltar
            </Button>
            <Button
              variant="primary"
              loading={buyingOverage}
              disabled={!buyConsentConfirmed}
              onClick={() => void handleAuthorizeOverageBlocks()}
            >
              Confirmar e gerar fatura
            </Button>
          </>
        }
      >
        {activeChoices && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-border-default bg-surface p-3.5">
              <div>
                <span className="text-text-secondary">Plano atual:</span>
                <p className="font-semibold text-text-primary">
                  {activeChoices.optionB.currentPlanName}
                </p>
              </div>
              <div>
                <span className="text-text-secondary">Limite incluído:</span>
                <p className="font-semibold text-text-primary">
                  {activeChoices.optionB.includedLimit.toLocaleString("pt-BR")} membros
                </p>
              </div>
              <div>
                <span className="text-text-secondary">Consumo atual:</span>
                <p className="font-semibold text-text-primary">
                  {activeChoices.optionB.currentUsage.toLocaleString("pt-BR")} membros
                </p>
              </div>
              <div>
                <span className="text-text-secondary">Valor por bloco:</span>
                <p className="font-semibold text-text-primary">
                  +{activeChoices.optionB.blockSizeMembers.toLocaleString("pt-BR")} por{" "}
                  {formatCurrencyBrlCents(activeChoices.optionB.unitPriceCents)}/mês
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-text-secondary">
                Quantidade de blocos adicionais
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={requestedBlocks}
                onChange={(e) => {
                  const next = Math.max(1, Math.round(Number(e.target.value || 1)));
                  setRequestedBlocks(next);
                  void refreshOveragePreview(next);
                }}
                className="h-10 w-full rounded-2xl border border-border-default bg-surface px-4 text-sm text-text-primary"
              />
            </div>

            <div className="space-y-1.5 rounded-2xl border border-border-default bg-primary p-3.5">
              <div className="flex justify-between">
                <span className="text-text-secondary">Capacidade adicionada:</span>
                <strong className="text-text-primary">
                  +{activeChoices.optionB.additionalMembers.toLocaleString("pt-BR")} membros
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">
                  Total adicional agora (
                  {activeChoices.optionB.prorationPolicy === "prorated"
                    ? "proporcional ao ciclo restante"
                    : "ciclo completo 30 dias"}
                  ):
                </span>
                <strong className="text-text-primary">
                  {formatCurrencyBrlCents(activeChoices.optionB.chargedNowCents)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Estimativa próxima fatura mensal:</span>
                <strong className="text-text-primary">
                  {formatCurrencyBrlCents(activeChoices.optionB.nextCycleEstimateCents)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Vencimento / tolerância ({activeChoices.optionB.graceDays} dias):</span>
                <strong className="text-text-primary">
                  {new Date(`${activeChoices.optionB.dueDateIso}T12:00:00Z`).toLocaleDateString("pt-BR")}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Teto máximo configurado:</span>
                <strong className="text-text-primary">
                  {activeChoices.optionB.spendingCapCents > 0
                    ? formatCurrencyBrlCents(activeChoices.optionB.spendingCapCents)
                    : "Sem teto automático"}
                </strong>
              </div>
            </div>

            {activeChoices.optionB.blockedByCap && (
              <p className="rounded-xl bg-warning-soft p-2.5 text-warning">
                Quantidade ajustada automaticamente para respeitar o teto mensal de gastos autorizado.
              </p>
            )}

            <label className="flex items-start gap-2 text-xs text-text-primary">
              <input
                type="checkbox"
                checked={buyConsentConfirmed}
                onChange={(e) => setBuyConsentConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <span>
                Confirmo explicitamente a contratação de capacidade adicional nas condições acima.
              </span>
            </label>
          </div>
        )}
      </Modal>
    </div>
  );
}
