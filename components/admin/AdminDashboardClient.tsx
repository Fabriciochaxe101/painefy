"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Building2,
  CreditCard,
  Eye,
  GitBranch,
  Layers,
  Mail,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";

type AdminTab =
  | "overview"
  | "workspaces"
  | "billing"
  | "queues"
  | "logs"
  | "inbox_lgpd";

interface AdminWorkspaceItem {
  id: string;
  name: string;
  created_at: string;
  subscription: {
    plan: "free" | "creator" | "pro" | "enterprise";
    status: "trialing" | "active" | "past_due" | "canceled";
    billing_cycle?: string;
    provider?: string;
  };
  communities: Array<{
    id: string;
    name: string;
    platform: string;
    bot_status: string;
    discord_bot_mode?: string;
  }>;
}

interface AdminSummary {
  totalWorkspaces: number;
  planCounts: { free: number; creator: number; pro: number; enterprise?: number };
  subStatusCounts: {
    active: number;
    trialing: number;
    past_due: number;
    canceled: number;
  };
  botCounts: {
    total: number;
    discord: number;
    telegram: number;
    online: number;
    offline: number;
    error: number;
    other: number;
  };
  billingSummary: {
    paidCents: number;
    pendingCents: number;
    overdueCents: number;
    refundedCents: number;
    totalInvoices: number;
  };
  messages24h: number;
  peopleTotal: number;
  activeFlows: number;
  flowSessions24h: number;
  flowSessionsByStatus: Record<string, number>;
  outboxPending: number;
  outboxFailed: number;
  webhookDeliveriesFailed: number;
  errorsCount: number;
  contactsCount: number;
  lgpdPendingCount: number;
}

interface WorkerRow {
  id: string;
  worker_name: string;
  status: string;
  started_at: string;
  last_seen_at: string;
  metadata?: Record<string, unknown>;
}

interface WorkerLockRow {
  lock_key: string;
  owner_id: string;
  acquired_at: string;
  expires_at: string;
}

interface InvoiceRow {
  id: string;
  workspace_id: string;
  workspace_name: string;
  plan: string;
  billing_cycle: string;
  billing_type: string;
  amount_cents: number;
  status: string;
  due_date: string | null;
  paid_at: string | null;
  created_at: string;
}

interface OutboxRow {
  id: string;
  community_id: string;
  community_name: string;
  platform: string;
  kind: string;
  status: string;
  attempts: number;
  error: string | null;
  created_at: string;
}

interface DeliveryRow {
  id: string;
  endpoint_id: string;
  status: string;
  attempts: number;
  response_status: number | null;
  response_ms: number | null;
  last_error: string | null;
  created_at: string;
}

interface BlueprintRunRow {
  id: string;
  workspace_name: string;
  community_name: string;
  status: string;
  progresso: number;
  total_itens: number;
  concluidos: number;
  erro: string | null;
  created_at: string;
}

interface BotHealthRow {
  community_id: string;
  workspace_name: string;
  community_name: string;
  platform: string;
  bot_mode: string;
  bot_name: string | null;
  connection_status: string;
  gateway_latency_ms: number | null;
  events_processed_count: number;
  send_failures_count: number;
  permissions_ok: boolean | null;
  intents_ok: boolean | null;
  conflict_detected: boolean;
  last_error_message: string | null;
  updated_at: string;
}

interface BotMonitoringEventRow {
  id: string;
  workspace_name: string;
  bot_name: string | null;
  event_type: string;
  status: string;
  duration_ms: number | null;
  error_summary: string | null;
  created_at: string;
}

interface SystemErrorRow {
  id: string;
  source: string;
  level: string;
  message: string;
  context?: Record<string, unknown>;
  created_at: string;
}

interface AuditRow {
  id: string;
  workspace_name: string;
  actor_type: string;
  action: string;
  target_type: string | null;
  created_at: string;
}

interface McpAuditRow {
  id: string;
  workspace_name: string;
  tool_name: string;
  status: string;
  result_summary: string;
  created_at: string;
}

interface ContactRow {
  id: string;
  kind: string;
  name: string;
  email: string;
  message: string;
  company?: string | null;
  estimated_members?: number | null;
  estimated_communities?: number | null;
  created_at: string;
}

interface LgpdRow {
  id: string;
  workspace_name: string;
  platform: string;
  request_type: string;
  status: string;
  details: string;
  resolution_notes: string | null;
  due_at: string;
  created_at: string;
}

interface InspectionPayload {
  workspace: { id: string; name: string; created_at: string };
  subscription: { plan: string; status: string; billing_cycle?: string };
  communities: Array<{
    id: string;
    name: string;
    platform: string;
    bot_status: string;
    discord_bot_mode?: string;
    last_event_at: string | null;
  }>;
  peopleCount: number;
  auditEventsCount: number;
  flowsCount: number;
  commandsCount: number;
  webhooksCount: number;
  pendingActionsCount: number;
  invoices: Array<{
    id: string;
    plan: string;
    amount_cents: number;
    status: string;
    created_at: string;
  }>;
  recentErrors: Array<{
    id: string;
    source: string;
    level: string;
    message: string;
    created_at: string;
  }>;
}

interface AdminDashboardResponse {
  adminRole?: string;
  summary?: AdminSummary;
  workspaces?: AdminWorkspaceItem[];
  errors?: SystemErrorRow[];
  workerHeartbeat?: WorkerRow | null;
  workers?: WorkerRow[];
  workerLocks?: WorkerLockRow[];
  billing?: InvoiceRow[];
  queues?: {
    outbox: OutboxRow[];
    webhookDeliveries: DeliveryRow[];
    blueprintRuns: BlueprintRunRow[];
  };
  botHealth?: {
    metrics: BotHealthRow[];
    events: BotMonitoringEventRow[];
  };
  contacts?: ContactRow[];
  lgpdRequests?: LgpdRow[];
  auditLogs?: AuditRow[];
  mcpLogs?: McpAuditRow[];
  meta?: {
    cached?: boolean;
    generatedAt?: string;
    ttlSeconds?: number;
  };
}

const ADMIN_CLIENT_CACHE_TTL_MS = 60_000;

interface AdminClientCacheEntry {
  data: AdminDashboardResponse;
  etag?: string;
  savedAt: number;
}

function formatBrl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR");
}

function statusVariant(status: string): BadgeVariant {
  if (
    status === "online" ||
    status === "active" ||
    status === "paid" ||
    status === "success" ||
    status === "aplicado" ||
    status === "completed" ||
    status === "concluida"
  ) {
    return "success";
  }
  if (
    status === "error" ||
    status === "failed" ||
    status === "overdue" ||
    status === "falhou" ||
    status === "fatal" ||
    status === "removed" ||
    status === "rejected" ||
    status === "auth_error"
  ) {
    return "error";
  }
  if (
    status === "warning" ||
    status === "past_due" ||
    status === "pending" ||
    status === "degraded" ||
    status === "reconnecting" ||
    status === "connecting" ||
    status === "offline" ||
    status === "aguardando_evento"
  ) {
    return "warning";
  }
  return "neutral";
}

export function AdminDashboardClient({
  adminRole = "super_admin",
}: {
  adminRole?: string;
}) {
  const { toast } = useToast();
  const isSuperAdmin = adminRole === "super_admin";

  const [tab, setTab] = useState<AdminTab>("overview");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [data, setData] = useState<AdminDashboardResponse>({});
  const [cacheSourceLabel, setCacheSourceLabel] = useState<string>("");
  const [refreshingTg, setRefreshingTg] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Filters
  const [wsSearch, setWsSearch] = useState("");
  const [wsPlanFilter, setWsPlanFilter] = useState<string>("all");
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<string>("all");
  const [errorSourceFilter, setErrorSourceFilter] = useState<string>("all");
  const [errorSearch, setErrorSearch] = useState("");
  const [logView, setLogView] = useState<"errors" | "audit" | "mcp">("errors");

  // Modals
  const [inspection, setInspection] = useState<InspectionPayload | null>(null);
  const [editingSubWs, setEditingSubWs] = useState<AdminWorkspaceItem | null>(null);
  const [editPlan, setEditPlan] = useState<"free" | "creator" | "pro" | "enterprise">("free");
  const [editSubStatus, setEditSubStatus] = useState<
    "trialing" | "active" | "past_due" | "canceled"
  >("active");
  const [entMonthlyReais, setEntMonthlyReais] = useState("899");
  const [entIncludedMembers, setEntIncludedMembers] = useState("100000");
  const [entMaxCommunities, setEntMaxCommunities] = useState("50");
  const [entMaxWorkspaces, setEntMaxWorkspaces] = useState("10");
  const [entOveragePriceReais, setEntOveragePriceReais] = useState("149");
  const [entGraceDays, setEntGraceDays] = useState("5");
  const [entNotes, setEntNotes] = useState("");

  const loadAll = useCallback(
    async (opts?: { silent?: boolean; force?: boolean }) => {
      const silent = Boolean(opts?.silent);
      const force = Boolean(opts?.force);
      const storageKey = `painefy_admin_dashboard_v1:${adminRole}`;

      if (!silent) setLoading(true);
      else setRefreshing(true);

      let localCache: AdminClientCacheEntry | null = null;
      try {
        if (typeof window !== "undefined") {
          if (force) {
            window.sessionStorage.removeItem(storageKey);
          } else {
            const raw = window.sessionStorage.getItem(storageKey);
            if (raw) {
              localCache = JSON.parse(raw) as AdminClientCacheEntry;
            }
          }
        }
      } catch {
        localCache = null;
      }

      // 1. Se o cache local no navegador ainda está dentro do TTL (60s), evita request no banco/API
      if (
        !force &&
        localCache &&
        Date.now() - localCache.savedAt < ADMIN_CLIENT_CACHE_TTL_MS
      ) {
        setData(localCache.data);
        const timeStr = new Date(localCache.savedAt).toLocaleTimeString("pt-BR");
        setCacheSourceLabel(`Cache local · ${timeStr}`);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      try {
        const headers: HeadersInit = {};
        if (!force && localCache?.etag) {
          headers["If-None-Match"] = localCache.etag;
        }
        const endpoint = force
          ? "/api/admin/workspaces?force=1"
          : "/api/admin/workspaces";
        const res = await fetch(endpoint, {
          headers,
          cache: force ? "no-store" : "default",
        });

        // 2. HTTP 304 Not Modified: nada mudou no servidor, reutiliza o snapshot local sem custo de banco
        if (res.status === 304 && localCache) {
          const updated: AdminClientCacheEntry = {
            ...localCache,
            savedAt: Date.now(),
          };
          if (typeof window !== "undefined") {
            try {
              window.sessionStorage.setItem(storageKey, JSON.stringify(updated));
            } catch {
              // Ignora quota do sessionStorage
            }
          }
          setData(localCache.data);
          setCacheSourceLabel(
            `Sem alterações (304) · ${new Date().toLocaleTimeString("pt-BR")}`
          );
          return;
        }

        const json = (await res.json()) as AdminDashboardResponse & { error?: string };
        if (!res.ok) throw new Error(json.error || "Erro ao carregar painel admin.");

        const etag = res.headers.get("etag") ?? undefined;
        const entry: AdminClientCacheEntry = {
          data: json,
          etag,
          savedAt: Date.now(),
        };
        if (typeof window !== "undefined") {
          try {
            window.sessionStorage.setItem(storageKey, JSON.stringify(entry));
          } catch {
            // Ignora quota do sessionStorage
          }
        }
        setData(json);
        const tsLabel = new Date(
          json.meta?.generatedAt ?? Date.now()
        ).toLocaleTimeString("pt-BR");
        setCacheSourceLabel(
          json.meta?.cached ? `Cache servidor · ${tsLabel}` : `Atualizado · ${tsLabel}`
        );
      } catch (err) {
        toast({
          type: "error",
          title: "Erro ao carregar dados",
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [adminRole, toast]
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function runAdminAction(
    key: string,
    payload: Record<string, unknown>
  ): Promise<boolean> {
    try {
      setBusyAction(key);
      const res = await fetch("/api/admin/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Falha na operação.");
      toast({
        type: "success",
        title: json.message || "Ação concluída",
      });
      await loadAll({ silent: true, force: true });
      return true;
    } catch (err) {
      toast({
        type: "error",
        title: "Erro na ação administrativa",
        description: err instanceof Error ? err.message : undefined,
      });
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  async function handleBatchRefreshTelegram() {
    try {
      setRefreshingTg(true);
      const res = await fetch("/api/admin/telegram/refresh-webhooks", {
        method: "POST",
      });
      const json = (await res.json()) as {
        total?: number;
        updated?: number;
        failed?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Erro ao atualizar lote.");
      toast({
        type: json.failed ? "info" : "success",
        title: `Webhooks Telegram: ${json.updated}/${json.total} atualizados`,
        description: json.failed
          ? `${json.failed} comunidade(s) falharam. Veja a aba Erros.`
          : "Todas as comunidades Telegram receberam o novo webhook.",
      });
      await loadAll({ silent: true, force: true });
    } catch (err) {
      toast({
        type: "error",
        title: "Falha na atualização em lote",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setRefreshingTg(false);
    }
  }

  async function inspectWorkspace(id: string) {
    try {
      setBusyAction(`inspect:${id}`);
      const res = await fetch(
        `/api/admin/workspaces?inspectWorkspaceId=${encodeURIComponent(id)}`
      );
      const json = (await res.json()) as {
        inspection?: InspectionPayload;
        error?: string;
      };
      if (!res.ok || !json.inspection) {
        throw new Error(json.error || "Erro ao abrir visualização.");
      }
      setInspection(json.inspection);
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao inspecionar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyAction(null);
    }
  }

  const summary = data.summary;
  const workspaces = useMemo(() => data.workspaces ?? [], [data.workspaces]);
  const workers = data.workers ?? (data.workerHeartbeat ? [data.workerHeartbeat] : []);
  const workerLocks = data.workerLocks ?? [];
  const invoices = useMemo(() => data.billing ?? [], [data.billing]);
  const outbox = data.queues?.outbox ?? [];
  const webhookDeliveries = data.queues?.webhookDeliveries ?? [];
  const blueprintRuns = data.queues?.blueprintRuns ?? [];
  const botMetrics = data.botHealth?.metrics ?? [];
  const botEvents = data.botHealth?.events ?? [];
  const errors = useMemo(() => data.errors ?? [], [data.errors]);
  const auditLogs = data.auditLogs ?? [];
  const mcpLogs = data.mcpLogs ?? [];
  const contacts = data.contacts ?? [];
  const lgpdRequests = data.lgpdRequests ?? [];

  const filteredWorkspaces = useMemo(() => {
    const q = wsSearch.trim().toLowerCase();
    return workspaces.filter((ws) => {
      if (wsPlanFilter !== "all" && ws.subscription.plan !== wsPlanFilter) {
        return false;
      }
      if (!q) return true;
      return (
        ws.name.toLowerCase().includes(q) ||
        ws.id.toLowerCase().includes(q) ||
        ws.communities.some((c) => c.name.toLowerCase().includes(q))
      );
    });
  }, [workspaces, wsSearch, wsPlanFilter]);

  const filteredInvoices = useMemo(() => {
    if (invoiceStatusFilter === "all") return invoices;
    return invoices.filter((i) => i.status === invoiceStatusFilter);
  }, [invoices, invoiceStatusFilter]);

  const filteredErrors = useMemo(() => {
    const q = errorSearch.trim().toLowerCase();
    return errors.filter((e) => {
      if (errorSourceFilter !== "all" && e.source !== errorSourceFilter) {
        return false;
      }
      if (!q) return true;
      return (
        e.message.toLowerCase().includes(q) ||
        e.source.toLowerCase().includes(q)
      );
    });
  }, [errors, errorSourceFilter, errorSearch]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  const tabs: Array<{
    id: AdminTab;
    label: string;
    icon: typeof Activity;
    badge?: number;
  }> = [
    { id: "overview", label: "Visão Geral", icon: Activity },
    { id: "workspaces", label: "Workspaces", icon: Building2, badge: workspaces.length },
    { id: "billing", label: "Financeiro SaaS", icon: CreditCard, badge: invoices.length },
    {
      id: "queues",
      label: "Filas & Bots",
      icon: Layers,
      badge: (summary?.outboxFailed ?? 0) + (summary?.webhookDeliveriesFailed ?? 0),
    },
    { id: "logs", label: "Erros & Auditoria", icon: AlertTriangle, badge: summary?.errorsCount ?? 0 },
    {
      id: "inbox_lgpd",
      label: "Contato & LGPD",
      icon: Mail,
      badge: (summary?.contactsCount ?? 0) + (summary?.lgpdPendingCount ?? 0),
    },
  ];

  const renderSidebarNav = () => (
    <div className="space-y-4">
      <nav aria-label="Navegação Super Admin" className="flex flex-col gap-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer",
                active
                  ? "bg-accent-soft text-accent-soft-text"
                  : "text-text-secondary hover:bg-secondary hover:text-text-primary"
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{t.label}</span>
              </span>
              {t.badge !== undefined && t.badge > 0 ? (
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                    active
                      ? "bg-primary text-text-primary"
                      : "bg-surface text-text-secondary"
                  )}
                >
                  {t.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="space-y-2 border-t border-border-default pt-4">
        <Button
          variant="secondary"
          size="sm"
          className="w-full justify-start"
          loading={refreshing}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          onClick={() => void loadAll({ silent: true, force: true })}
        >
          Atualizar dados
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="w-full justify-start"
          loading={refreshingTg}
          leftIcon={<Bot className="h-3.5 w-3.5" />}
          onClick={handleBatchRefreshTelegram}
        >
          Webhooks Telegram (lote)
        </Button>
        {cacheSourceLabel ? (
          <p className="px-1 text-[11px] text-text-secondary">
            {cacheSourceLabel} (TTL 60s)
          </p>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="lg:grid lg:grid-cols-[250px_minmax(0,1fr)] lg:items-start lg:gap-8">
      {/* Navegação mobile/tablet */}
      <div className="mb-6 space-y-3 lg:hidden">
        <div className="flex flex-wrap gap-1.5 rounded-2xl border border-border-default bg-primary p-1.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors cursor-pointer",
                  tab === t.id
                    ? "bg-accent-soft text-accent-soft-text"
                    : "text-text-secondary hover:bg-secondary hover:text-text-primary"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
                {t.badge !== undefined && t.badge > 0 ? (
                  <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-text-primary">
                    {t.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={refreshing}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void loadAll({ silent: true, force: true })}
          >
            Atualizar dados
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={refreshingTg}
            leftIcon={<Bot className="h-3.5 w-3.5" />}
            onClick={handleBatchRefreshTelegram}
          >
            Webhooks Telegram (lote)
          </Button>
        </div>
      </div>

      {/* Sidebar fixa à esquerda no desktop */}
      <aside className="hidden lg:sticky lg:top-24 lg:self-start lg:block">
        <div className="scrollbar-none max-h-[calc(100dvh-7.5rem)] overflow-y-auto rounded-3xl border border-border-default bg-primary p-4">
          {renderSidebarNav()}
        </div>
      </aside>

      {/* Conteúdo principal */}
      <div className="min-w-0 space-y-6">

      {/* ABA 1: VISÃO GERAL */}
      {tab === "overview" && summary && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card padding="lg" className="space-y-2">
              <div className="flex items-center justify-between text-xs text-text-secondary">
                <span>Workspaces</span>
                <Building2 className="h-4 w-4 text-accent" />
              </div>
              <p className="text-3xl font-light text-text-primary">
                {summary.totalWorkspaces}
              </p>
              <p className="text-xs text-text-secondary">
                Free: {summary.planCounts.free} · Criador: {summary.planCounts.creator} · Pro:{" "}
                {summary.planCounts.pro}
              </p>
            </Card>

            <Card padding="lg" className="space-y-2">
              <div className="flex items-center justify-between text-xs text-text-secondary">
                <span>Comunidades & Bots</span>
                <Bot className="h-4 w-4 text-accent" />
              </div>
              <p className="text-3xl font-light text-text-primary">
                {summary.botCounts.online}/{summary.botCounts.total}
                <span className="ml-1.5 text-xs text-text-secondary">online</span>
              </p>
              <p className="text-xs text-text-secondary">
                Discord: {summary.botCounts.discord} · Telegram: {summary.botCounts.telegram} ·
                Erros: {summary.botCounts.error}
              </p>
            </Card>

            <Card padding="lg" className="space-y-2">
              <div className="flex items-center justify-between text-xs text-text-secondary">
                <span>Receita SaaS (Faturas)</span>
                <CreditCard className="h-4 w-4 text-accent" />
              </div>
              <p className="text-3xl font-light text-text-primary">
                {formatBrl(summary.billingSummary.paidCents)}
              </p>
              <p className="text-xs text-text-secondary">
                Pendente: {formatBrl(summary.billingSummary.pendingCents)} · Vencido:{" "}
                {formatBrl(summary.billingSummary.overdueCents)}
              </p>
            </Card>

            <Card padding="lg" className="space-y-2">
              <div className="flex items-center justify-between text-xs text-text-secondary">
                <span>Atividade (24h)</span>
                <Activity className="h-4 w-4 text-accent" />
              </div>
              <p className="text-3xl font-light text-text-primary">
                {summary.messages24h.toLocaleString("pt-BR")}
                <span className="ml-1.5 text-xs text-text-secondary">msgs</span>
              </p>
              <p className="text-xs text-text-secondary">
                {summary.peopleTotal.toLocaleString("pt-BR")} membros ·{" "}
                {summary.activeFlows} fluxos ativos ({summary.flowSessions24h} sessões 24h)
              </p>
            </Card>
          </div>

          {/* Workers e Locks */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card padding="lg" className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-accent" />
                  <h2 className="text-base font-semibold text-text-primary">
                    Workers & Heartbeats ({workers.length})
                  </h2>
                </div>
                <Badge variant={summary.outboxFailed > 0 ? "warning" : "success"}>
                  Outbox falhas: {summary.outboxFailed}
                </Badge>
              </div>
              {workers.length === 0 ? (
                <p className="text-xs text-text-secondary">
                  Nenhum heartbeat registrado ainda em worker_heartbeats.
                </p>
              ) : (
                <div className="divide-y divide-border-default">
                  {workers.map((w) => (
                    <div
                      key={w.id}
                      className="flex items-center justify-between py-2.5 text-xs first:pt-0 last:pb-0"
                    >
                      <div>
                        <p className="font-semibold text-text-primary">
                          {w.worker_name} ({w.id})
                        </p>
                        <p className="text-text-secondary">
                          Último sinal: {formatDate(w.last_seen_at)}
                        </p>
                      </div>
                      <Badge variant={statusVariant(w.status)}>{w.status}</Badge>
                    </div>
                  ))}
                </div>
              )}

              {workerLocks.length > 0 && (
                <div className="border-t border-border-default pt-3">
                  <p className="mb-2 text-[11px] font-semibold uppercase text-text-secondary">
                    Locks ativos ({workerLocks.length})
                  </p>
                  <div className="space-y-1 text-xs">
                    {workerLocks.map((lk) => (
                      <div key={lk.lock_key} className="flex justify-between text-text-secondary">
                        <span className="truncate font-mono">{lk.lock_key}</span>
                        <span>expira {formatDate(lk.expires_at)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            <Card padding="lg" className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <GitBranch className="h-4 w-4 text-accent" />
                  <h2 className="text-base font-semibold text-text-primary">
                    Fluxos & Filas (24h)
                  </h2>
                </div>
                <Badge variant="neutral">
                  Webhooks falhos: {summary.webhookDeliveriesFailed}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-border-default bg-surface p-3">
                  <p className="text-text-secondary">Outbox pendente</p>
                  <p className="mt-1 text-lg font-semibold text-text-primary">
                    {summary.outboxPending}
                  </p>
                </div>
                <div className="rounded-xl border border-border-default bg-surface p-3">
                  <p className="text-text-secondary">Assinaturas em atraso</p>
                  <p className="mt-1 text-lg font-semibold text-text-primary">
                    {summary.subStatusCounts.past_due}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-text-secondary">
                  Sessões de fluxo nas últimas 24h por estado:
                </p>
                {Object.keys(summary.flowSessionsByStatus).length === 0 ? (
                  <p className="text-xs text-text-secondary">Nenhuma sessão recente.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(summary.flowSessionsByStatus).map(([st, cnt]) => (
                      <Badge key={st} variant={statusVariant(st)}>
                        {st}: {cnt}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* Saúde detalhada dos bots */}
          {botMetrics.length > 0 && (
            <Card padding="lg" className="space-y-4">
              <h2 className="text-base font-semibold text-text-primary">
                Saúde em tempo real dos bots ({botMetrics.length})
              </h2>
              <div className="divide-y divide-border-default">
                {botMetrics.slice(0, 15).map((m) => (
                  <div
                    key={m.community_id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                  >
                    <div>
                      <p className="font-semibold text-text-primary">
                        {m.community_name} · {m.workspace_name}
                      </p>
                      <p className="text-text-secondary">
                        {m.platform} ({m.bot_mode}) · Eventos: {m.events_processed_count} ·
                        Falhas envio: {m.send_failures_count}
                        {m.gateway_latency_ms ? ` · ${m.gateway_latency_ms}ms` : ""}
                      </p>
                      {m.last_error_message ? (
                        <p className="text-error">{m.last_error_message}</p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      {m.conflict_detected ? <Badge variant="error">Conflito</Badge> : null}
                      <Badge variant={statusVariant(m.connection_status)}>
                        {m.connection_status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ABA 2: WORKSPACES & CLIENTES */}
      {tab === "workspaces" && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-text-primary">
              Workspaces ({filteredWorkspaces.length} de {workspaces.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-text-secondary" />
                <input
                  type="text"
                  value={wsSearch}
                  onChange={(e) => setWsSearch(e.target.value)}
                  placeholder="Buscar workspace ou comunidade..."
                  className="h-9 rounded-xl border border-border-default bg-surface pl-8 pr-3 text-xs text-text-primary focus:border-accent focus:outline-none"
                />
              </div>
              <select
                value={wsPlanFilter}
                onChange={(e) => setWsPlanFilter(e.target.value)}
                className="h-9 rounded-xl border border-border-default bg-surface px-3 text-xs text-text-primary"
              >
                <option value="all">Todos planos</option>
                <option value="free">Grátis (free)</option>
                <option value="creator">Criador (creator)</option>
                <option value="pro">Pro (pro)</option>
                <option value="enterprise">Enterprise (enterprise)</option>
              </select>
            </div>
          </div>

          {filteredWorkspaces.length === 0 ? (
            <EmptyState
              title="Nenhum workspace encontrado"
              description="Ajuste a busca ou filtro para visualizar workspaces."
            />
          ) : (
            <div className="divide-y divide-border-default">
              {filteredWorkspaces.map((ws) => (
                <div
                  key={ws.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-xs first:pt-0 last:pb-0"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text-primary">
                        {ws.name}
                      </span>
                      <Badge variant="primary">{ws.subscription.plan}</Badge>
                      <Badge variant={statusVariant(ws.subscription.status)}>
                        {ws.subscription.status}
                      </Badge>
                      <span className="text-[11px] text-text-secondary">
                        Criado em {formatDate(ws.created_at)}
                      </span>
                    </div>
                    <p className="text-text-secondary">
                      {ws.communities.length} comunidade(s):{" "}
                      {ws.communities
                        .map((c) => `${c.name} (${c.platform}) [${c.bot_status}]`)
                        .join(", ") || "nenhuma"}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isSuperAdmin && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditingSubWs(ws);
                          setEditPlan(ws.subscription.plan);
                          setEditSubStatus(ws.subscription.status);
                        }}
                      >
                        Alterar plano
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={busyAction === `inspect:${ws.id}`}
                      leftIcon={<Eye className="h-3.5 w-3.5" />}
                      onClick={() => void inspectWorkspace(ws.id)}
                    >
                      Inspecionar (somente leitura)
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* ABA 3: FINANCEIRO SAAS */}
      {tab === "billing" && summary && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card padding="lg">
              <p className="text-xs text-text-secondary">Total Pago</p>
              <p className="mt-1 text-2xl font-light text-text-primary">
                {formatBrl(summary.billingSummary.paidCents)}
              </p>
            </Card>
            <Card padding="lg">
              <p className="text-xs text-text-secondary">Pendente</p>
              <p className="mt-1 text-2xl font-light text-text-primary">
                {formatBrl(summary.billingSummary.pendingCents)}
              </p>
            </Card>
            <Card padding="lg">
              <p className="text-xs text-text-secondary">Vencido</p>
              <p className="mt-1 text-2xl font-light text-error">
                {formatBrl(summary.billingSummary.overdueCents)}
              </p>
            </Card>
            <Card padding="lg">
              <p className="text-xs text-text-secondary">Estornado</p>
              <p className="mt-1 text-2xl font-light text-text-primary">
                {formatBrl(summary.billingSummary.refundedCents)}
              </p>
            </Card>
          </div>

          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-text-primary">
                Faturas SaaS ({filteredInvoices.length})
              </h2>
              <select
                value={invoiceStatusFilter}
                onChange={(e) => setInvoiceStatusFilter(e.target.value)}
                className="h-9 rounded-xl border border-border-default bg-surface px-3 text-xs text-text-primary"
              >
                <option value="all">Todos status</option>
                <option value="paid">Pagas</option>
                <option value="pending">Pendentes</option>
                <option value="overdue">Vencidas</option>
                <option value="refunded">Estornadas</option>
                <option value="canceled">Canceladas</option>
              </select>
            </div>

            {filteredInvoices.length === 0 ? (
              <EmptyState
                title="Nenhuma fatura encontrada"
                description="Faturas de assinaturas geradas via Asaas/SyncPay aparecem aqui."
              />
            ) : (
              <div className="divide-y divide-border-default">
                {filteredInvoices.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs first:pt-0 last:pb-0"
                  >
                    <div>
                      <p className="font-semibold text-text-primary">
                        {inv.workspace_name} · Plano {inv.plan} ({inv.billing_cycle})
                      </p>
                      <p className="text-text-secondary">
                        {inv.billing_type} · Criada em {formatDate(inv.created_at)}
                        {inv.paid_at ? ` · Paga em ${formatDate(inv.paid_at)}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-sm font-semibold text-text-primary">
                        {formatBrl(inv.amount_cents)}
                      </span>
                      <Badge variant={statusVariant(inv.status)}>{inv.status}</Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ABA 4: FILAS, BOTS & EXECUÇÕES */}
      {tab === "queues" && (
        <div className="space-y-6">
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-accent" />
                <h2 className="text-base font-semibold text-text-primary">
                  Fila Outbox ({outbox.length})
                </h2>
              </div>
              {isSuperAdmin && outbox.some((o) => o.status === "failed") && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busyAction === "retry_outbox_all"}
                  leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                  onClick={() =>
                    void runAdminAction("retry_outbox_all", { action: "retry_outbox" })
                  }
                >
                  Reprocessar todas falhas
                </Button>
              )}
            </div>

            {outbox.length === 0 ? (
              <p className="text-xs text-text-secondary">
                Fila outbox limpa (zero itens pendentes ou falhos).
              </p>
            ) : (
              <div className="divide-y divide-border-default">
                {outbox.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                  >
                    <div>
                      <p className="font-semibold text-text-primary">
                        [{item.platform}] {item.community_name} · {item.kind} (tentativas:{" "}
                        {item.attempts})
                      </p>
                      <p className="text-text-secondary">
                        {formatDate(item.created_at)}
                        {item.error ? ` · Erro: ${item.error}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={statusVariant(item.status)}>{item.status}</Badge>
                      {isSuperAdmin && item.status === "failed" && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={busyAction === `retry_outbox:${item.id}`}
                          onClick={() =>
                            void runAdminAction(`retry_outbox:${item.id}`, {
                              action: "retry_outbox",
                              outboxId: item.id,
                            })
                          }
                        >
                          Reprocessar
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card padding="lg" className="space-y-4">
              <h2 className="text-base font-semibold text-text-primary">
                Entregas de Webhooks ({webhookDeliveries.length})
              </h2>
              {webhookDeliveries.length === 0 ? (
                <p className="text-xs text-text-secondary">
                  Sem entregas pendentes ou falhas no momento.
                </p>
              ) : (
                <div className="divide-y divide-border-default">
                  {webhookDeliveries.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-text-primary">
                          Endpoint {d.endpoint_id.slice(0, 8)} · HTTP{" "}
                          {d.response_status ?? "—"}
                        </p>
                        <p className="truncate text-text-secondary">
                          {d.last_error || `${d.attempts} tentativa(s)`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={statusVariant(d.status)}>{d.status}</Badge>
                        {isSuperAdmin && d.status === "failed" && (
                          <Button
                            size="sm"
                            variant="outline"
                            loading={busyAction === `retry_wh:${d.id}`}
                            onClick={() =>
                              void runAdminAction(`retry_wh:${d.id}`, {
                                action: "retry_webhook",
                                deliveryId: d.id,
                              })
                            }
                          >
                            Reenviar
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card padding="lg" className="space-y-4">
              <h2 className="text-base font-semibold text-text-primary">
                Blueprint Runs Recentes ({blueprintRuns.length})
              </h2>
              {blueprintRuns.length === 0 ? (
                <p className="text-xs text-text-secondary">
                  Nenhuma execução do Montador IA registrada.
                </p>
              ) : (
                <div className="divide-y divide-border-default">
                  {blueprintRuns.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                    >
                      <div>
                        <p className="font-semibold text-text-primary">
                          {r.workspace_name} · {r.community_name}
                        </p>
                        <p className="text-text-secondary">
                          {r.concluidos}/{r.total_itens} itens ({r.progresso}%) ·{" "}
                          {formatDate(r.created_at)}
                        </p>
                        {r.erro ? <p className="text-error">{r.erro}</p> : null}
                      </div>
                      <Badge variant={statusVariant(r.status)}>{r.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {botEvents.length > 0 && (
            <Card padding="lg" className="space-y-4">
              <h2 className="text-base font-semibold text-text-primary">
                Últimos Eventos de Monitoramento de Bots ({botEvents.length})
              </h2>
              <div className="divide-y divide-border-default">
                {botEvents.slice(0, 20).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2 text-xs first:pt-0 last:pb-0"
                  >
                    <div>
                      <p className="font-semibold text-text-primary">
                        {ev.workspace_name} · {ev.event_type}{" "}
                        {ev.bot_name ? `(${ev.bot_name})` : ""}
                      </p>
                      {ev.error_summary ? (
                        <p className="text-error">{ev.error_summary}</p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={statusVariant(ev.status)}>{ev.status}</Badge>
                      <span className="text-text-secondary">{formatDate(ev.created_at)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ABA 5: ERROS & AUDITORIA */}
      {tab === "logs" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={logView === "errors" ? "primary" : "secondary"}
                onClick={() => setLogView("errors")}
              >
                Erros do Sistema ({errors.length})
              </Button>
              <Button
                size="sm"
                variant={logView === "audit" ? "primary" : "secondary"}
                onClick={() => setLogView("audit")}
              >
                Auditoria Global ({auditLogs.length})
              </Button>
              <Button
                size="sm"
                variant={logView === "mcp" ? "primary" : "secondary"}
                onClick={() => setLogView("mcp")}
              >
                Logs MCP ({mcpLogs.length})
              </Button>
            </div>

            {logView === "errors" && isSuperAdmin && errors.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                loading={busyAction === "clear_old_errors"}
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() =>
                  void runAdminAction("clear_old_errors", {
                    action: "clear_old_errors",
                    days: 7,
                  })
                }
              >
                Limpar erros &gt; 7 dias
              </Button>
            )}
          </div>

          {logView === "errors" && (
            <Card padding="lg" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-text-primary">
                  Logs Persistentes de Erro ({filteredErrors.length})
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={errorSearch}
                    onChange={(e) => setErrorSearch(e.target.value)}
                    placeholder="Filtrar mensagem..."
                    className="h-9 rounded-xl border border-border-default bg-surface px-3 text-xs text-text-primary"
                  />
                  <select
                    value={errorSourceFilter}
                    onChange={(e) => setErrorSourceFilter(e.target.value)}
                    className="h-9 rounded-xl border border-border-default bg-surface px-3 text-xs text-text-primary"
                  >
                    <option value="all">Todas origens</option>
                    <option value="web">web</option>
                    <option value="worker">worker</option>
                    <option value="webhook">webhook</option>
                    <option value="billing">billing</option>
                    <option value="cron">cron</option>
                  </select>
                </div>
              </div>

              {filteredErrors.length === 0 ? (
                <EmptyState
                  title="Nenhum erro encontrado"
                  description="Erros capturados pelo painel, webhooks ou worker aparecem aqui."
                />
              ) : (
                <div className="divide-y divide-border-default">
                  {filteredErrors.map((err) => (
                    <div
                      key={err.id}
                      className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs first:pt-0 last:pb-0"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={statusVariant(err.level)}>{err.level}</Badge>
                            <Badge variant="neutral">{err.source}</Badge>
                            <span className="text-text-secondary">
                              {formatDate(err.created_at)}
                            </span>
                          </div>
                          <p className="font-medium text-text-primary break-words">
                            {err.message}
                          </p>
                        </div>
                      </div>
                      {isSuperAdmin && (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={busyAction === `del_err:${err.id}`}
                          onClick={() =>
                            void runAdminAction(`del_err:${err.id}`, {
                              action: "clear_old_errors",
                              errorId: err.id,
                            })
                          }
                        >
                          Remover
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {logView === "audit" && (
            <Card padding="lg" className="space-y-4">
              <h2 className="text-base font-semibold text-text-primary">
                Trilha de Auditoria Global ({auditLogs.length})
              </h2>
              <div className="divide-y divide-border-default">
                {auditLogs.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                  >
                    <div>
                      <p className="font-semibold text-text-primary">
                        {a.action}{" "}
                        <span className="font-normal text-text-secondary">
                          ({a.workspace_name})
                        </span>
                      </p>
                      <p className="text-text-secondary">
                        ator: {a.actor_type} {a.target_type ? `· alvo: ${a.target_type}` : ""}
                      </p>
                    </div>
                    <span className="text-text-secondary">{formatDate(a.created_at)}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {logView === "mcp" && (
            <Card padding="lg" className="space-y-4">
              <h2 className="text-base font-semibold text-text-primary">
                Últimas Chamadas MCP ({mcpLogs.length})
              </h2>
              <div className="divide-y divide-border-default">
                {mcpLogs.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-text-primary">
                        {m.tool_name}{" "}
                        <span className="font-normal text-text-secondary">
                          · {m.workspace_name}
                        </span>
                      </p>
                      <p className="truncate text-text-secondary">{m.result_summary}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={statusVariant(m.status)}>{m.status}</Badge>
                      <span className="text-text-secondary">{formatDate(m.created_at)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ABA 6: CONTATO & LGPD */}
      {tab === "inbox_lgpd" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-accent" />
              <h2 className="text-base font-semibold text-text-primary">
                Mensagens de Contato & Waitlist ({contacts.length})
              </h2>
            </div>
            {contacts.length === 0 ? (
              <EmptyState
                title="Nenhuma mensagem"
                description="Mensagens enviadas pela página /contato aparecerão aqui."
              />
            ) : (
              <div className="divide-y divide-border-default">
                {contacts.map((c) => (
                  <div key={c.id} className="space-y-1 py-3 text-xs first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-text-primary">
                        {c.name} ({c.email})
                        {c.company ? ` · ${c.company}` : ""}
                      </span>
                      <Badge variant={c.kind === "enterprise_quote" ? "primary" : "neutral"}>
                        {c.kind === "enterprise_quote" ? "Enterprise" : c.kind}
                      </Badge>
                    </div>
                    {(c.estimated_members || c.estimated_communities) && (
                      <p className="text-[11px] font-medium text-accent">
                        Estimativa: {c.estimated_members?.toLocaleString("pt-BR") ?? "—"} membros · {c.estimated_communities ?? "—"} comunidades
                      </p>
                    )}
                    <p className="whitespace-pre-wrap text-text-secondary">{c.message}</p>
                    <p className="text-[11px] text-text-secondary">
                      {formatDate(c.created_at)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-accent" />
              <h2 className="text-base font-semibold text-text-primary">
                Solicitações LGPD ({lgpdRequests.length})
              </h2>
            </div>
            {lgpdRequests.length === 0 ? (
              <EmptyState
                title="Nenhuma solicitação LGPD"
                description="Pedidos feitos no Portal do Titular aparecerão aqui."
              />
            ) : (
              <div className="divide-y divide-border-default">
                {lgpdRequests.map((req) => (
                  <div key={req.id} className="space-y-2 py-3 text-xs first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-text-primary">
                        {req.workspace_name} · {req.request_type} ({req.platform})
                      </span>
                      <Badge variant={statusVariant(req.status)}>{req.status}</Badge>
                    </div>
                    {req.details ? (
                      <p className="text-text-secondary">{req.details}</p>
                    ) : null}
                    <p className="text-[11px] text-text-secondary">
                      Prazo legal: {formatDate(req.due_at)} · Criada: {formatDate(req.created_at)}
                    </p>
                    {isSuperAdmin &&
                      req.status !== "completed" &&
                      req.status !== "rejected" && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button
                            size="sm"
                            variant="outline"
                            loading={busyAction === `lgpd:${req.id}`}
                            onClick={() =>
                              void runAdminAction(`lgpd:${req.id}`, {
                                action: "update_lgpd_status",
                                requestId: req.id,
                                status: "in_progress",
                              })
                            }
                          >
                            Em andamento
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            loading={busyAction === `lgpd:${req.id}`}
                            onClick={() =>
                              void runAdminAction(`lgpd:${req.id}`, {
                                action: "update_lgpd_status",
                                requestId: req.id,
                                status: "completed",
                              })
                            }
                          >
                            Concluir
                          </Button>
                        </div>
                      )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Modal Inspeção somente leitura expandida */}
      <Modal
        open={Boolean(inspection)}
        onClose={() => setInspection(null)}
        title={`Inspeção somente leitura: ${inspection?.workspace.name ?? ""}`}
        description="Acesso auditado automaticamente em audit_logs."
        size="lg"
      >
        {inspection && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-border-default bg-surface p-4 text-xs sm:grid-cols-3">
              <div>
                <p className="text-text-secondary">Plano SaaS</p>
                <p className="font-semibold text-text-primary">
                  {inspection.subscription.plan} ({inspection.subscription.status})
                </p>
              </div>
              <div>
                <p className="text-text-secondary">Membros monitorados</p>
                <p className="font-semibold text-text-primary">
                  {inspection.peopleCount}
                </p>
              </div>
              <div>
                <p className="text-text-secondary">Eventos auditados</p>
                <p className="font-semibold text-text-primary">
                  {inspection.auditEventsCount}
                </p>
              </div>
              <div>
                <p className="text-text-secondary">Fluxos / Comandos</p>
                <p className="font-semibold text-text-primary">
                  {inspection.flowsCount} fluxos · {inspection.commandsCount} comandos
                </p>
              </div>
              <div>
                <p className="text-text-secondary">Webhooks ativos</p>
                <p className="font-semibold text-text-primary">
                  {inspection.webhooksCount}
                </p>
              </div>
              <div>
                <p className="text-text-secondary">Aprovações pendentes</p>
                <p className="font-semibold text-text-primary">
                  {inspection.pendingActionsCount}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase text-text-secondary">
                Comunidades
              </p>
              {inspection.communities.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-2xl border border-border-default p-3 text-xs"
                >
                  <span>
                    {c.name} ({c.platform}
                    {c.discord_bot_mode ? ` · ${c.discord_bot_mode}` : ""})
                  </span>
                  <Badge variant={statusVariant(c.bot_status)}>{c.bot_status}</Badge>
                </div>
              ))}
            </div>

            {inspection.invoices.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase text-text-secondary">
                  Últimas faturas deste workspace
                </p>
                <div className="space-y-1.5">
                  {inspection.invoices.slice(0, 5).map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between rounded-xl border border-border-default px-3 py-2 text-xs"
                    >
                      <span>
                        Plano {inv.plan} · {formatDate(inv.created_at)}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono">{formatBrl(inv.amount_cents)}</span>
                        <Badge variant={statusVariant(inv.status)}>{inv.status}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {inspection.recentErrors.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase text-text-secondary">
                  Últimos erros do workspace
                </p>
                <div className="space-y-1 text-xs text-error">
                  {inspection.recentErrors.slice(0, 5).map((e) => (
                    <p key={e.id}>
                      [{e.source}] {e.message}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Modal Editar Assinatura (somente super_admin) */}
      <Modal
        open={Boolean(editingSubWs)}
        onClose={() => setEditingSubWs(null)}
        title={`Alterar plano: ${editingSubWs?.name ?? ""}`}
        description="Ação registrada em audit_logs. Altera apenas o plano/status SaaS do workspace."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingSubWs(null)}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              loading={busyAction === "update_sub"}
              onClick={async () => {
                if (!editingSubWs) return;
                const ok = await runAdminAction("update_sub", {
                  action: "update_subscription",
                  workspaceId: editingSubWs.id,
                  plan: editPlan,
                  status: editSubStatus,
                  ...(editPlan === "enterprise"
                    ? {
                        enterpriseContract: {
                          monthlyPriceCents: Math.max(89900, Math.round(Number(entMonthlyReais || 899) * 100)),
                          includedMembers: Math.max(1000, Math.round(Number(entIncludedMembers || 100000))),
                          maxCommunities: Math.max(1, Math.round(Number(entMaxCommunities || 50))),
                          maxWorkspaces: Math.max(1, Math.round(Number(entMaxWorkspaces || 10))),
                          overageBlockSizeMembers: 50000,
                          overageBlockPriceCents: Math.max(0, Math.round(Number(entOveragePriceReais || 149) * 100)),
                          graceDays: Math.min(7, Math.max(3, Math.round(Number(entGraceDays || 5)))),
                          notes: entNotes.trim() || undefined,
                        },
                      }
                    : {}),
                });
                if (ok) setEditingSubWs(null);
              }}
            >
              Salvar assinatura
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Plano</label>
            <select
              value={editPlan}
              onChange={(e) =>
                setEditPlan(e.target.value as "free" | "creator" | "pro" | "enterprise")
              }
              className="h-10 w-full rounded-xl border border-border-default bg-surface px-3 text-sm text-text-primary"
            >
              <option value="free">Grátis (free)</option>
              <option value="creator">Criador (creator)</option>
              <option value="pro">Pro (pro)</option>
              <option value="enterprise">Enterprise (sob contrato)</option>
            </select>
          </div>
          {editPlan === "enterprise" && (
            <div className="space-y-2.5 rounded-2xl border border-border-default bg-surface p-3 text-xs">
              <p className="font-semibold text-text-primary">Contrato Enterprise</p>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-text-secondary">Mensalidade (R$)</span>
                  <input
                    type="number"
                    min={899}
                    value={entMonthlyReais}
                    onChange={(e) => setEntMonthlyReais(e.target.value)}
                    className="h-9 w-full rounded-xl border border-border-default bg-primary px-2.5 text-text-primary"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-text-secondary">Membros incluídos</span>
                  <input
                    type="number"
                    min={1000}
                    value={entIncludedMembers}
                    onChange={(e) => setEntIncludedMembers(e.target.value)}
                    className="h-9 w-full rounded-xl border border-border-default bg-primary px-2.5 text-text-primary"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-text-secondary">Comunidades</span>
                  <input
                    type="number"
                    min={1}
                    value={entMaxCommunities}
                    onChange={(e) => setEntMaxCommunities(e.target.value)}
                    className="h-9 w-full rounded-xl border border-border-default bg-primary px-2.5 text-text-primary"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-text-secondary">Excedente +50k (R$)</span>
                  <input
                    type="number"
                    min={0}
                    value={entOveragePriceReais}
                    onChange={(e) => setEntOveragePriceReais(e.target.value)}
                    className="h-9 w-full rounded-xl border border-border-default bg-primary px-2.5 text-text-primary"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-text-secondary">Workspaces</span>
                  <input
                    type="number"
                    min={1}
                    value={entMaxWorkspaces}
                    onChange={(e) => setEntMaxWorkspaces(e.target.value)}
                    className="h-9 w-full rounded-xl border border-border-default bg-primary px-2.5 text-text-primary"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-text-secondary">Tolerância (3-7d)</span>
                  <input
                    type="number"
                    min={3}
                    max={7}
                    value={entGraceDays}
                    onChange={(e) => setEntGraceDays(e.target.value)}
                    className="h-9 w-full rounded-xl border border-border-default bg-primary px-2.5 text-text-primary"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-text-secondary">Observações contratuais</span>
                <input
                  type="text"
                  value={entNotes}
                  onChange={(e) => setEntNotes(e.target.value)}
                  placeholder="Proposta aprovada / SLA / retenção"
                  className="h-9 w-full rounded-xl border border-border-default bg-primary px-2.5 text-text-primary"
                />
              </label>
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Status</label>
            <select
              value={editSubStatus}
              onChange={(e) =>
                setEditSubStatus(
                  e.target.value as "trialing" | "active" | "past_due" | "canceled"
                )
              }
              className="h-10 w-full rounded-xl border border-border-default bg-surface px-3 text-sm text-text-primary"
            >
              <option value="active">Ativa (active)</option>
              <option value="trialing">Trial (trialing)</option>
              <option value="past_due">Inadimplente (past_due)</option>
              <option value="canceled">Cancelada (canceled)</option>
            </select>
          </div>
        </div>
      </Modal>
      </div>
    </div>
  );
}
