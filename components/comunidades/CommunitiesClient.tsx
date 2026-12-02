"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Activity, AlertTriangle, Plus, Radio, RefreshCw, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import type { Community, HealthIssue } from "@/lib/types/database";
import { DEFAULT_WORKSPACE_PLAN, PLAN_LIMITS } from "@/lib/config";
import { ROUTES } from "@/lib/routes";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge, DiscordIcon, PlatformBadge, TelegramIcon } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { EmptyState } from "@/components/ui/EmptyState";
import { ConnectDiscordCard } from "@/components/comunidades/ConnectDiscordCard";
import { ConnectTelegramCard } from "@/components/comunidades/ConnectTelegramCard";
import { HelpButton } from "@/components/help/HelpButton";
import { matchContextualErrorHelp } from "@/lib/tutorials/error-map";
import { useHelp } from "@/components/help/HelpContext";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";

export interface CommunityWithCount extends Community {
  channelCount: number;
}

interface CommunitiesClientProps {
  workspaceId: string;
  initialCommunities: CommunityWithCount[];
  urlFeedback?: { type: "success" | "error"; message: string } | null;
}

const STATUS_MAP = {
  online: { label: "Online", variant: "success" as const },
  connecting: { label: "Conectando", variant: "warning" as const },
  offline: { label: "Offline", variant: "neutral" as const },
  error: { label: "Erro", variant: "error" as const },
  removed: { label: "Removido", variant: "error" as const },
};

export function CommunitiesClient({
  workspaceId,
  initialCommunities,
  urlFeedback,
}: CommunitiesClientProps) {
  const { toast } = useToast();
  const { openTutorial } = useHelp();
  const supabase = useMemo(() => createClient(), []);

  const [communities, setCommunities] =
    useState<CommunityWithCount[]>(initialCommunities);
  const [reconnectingId, setReconnectingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CommunityWithCount | null>(
    null
  );
  const [leaveDiscordGuild, setLeaveDiscordGuild] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [addTab, setAddTab] = useState<"discord" | "telegram">("discord");
  const [limitModalOpen, setLimitModalOpen] = useState(false);

  const plan = PLAN_LIMITS[DEFAULT_WORKSPACE_PLAN];
  const reachedLimit = communities.length >= plan.maxCommunities;

  useEffect(() => {
    setCommunities(initialCommunities);
  }, [initialCommunities]);

  useEffect(() => {
    if (urlFeedback) {
      toast({
        type: urlFeedback.type,
        title: urlFeedback.message,
      });
    }
  }, [urlFeedback, toast]);

  useEffect(() => {
    const channel = supabase
      .channel(`communities-ws-${workspaceId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "communities",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        (payload) => {
          const updated = payload.new as Community;
          setCommunities((prev) =>
            prev.map((c) =>
              c.id === updated.id ? { ...c, ...updated } : c
            )
          );
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, workspaceId]);

  function handleOpenAdd() {
    if (reachedLimit) {
      setLimitModalOpen(true);
      return;
    }
    setAddOpen(true);
  }

  function handleConnectedInModal(newComm: Community) {
    setCommunities((prev) => {
      const exists = prev.find((c) => c.id === newComm.id);
      if (exists) {
        return prev.map((c) => (c.id === newComm.id ? { ...c, ...newComm } : c));
      }
      return [...prev, { ...newComm, channelCount: 0 }];
    });
    setAddOpen(false);
  }

  async function handleReconnect(comm: CommunityWithCount) {
    try {
      setReconnectingId(comm.id);
      const res = await fetch(`/api/communities/${comm.id}/reconnect`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        bot_status?: Community["bot_status"];
        channelCount?: number;
        health_issues?: HealthIssue[];
        diagnosticMessage?: string;
        warning?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro ao sincronizar.");

      setCommunities((prev) =>
        prev.map((c) =>
          c.id === comm.id
            ? {
                ...c,
                bot_status: data.bot_status ?? c.bot_status,
                health_issues: data.health_issues ?? c.health_issues,
                channelCount:
                  typeof data.channelCount === "number"
                    ? data.channelCount
                    : c.channelCount,
              }
            : c
        )
      );

      toast({
        type: data.warning ? "info" : "success",
        title: data.warning ? "Atenção na sincronização" : "Comunidade sincronizada",
        description:
          data.warning ??
          data.diagnosticMessage ??
          `${comm.name} atualizada com sucesso.`,
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao sincronizar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setReconnectingId(null);
    }
  }

  async function handleDisconnect() {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      const res = await fetch(`/api/communities/${deleteTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaveDiscordGuild }),
      });
      if (!res.ok) throw new Error("Não foi possível remover.");

      setCommunities((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      toast({ type: "success", title: "Comunidade removida" });
      setDeleteTarget(null);
      setLeaveDiscordGuild(false);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao remover",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="heading-page text-text-primary">
            Comunidades conectadas
          </h1>
          <p className="mt-2 text-base text-text-secondary">
            Gerencie servidores Discord e grupos Telegram deste workspace (
            {communities.length}/{plan.maxCommunities} no plano {plan.label}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <HelpButton tutorialId="discord-connect-custom-bot" label="Como configurar?" />
          <HelpButton tutorialId="discord-connect-custom-bot" mode="guided" />
          <Link href={ROUTES.comunidadesMonitoramento}>
            <Button
              variant="secondary"
              leftIcon={<Activity className="h-4 w-4" />}
            >
              Monitoramento
            </Button>
          </Link>
          <Button
            data-tour="communities-add-btn"
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={handleOpenAdd}
          >
            {reachedLimit ? "Limite do plano atingido" : "Adicionar comunidade"}
          </Button>
        </div>
      </div>

      {communities.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<Radio className="h-7 w-7" />}
            title="Nenhuma comunidade conectada"
            description="Conecte seu servidor do Discord ou bot do Telegram sem sair do painel."
            action={
              <Button
                variant="primary"
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={handleOpenAdd}
              >
                Adicionar comunidade
              </Button>
            }
          />
        </Card>
      ) : (
        <div data-tour="communities-list" className="grid gap-4 md:grid-cols-2">
          {communities.map((comm) => {
            const st = STATUS_MAP[comm.bot_status] ?? STATUS_MAP.offline;
            const issues = comm.health_issues ?? [];
            const hasCritical =
              comm.bot_status === "offline" ||
              comm.bot_status === "error" ||
              comm.bot_status === "removed" ||
              issues.some((i) => i.severity === "critical");
            const healthLabel = hasCritical
              ? "Fora do ar"
              : issues.length > 0
                ? "Atenção"
                : "Saudável";
            const healthVariant = hasCritical
              ? ("error" as const)
              : issues.length > 0
                ? ("warning" as const)
                : ("success" as const);

            return (
              <Card key={comm.id} padding="md">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border-default bg-surface text-sm font-bold text-text-primary">
                      {comm.icon_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={comm.icon_url}
                          alt={comm.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        comm.name.slice(0, 2).toUpperCase()
                      )}
                    </div>
                    <div>
                      <h2 className="text-base font-semibold text-text-primary">
                        {comm.name}
                      </h2>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <PlatformBadge platform={comm.platform} />
                        {comm.platform === "discord" &&
                          comm.discord_bot_mode === "custom" && (
                            <Badge variant="neutral">Bot próprio</Badge>
                          )}
                        <Badge variant={st.variant}>{st.label}</Badge>
                        <Badge variant={healthVariant}>{healthLabel}</Badge>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-default pt-4">
                  <div className="flex flex-col text-xs text-text-secondary">
                    <span>
                      {comm.channelCount}{" "}
                      {comm.channelCount === 1
                        ? "canal sincronizado"
                        : "canais sincronizados"}
                    </span>
                    {comm.last_event_at ? (
                      <span className="mt-0.5 text-[11px] opacity-80">
                        Último evento:{" "}
                        {new Date(comm.last_event_at).toLocaleString("pt-BR")}
                      </span>
                    ) : (
                      comm.platform === "telegram" &&
                      comm.channelCount === 0 &&
                      comm.bot_status === "online" && (
                        <span className="mt-0.5 text-[11px] opacity-80">
                          Webhook ativo · aguardando 1ª mensagem (Telegram não
                          importa histórico antigo)
                        </span>
                      )
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {comm.platform === "discord" && (
                      <Link href={ROUTES.comunidadePermissoes(comm.id)}>
                        <Button
                          data-tour="permissions-diagnose-btn"
                          variant="secondary"
                          size="sm"
                          leftIcon={<ShieldCheck className="h-3.5 w-3.5" />}
                        >
                          Permissões &amp; Segurança
                        </Button>
                      </Link>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={reconnectingId === comm.id}
                      leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                      onClick={() => handleReconnect(comm)}
                    >
                      {comm.platform === "telegram"
                        ? "Atualizar webhook"
                        : "Verificar de novo"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDeleteTarget(comm)}
                      aria-label="Remover comunidade"
                      className="text-error hover:bg-error-soft"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {comm.health_issues && comm.health_issues.length > 0 && (
                  <div className="mt-4 space-y-2 border-t border-border-default pt-4">
                    {comm.health_issues.map((issue, idx) => (
                      <div
                        key={`${issue.code}-${idx}`}
                        className={cn(
                          "flex items-start gap-2.5 rounded-2xl border p-3 text-xs",
                          issue.severity === "critical"
                            ? "border-error/30 bg-error-soft text-text-primary"
                            : "border-warning/30 bg-warning-soft text-text-primary"
                        )}
                      >
                        <AlertTriangle
                          className={cn(
                            "mt-0.5 h-4 w-4 shrink-0",
                            issue.severity === "critical"
                              ? "text-error"
                              : "text-warning"
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{issue.message}</p>
                          {issue.fixHint && (
                            <p className="mt-0.5 text-text-secondary">
                              {issue.fixHint}
                            </p>
                          )}
                          {(() => {
                            const help = matchContextualErrorHelp(
                              `${issue.code} ${issue.message}`
                            );
                            if (!help) return null;
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  openTutorial(help.tutorialId, {
                                    stepIndex: help.stepIndex,
                                    mode: "demo",
                                  })
                                }
                                className="mt-1.5 inline-flex items-center gap-1 font-medium text-accent hover:underline cursor-pointer"
                              >
                                {help.actionLabel} →
                              </button>
                            );
                          })()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Modal / Drawer mobile Adicionar comunidade */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Adicionar comunidade"
        description="Conecte outro servidor do Discord ou grupo do Telegram a este workspace."
        size="lg"
      >
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-2 rounded-full border border-border-default bg-surface p-1.5">
            <button
              type="button"
              onClick={() => setAddTab("discord")}
              className={cn(
                "inline-flex h-10 items-center justify-center gap-2 rounded-full text-sm font-medium transition-colors cursor-pointer",
                addTab === "discord"
                  ? "bg-primary text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary"
              )}
            >
              <DiscordIcon className="h-4 w-4 text-discord" />
              Discord
            </button>
            <button
              type="button"
              onClick={() => setAddTab("telegram")}
              className={cn(
                "inline-flex h-10 items-center justify-center gap-2 rounded-full text-sm font-medium transition-colors cursor-pointer",
                addTab === "telegram"
                  ? "bg-primary text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary"
              )}
            >
              <TelegramIcon className="h-4 w-4 text-telegram" />
              Telegram
            </button>
          </div>

          {addTab === "discord" ? (
            <ConnectDiscordCard
              workspaceId={workspaceId}
              returnTo={ROUTES.comunidades}
              compactHeader
              onConnected={handleConnectedInModal}
            />
          ) : (
            <ConnectTelegramCard
              workspaceId={workspaceId}
              compactHeader
              onConnected={handleConnectedInModal}
            />
          )}
        </div>
      </Modal>

      {/* Modal Limite do plano */}
      <Modal
        open={limitModalOpen}
        onClose={() => setLimitModalOpen(false)}
        title="Limite do plano atingido"
        description={`O plano ${plan.label} permite até ${plan.maxCommunities} comunidades por workspace.`}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setLimitModalOpen(false)}
            >
              Fechar
            </Button>
            <Button
              variant="primary"
              leftIcon={<Sparkles className="h-4 w-4" />}
              onClick={() => {
                setLimitModalOpen(false);
                window.location.href = ROUTES.configuracoesPlano;
              }}
            >
              Fazer upgrade (Pro)
            </Button>
          </>
        }
      >
        <p className="text-sm text-text-secondary">
          Para conectar mais servidores ou grupos neste workspace, faça upgrade
          para o plano <strong>Pro</strong> (até {PLAN_LIMITS.pro.maxCommunities}{" "}
          comunidades) ou remova uma conexão inativa.
        </p>
      </Modal>

      {/* Modal confirmar remoção */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Remover comunidade"
        description={`Remover "${deleteTarget?.name}" deste workspace?`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={handleDisconnect}
            >
              Remover
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-text-secondary">
            Canais, comandos, mídias e histórico vinculados a esta conexão
            serão removidos do painel.
          </p>
          {deleteTarget?.platform === "discord" && (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-border-default bg-surface p-3 text-xs text-text-primary">
              <input
                type="checkbox"
                checked={leaveDiscordGuild}
                onChange={(e) => setLeaveDiscordGuild(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              <span>Também remover o bot do servidor no Discord</span>
            </label>
          )}
        </div>
      </Modal>
    </div>
  );
}
