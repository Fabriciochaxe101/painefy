"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  Clock,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
  XCircle,
} from "lucide-react";
import { ROUTES } from "@/lib/routes";
import type { BotConnectionState } from "@/lib/types/database";
import { Card } from "@/components/ui/Card";
import { Badge, PlatformBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";
import { ContextualErrorHelpBox } from "@/components/help/ContextualErrorHelpBox";
import { ConfigTestButton } from "@/components/help/ConfigTestButton";

interface MonitoringBotItem {
  communityId: string;
  communityName: string;
  platform: "discord" | "telegram";
  botMode: "official" | "custom";
  botName: string | null;
  botApplicationId: string | null;
  connectionStatus: BotConnectionState;
  lastConnectedAt: string | null;
  lastEventAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  gatewayLatencyMs: number | null;
  eventsProcessedCount: number;
  messagesSentCount: number;
  sendFailuresCount: number;
  reconnectCount: number;
  permissionsOk: boolean | null;
  intentsOk: boolean | null;
  conflictDetected: boolean;
  conflictNote: string | null;
  outboxPendingCount: number;
  outboxFailedLast24h: number;
  healthIssues: Array<{ code?: string; severity?: string; message?: string }>;
  lastHealthCheckAt: string | null;
}

interface MonitoringEventItem {
  id: string;
  community_id: string | null;
  bot_name: string | null;
  bot_mode: "official" | "custom";
  event_type: string;
  status: "success" | "warning" | "error";
  duration_ms: number | null;
  error_code: string | null;
  error_summary: string | null;
  correlation_id: string;
  created_at: string;
}

interface MonitoringAlertItem {
  id: string;
  community_id: string | null;
  type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string;
  link_href: string | null;
  created_at: string;
}

interface MonitoringResponse {
  worker: {
    alive: boolean;
    status: string;
    lastSeenAt: string | null;
    ageMs: number | null;
    metadata: Record<string, unknown>;
  };
  bots: MonitoringBotItem[];
  events: MonitoringEventItem[];
  alerts: MonitoringAlertItem[];
}

const CONNECTION_BADGE: Record<
  BotConnectionState,
  {
    label: string;
    variant: "success" | "error" | "warning" | "primary" | "neutral";
  }
> = {
  online: { label: "Online", variant: "success" },
  offline: { label: "Offline", variant: "error" },
  reconnecting: { label: "Reconectando", variant: "primary" },
  auth_error: { label: "Erro de autenticação", variant: "error" },
  insufficient_permissions: {
    label: "Permissões insuficientes",
    variant: "warning",
  },
  unknown: { label: "Sem dados suficientes", variant: "neutral" },
};

export function BotMonitoringClient() {
  const { toast } = useToast();
  const [data, setData] = useState<MonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [auditingId, setAuditingId] = useState<string | null>(null);

  const [communityFilter, setCommunityFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [period, setPeriod] = useState("7d");

  const loadMonitoring = useCallback(
    async (silent = false, swr = false) => {
      const cacheKey = `monitoring:${communityFilter}:${statusFilter}:${period}`;
      try {
        if (swr) {
          const hit = readPanelCache<MonitoringResponse>(cacheKey, 30_000);
          if (hit) {
            setData(hit.data);
            setLoading(false);
            if (hit.isFresh) return;
          } else if (!silent) {
            setLoading(true);
          }
        } else {
          if (!silent) setLoading(true);
          else setRefreshing(true);
        }

        const qs = new URLSearchParams();
        if (communityFilter) qs.set("communityId", communityFilter);
        if (statusFilter) qs.set("status", statusFilter);
        if (period) qs.set("period", period);

        const res = await fetch(`/api/monitoring?${qs.toString()}`, {
          cache: "no-store",
        });
        const json = (await res.json()) as MonitoringResponse & { error?: string };
        if (!res.ok) {
          throw new Error(json.error || "Erro ao carregar monitoramento.");
        }
        setData(json);
        writePanelCache(cacheKey, json);
      } catch (err) {
        toast({
          type: "error",
          title: "Falha ao atualizar monitoramento",
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [communityFilter, statusFilter, period, toast]
  );

  useEffect(() => {
    void loadMonitoring(false, true);
  }, [loadMonitoring]);

  async function handleAuditCommunity(communityId: string) {
    try {
      setAuditingId(communityId);
      const res = await fetch("/api/monitoring", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ communityId }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || "Falha na auditoria.");
      }
      toast({
        type: "success",
        title: "Auditoria concluída",
        description: "Métricas e permissões atualizadas em tempo real.",
      });
      await loadMonitoring(true);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro na auditoria",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setAuditingId(null);
    }
  }

  const commNameMap = new Map(
    (data?.bots ?? []).map((b) => [b.communityId, b.communityName])
  );

  return (
    <div className="flex flex-col gap-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <Link
            href={ROUTES.comunidades}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-text-secondary hover:text-text-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para Comunidades
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="heading-page text-text-primary">
              Saúde &amp; Monitoramento dos Bots
            </h1>
            <HelpButton tutorialId="bots-monitoring" label="Como monitorar?" />
          </div>
          <p className="text-sm text-text-secondary">
            Conexão Gateway em tempo real, latência, fila de envio, permissões, intents e histórico auditável por bot.
          </p>
        </div>

        <Button
          variant="secondary"
          loading={refreshing}
          leftIcon={<RefreshCw className="h-4 w-4" />}
          onClick={() => void loadMonitoring(true)}
        >
          Atualizar
        </Button>
      </div>

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-24 w-full rounded-3xl" />
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-56 rounded-3xl" />
            <Skeleton className="h-56 rounded-3xl" />
          </div>
        </div>
      ) : !data ? null : (
        <>
          {/* Barra de status do Worker Gateway */}
          <Card padding="md" data-tour="monitoring-worker-card">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-2xl ${
                    data.worker.alive
                      ? "bg-success-soft text-success"
                      : "bg-danger-soft text-danger"
                  }`}
                >
                  {data.worker.alive ? (
                    <Server className="h-5 w-5" />
                  ) : (
                    <WifiOff className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-text-primary">
                      Worker Multi-Bot &amp; Filas
                    </h2>
                    <Badge variant={data.worker.alive ? "success" : "error"}>
                      {data.worker.alive ? "Worker ativo" : "Worker indisponível"}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-text-secondary">
                    {data.worker.lastSeenAt
                      ? `Último heartbeat: ${new Date(
                          data.worker.lastSeenAt
                        ).toLocaleString("pt-BR")}`
                      : "Nenhum heartbeat recebido ainda — inicie o processo em /worker."}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-text-secondary">
                <span>
                  Sessões ativas:{" "}
                  <strong className="text-text-primary">
                    {String(data.worker.metadata.activeBotSessions ?? 0)}
                  </strong>
                </span>
                <span>
                  Servidores:{" "}
                  <strong className="text-text-primary">
                    {String(data.worker.metadata.guilds ?? 0)}
                  </strong>
                </span>
                <span>
                  Latência média:{" "}
                  <strong className="text-text-primary">
                    {typeof data.worker.metadata.wsPingMs === "number" &&
                    data.worker.metadata.wsPingMs >= 0
                      ? `${data.worker.metadata.wsPingMs} ms`
                      : "N/D"}
                  </strong>
                </span>
              </div>
            </div>
          </Card>

          {/* Cards individuais por Bot */}
          {data.bots.length === 0 ? (
            <Card padding="lg">
              <EmptyState
                icon={<Activity className="h-7 w-7" />}
                title="Nenhum bot conectado"
                description="Conecte um servidor Discord (bot oficial ou próprio) ou bot Telegram para acompanhar métricas reais."
                action={
                  <Link href={ROUTES.comunidades}>
                    <Button variant="primary">Ir para Comunidades</Button>
                  </Link>
                }
              />
            </Card>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {data.bots.map((bot) => {
                const st = CONNECTION_BADGE[bot.connectionStatus];
                return (
                  <Card
                    key={bot.communityId}
                    padding="md"
                    className="flex flex-col gap-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-text-primary">
                            {bot.botName || bot.communityName}
                          </h3>
                          <PlatformBadge platform={bot.platform} />
                          <Badge variant="neutral">
                            {bot.botMode === "custom"
                              ? "Bot próprio"
                              : "Bot oficial"}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-text-secondary">
                          Comunidade: <strong>{bot.communityName}</strong>
                          {bot.botApplicationId
                            ? ` · App ID ${bot.botApplicationId}`
                            : ""}
                        </p>
                      </div>
                      <Badge variant={st.variant}>{st.label}</Badge>
                    </div>

                    {/* Grid compacto de telemetria real */}
                    <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-border-default bg-surface p-3 text-xs sm:grid-cols-3">
                      <div>
                        <p className="text-[11px] text-text-secondary">Latência Gateway</p>
                        <p className="font-semibold text-text-primary">
                          {bot.gatewayLatencyMs !== null
                            ? `${bot.gatewayLatencyMs} ms`
                            : "Não aplicável"}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-text-secondary">Eventos processados</p>
                        <p className="font-semibold text-text-primary">
                          {bot.eventsProcessedCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-text-secondary">Mensagens enviadas</p>
                        <p className="font-semibold text-text-primary">
                          {bot.messagesSentCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-text-secondary">Falhas de envio</p>
                        <p
                          className={`font-semibold ${
                            bot.sendFailuresCount > 0 || bot.outboxFailedLast24h > 0
                              ? "text-danger"
                              : "text-text-primary"
                          }`}
                        >
                          {bot.sendFailuresCount} (24h: {bot.outboxFailedLast24h})
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-text-secondary">Reconexões</p>
                        <p className="font-semibold text-text-primary">
                          {bot.reconnectCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-text-secondary">Fila pendente</p>
                        <p
                          className={`font-semibold ${
                            bot.outboxPendingCount > 15
                              ? "text-warning"
                              : "text-text-primary"
                          }`}
                        >
                          {bot.outboxPendingCount}
                        </p>
                      </div>
                    </div>

                    {/* Permissões, Intents e Datas */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge
                        variant={
                          bot.permissionsOk === true
                            ? "success"
                            : bot.permissionsOk === false
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {bot.permissionsOk === true ? (
                          <ShieldCheck className="h-3 w-3" />
                        ) : (
                          <ShieldAlert className="h-3 w-3" />
                        )}
                        Permissões:{" "}
                        {bot.permissionsOk === true
                          ? "OK"
                          : bot.permissionsOk === false
                            ? "Requer ajuste"
                            : "Não verificado"}
                      </Badge>

                      <Badge
                        variant={
                          bot.intentsOk === true
                            ? "success"
                            : bot.intentsOk === false
                              ? "warning"
                              : "neutral"
                        }
                      >
                        Intents / Privacy:{" "}
                        {bot.intentsOk === true
                          ? "OK"
                          : bot.intentsOk === false
                            ? "Atenção"
                            : "Não verificado"}
                      </Badge>

                      {bot.conflictDetected && (
                        <Badge variant="error">
                          <AlertTriangle className="h-3 w-3" />
                          Possível conflito de sessão externa
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-col gap-0.5 text-[11px] text-text-secondary">
                      <span>
                        Última conexão:{" "}
                        {bot.lastConnectedAt
                          ? new Date(bot.lastConnectedAt).toLocaleString("pt-BR")
                          : "Sem registro"}
                      </span>
                      <span>
                        Último evento recebido:{" "}
                        {bot.lastEventAt
                          ? new Date(bot.lastEventAt).toLocaleString("pt-BR")
                          : "Sem registro"}
                      </span>
                    </div>

                    {(bot.lastErrorMessage || bot.conflictNote) && (
                      <ContextualErrorHelpBox
                        error={
                          bot.conflictNote ||
                          bot.lastErrorMessage ||
                          bot.lastErrorCode ||
                          "Erro operacional"
                        }
                        severity={
                          bot.connectionStatus === "auth_error" ||
                          bot.connectionStatus === "offline"
                            ? "critical"
                            : "warning"
                        }
                      />
                    )}

                    <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border-default pt-3">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={auditingId === bot.communityId}
                        leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                        onClick={() => void handleAuditCommunity(bot.communityId)}
                      >
                        Auditar agora
                      </Button>

                      <ConfigTestButton
                        targetType="bot"
                        communityId={bot.communityId}
                        label="Testar configuração"
                      />

                      {bot.platform === "discord" && (
                        <Link href={ROUTES.comunidadePermissoes(bot.communityId)}>
                          <Button size="sm" variant="outline">
                            Permissões &amp; Segurança
                          </Button>
                        </Link>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Alertas automáticos recentes */}
          {data.alerts.length > 0 && (
            <Card padding="lg" className="space-y-3">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-warning" />
                <h2 className="text-base font-semibold text-text-primary">
                  Alertas automáticos recentes
                </h2>
              </div>
              <div className="grid gap-2.5 md:grid-cols-2">
                {data.alerts.slice(0, 6).map((alert) => (
                  <div
                    key={alert.id}
                    className="rounded-2xl border border-border-default bg-surface p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-text-primary">
                        {alert.title}
                      </span>
                      <Badge
                        variant={
                          alert.severity === "critical" ? "error" : "warning"
                        }
                      >
                        {alert.severity === "critical" ? "Crítico" : "Aviso"}
                      </Badge>
                    </div>
                    <p className="mt-1 text-text-secondary">{alert.body}</p>
                    <p className="mt-1.5 text-[11px] text-text-secondary/80">
                      {new Date(alert.created_at).toLocaleString("pt-BR")}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Histórico consultável de eventos */}
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-text-primary">
                  Histórico de eventos e testes dos bots
                </h2>
                <p className="text-xs text-text-secondary">
                  Sem armazenamento de tokens nem conteúdo de mensagens. Inclui correlation ID para auditoria.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filtrar eventos por comunidade"
                  value={communityFilter}
                  onChange={(e) => setCommunityFilter(e.target.value)}
                  className="h-9 rounded-full border border-border-default bg-primary px-3 text-xs text-text-primary focus:border-accent focus:outline-none"
                >
                  <option value="">Todas comunidades</option>
                  {data.bots.map((b) => (
                    <option key={b.communityId} value={b.communityId}>
                      {b.communityName}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filtrar eventos por status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 rounded-full border border-border-default bg-primary px-3 text-xs text-text-primary focus:border-accent focus:outline-none"
                >
                  <option value="">Todos status</option>
                  <option value="success">Sucesso</option>
                  <option value="warning">Aviso</option>
                  <option value="error">Erro</option>
                </select>

                <select
                  aria-label="Filtrar eventos por período"
                  value={period}
                  onChange={(e) => setPeriod(e.target.value)}
                  className="h-9 rounded-full border border-border-default bg-primary px-3 text-xs text-text-primary focus:border-accent focus:outline-none"
                >
                  <option value="24h">Últimas 24h</option>
                  <option value="7d">Últimos 7 dias</option>
                  <option value="30d">Últimos 30 dias</option>
                </select>
              </div>
            </div>

            {data.events.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border-default py-10 text-center text-xs text-text-secondary">
                Nenhum evento de monitoramento registrado para este filtro ainda.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-default bg-surface text-[11px] font-medium uppercase tracking-wider text-text-secondary">
                      <th className="px-4 py-3">Data / Hora</th>
                      <th className="px-4 py-3">Bot / Comunidade</th>
                      <th className="px-4 py-3">Evento</th>
                      <th className="px-4 py-3">Resultado</th>
                      <th className="px-4 py-3">Duração</th>
                      <th className="px-4 py-3">Código / Detalhe</th>
                      <th className="px-4 py-3">Correlação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default">
                    {data.events.map((ev) => (
                      <tr key={ev.id} className="hover:bg-surface/60">
                        <td className="whitespace-nowrap px-4 py-2.5 text-text-secondary">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {new Date(ev.created_at).toLocaleString("pt-BR")}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-text-primary">
                          <p className="font-medium">
                            {ev.community_id
                              ? commNameMap.get(ev.community_id) ?? "Comunidade"
                              : "Workspace"}
                          </p>
                          <p className="text-[11px] text-text-secondary">
                            {ev.bot_name ||
                              (ev.bot_mode === "custom"
                                ? "Bot próprio"
                                : "Bot oficial")}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-text-primary">
                          {ev.event_type}
                        </td>
                        <td className="px-4 py-2.5">
                          {ev.status === "success" ? (
                            <Badge variant="success">
                              <CheckCircle2 className="h-3 w-3" />
                              OK
                            </Badge>
                          ) : ev.status === "warning" ? (
                            <Badge variant="warning">Aviso</Badge>
                          ) : (
                            <Badge variant="error">
                              <XCircle className="h-3 w-3" />
                              Erro
                            </Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-text-secondary">
                          {ev.duration_ms !== null ? `${ev.duration_ms} ms` : "—"}
                        </td>
                        <td className="max-w-xs px-4 py-2.5 text-text-secondary">
                          {ev.error_code && (
                            <span className="mr-1.5 font-mono text-[11px] font-semibold text-danger">
                              [{ev.error_code}]
                            </span>
                          )}
                          <span className="line-clamp-2">
                            {ev.error_summary || "—"}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-text-secondary">
                          {ev.correlation_id}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
