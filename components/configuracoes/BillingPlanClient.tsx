"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  QrCode,
  XCircle,
} from "lucide-react";
import {
  PLAN_LIST,
  PLANS,
  formatPlanPriceBrl,
  type PlanDefinition,
  type PlanId,
} from "@/lib/plans";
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
  usage: {
    communities: number;
    members: number;
    apiKeys: number;
    teamMembers: number;
    activeFlows: number;
  };
  downgradeNotice: string | null;
  invoices: InvoiceRow[];
  pendingInvoice: InvoiceRow | null;
  canManage: boolean;
}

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

      {/* Plano atual e consumo */}
      <Card padding="lg" className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold text-text-primary">
                Plano atual: {effectivePlan.name}
              </h2>
              <Badge
                variant={
                  subscription.status === "past_due"
                    ? "error"
                    : isCanceledWithActivePeriod
                      ? "warning"
                      : effectivePlan.id === "free" && subscription.status === "canceled"
                        ? "neutral"
                        : "success"
                }
              >
                {subscription.status === "past_due"
                  ? "Pagamento pendente (tolerância de 3 dias)"
                  : isCanceledWithActivePeriod && subscription.current_period_end
                    ? `Cancelado (ativo até ${new Date(subscription.current_period_end).toLocaleDateString("pt-BR")})`
                    : effectivePlan.id === "free"
                      ? "Grátis"
                      : "Ativo"}
              </Badge>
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

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <UsageMeter
            label="Comunidades"
            current={usage.communities}
            limit={effectivePlan.maxCommunities}
          />
          <UsageMeter
            label="Membros"
            current={usage.members}
            limit={effectivePlan.maxMembers}
          />
          <UsageMeter
            label="Equipe"
            current={usage.teamMembers}
            limit={effectivePlan.maxTeamMembers}
          />
          <UsageMeter
            label="Chaves API"
            current={usage.apiKeys}
            limit={effectivePlan.maxApiKeys}
          />
          <UsageMeter
            label="Fluxos ativos"
            current={usage.activeFlows}
            limit={effectivePlan.maxActiveFlows}
          />
        </div>
      </Card>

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

          <div className="space-y-3">
            {PLAN_LIST.filter((p) => p.id !== "free").map((plan) => {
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
                      {plan.name} · {formatPlanPriceBrl(cents)}/mês
                    </p>
                    <p className="text-xs text-text-secondary">
                      Até {plan.maxCommunities} comunidades • {plan.maxActiveFlows} fluxos ativos • IA com chave própria
                    </p>
                  </div>
                  {canManage && (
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
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Histórico de faturas */}
      <Card padding="lg" className="space-y-4">
        <h3 className="text-lg font-semibold text-text-primary">
          Histórico de faturas ({invoices.length})
        </h3>

        {invoices.length === 0 ? (
          <EmptyState
            title="Nenhuma fatura gerada ainda"
            description="Ao assinar o plano Criador ou Pro, suas cobranças e recibos aparecerão aqui."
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
                    Plano {inv.plan} ({inv.billing_cycle}) • {inv.billing_type}
                  </p>
                  <p className="text-text-secondary">
                    Valor: R$ {(inv.amount_cents / 100).toFixed(2)} • Emitida em{" "}
                    {new Date(inv.created_at).toLocaleDateString("pt-BR")}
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
    </div>
  );
}
