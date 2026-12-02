import type { Metadata } from "next";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  Server,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { BRAND } from "@/lib/brand";
import { ROUTES } from "@/lib/routes";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { StatusRefreshButton } from "@/components/marketing/StatusRefreshButton";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `Status dos Serviços | ${BRAND.name}`,
  description: `Monitoramento em tempo real da disponibilidade do painel, armazenamento e mensageria do ${BRAND.name}.`,
};

type ServiceState = "online" | "degraded" | "offline";

export default async function StatusPage() {
  const checkedAt = new Date();
  let isAuthenticated = false;
  let dbOk = false;
  let dbLatencyMs: number | null = null;
  let workerStatus: ServiceState = "offline";
  let workerLastSeen: string | null = null;
  let workerMeta: Record<string, unknown> = {};

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    isAuthenticated = Boolean(user);
  } catch {
    isAuthenticated = false;
  }

  try {
    const admin = createAdminClient();
    const t0 = Date.now();
    const { error } = await admin.from("workspaces").select("id").limit(1);
    dbLatencyMs = Date.now() - t0;
    dbOk = !error;

    const { data: hb } = await admin
      .from("worker_heartbeats")
      .select("status, last_seen_at, metadata")
      .eq("id", "discord-main")
      .maybeSingle();

    if (hb?.last_seen_at) {
      workerLastSeen = hb.last_seen_at;
      const ageMs = Date.now() - new Date(hb.last_seen_at).getTime();
      if (ageMs <= 90_000) {
        workerStatus = hb.status === "degraded" ? "degraded" : "online";
      } else if (ageMs <= 5 * 60_000) {
        workerStatus = "degraded";
      } else {
        workerStatus = "offline";
      }
      workerMeta = (hb.metadata as Record<string, unknown>) ?? {};
    }
  } catch {
    dbOk = false;
  }

  const allHealthy = dbOk && workerStatus === "online";
  const partialHealthy = dbOk && workerStatus !== "online";

  const services = [
    {
      name: "Painel Web & API",
      description:
        "Interface web, autenticação, API pública v1, servidor MCP e webhooks em tempo real.",
      detail: "Disponibilidade imediata",
      status: "online" as ServiceState,
      icon: Server,
    },
    {
      name: "Banco de Dados & Armazenamento",
      description:
        "Persistência de conversas, isolamento lógico entre workspaces e cofres de mídia privados.",
      detail:
        dbOk && dbLatencyMs !== null
          ? `Tempo de resposta: ${dbLatencyMs} ms`
          : "Sem resposta no momento",
      status: dbOk ? ("online" as ServiceState) : ("offline" as ServiceState),
      icon: Database,
    },
    {
      name: "Mensageria & Automação (Discord e Telegram)",
      description:
        "Processamento de filas de saída, moderação automática, webhooks e fluxos de conversa.",
      detail: workerLastSeen
        ? `Último sinal: ${new Date(workerLastSeen).toLocaleString("pt-BR")}`
        : "Aguardando sinal do serviço de mensageria",
      status: workerStatus,
      icon: Bot,
    },
  ];

  const checkedAtLabel = checkedAt.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <MarketingShell isAuthenticated={isAuthenticated} surface="surface">
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-10">
        {/* Cabeçalho do status */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">
              Monitoramento operacional
            </p>
            <h1 className="mt-1.5 text-3xl font-light tracking-tight sm:text-4xl">
              Status dos Serviços
            </h1>
          </div>

          <StatusRefreshButton checkedAtLabel={checkedAtLabel} />
        </div>

        {/* Cartão resumo */}
        <div className="mt-6 rounded-3xl border border-border-default bg-primary p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                  allHealthy
                    ? "bg-success-soft text-success"
                    : partialHealthy
                      ? "bg-warning-soft text-warning"
                      : "bg-error-soft text-error"
                }`}
              >
                {allHealthy ? (
                  <CheckCircle2 className="h-6 w-6" />
                ) : partialHealthy ? (
                  <AlertTriangle className="h-6 w-6" />
                ) : (
                  <XCircle className="h-6 w-6" />
                )}
              </div>

              <div>
                <h2 className="text-xl font-medium tracking-tight text-text-primary sm:text-2xl">
                  {allHealthy
                    ? "Todos os sistemas operacionais"
                    : partialHealthy
                      ? "Operação parcial detectada"
                      : "Instabilidade detectada"}
                </h2>
                <p className="mt-0.5 text-xs text-text-secondary">
                  {allHealthy
                    ? "Todos os componentes principais do Painefy estão operando normalmente."
                    : partialHealthy
                      ? "O painel web e os dados estão normais, mas o serviço de mensageria precisa de atenção."
                      : "Um ou mais componentes essenciais não responderam à verificação."}
                </p>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold ${
                allHealthy
                  ? "bg-success-soft text-success"
                  : partialHealthy
                    ? "bg-warning-soft text-warning"
                    : "bg-error-soft text-error"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  allHealthy
                    ? "bg-success"
                    : partialHealthy
                      ? "bg-warning"
                      : "bg-error"
                }`}
              />
              {allHealthy
                ? "100% Operacional"
                : partialHealthy
                  ? "Degradação parcial"
                  : "Indisponível"}
            </span>
          </div>

          {/* Lista de componentes */}
          <div className="mt-8 space-y-3">
            {services.map((svc) => {
              const Icon = svc.icon;
              const badgeClass =
                svc.status === "online"
                  ? "bg-success-soft text-success"
                  : svc.status === "degraded"
                    ? "bg-warning-soft text-warning"
                    : "bg-error-soft text-error";
              const dotClass =
                svc.status === "online"
                  ? "bg-success"
                  : svc.status === "degraded"
                    ? "bg-warning"
                    : "bg-error";
              const label =
                svc.status === "online"
                  ? "Operacional"
                  : svc.status === "degraded"
                    ? "Degradado"
                    : "Offline";

              return (
                <div
                  key={svc.name}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border-default bg-surface p-4 sm:p-5"
                >
                  <div className="flex items-start gap-3.5">
                    <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-border-default bg-primary text-text-primary">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-text-primary">
                        {svc.name}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-text-secondary">
                        {svc.description}
                      </p>
                      <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-text-secondary/90">
                        <Clock className="h-3 w-3" />
                        {svc.detail}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium ${badgeClass}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                    {label}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Métricas adicionais quando disponíveis */}
          {(typeof workerMeta.guilds === "number" ||
            typeof workerMeta.wsPingMs === "number" ||
            typeof workerMeta.uptimeSec === "number") && (
            <div className="mt-6 grid gap-3 border-t border-border-default pt-5 sm:grid-cols-3">
              {typeof workerMeta.guilds === "number" && (
                <div className="rounded-2xl border border-border-default bg-surface px-4 py-3">
                  <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                    Comunidades conectadas
                  </p>
                  <p className="mt-1 text-lg font-semibold text-text-primary">
                    {String(workerMeta.guilds)}
                  </p>
                </div>
              )}
              {typeof workerMeta.wsPingMs === "number" && (
                <div className="rounded-2xl border border-border-default bg-surface px-4 py-3">
                  <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                    Latência Discord Gateway
                  </p>
                  <p className="mt-1 text-lg font-semibold text-text-primary">
                    {String(workerMeta.wsPingMs)} ms
                  </p>
                </div>
              )}
              {typeof workerMeta.uptimeSec === "number" && (
                <div className="rounded-2xl border border-border-default bg-surface px-4 py-3">
                  <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                    Tempo contínuo ativo
                  </p>
                  <p className="mt-1 text-lg font-semibold text-text-primary">
                    {Math.round(Number(workerMeta.uptimeSec) / 60)} min
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Rodapé informativo e atalhos */}
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <div className="flex items-start justify-between gap-4 rounded-3xl border border-border-default bg-primary p-5">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Activity className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-text-primary">
                  Endpoint de monitoramento JSON
                </p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Integre verificações automatizadas via{" "}
                  <code className="font-mono text-text-primary">/api/status</code>.
                </p>
              </div>
            </div>
            <Link
              href="/api/status"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent hover:underline"
            >
              Abrir JSON
              <ExternalLink className="h-3 w-3" />
            </Link>
          </div>

          <div className="flex items-start justify-between gap-4 rounded-3xl border border-border-default bg-primary p-5">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-text-primary">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-text-primary">
                  Precisa reportar uma instabilidade?
                </p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Fale diretamente com nossa equipe pelo canal de suporte.
                </p>
              </div>
            </div>
            <Link
              href={ROUTES.contato}
              className="shrink-0 text-xs font-medium text-accent hover:underline"
            >
              Contato →
            </Link>
          </div>
        </div>
      </div>
    </MarketingShell>
  );
}
