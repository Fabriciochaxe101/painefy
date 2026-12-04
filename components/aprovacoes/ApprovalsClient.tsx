"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  CheckCheck,
  ExternalLink,
  History,
  ShieldAlert,
  X,
} from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";

interface PendingActionRow {
  id: string;
  tool_name: string;
  params: Record<string, unknown>;
  summary: string;
  status: "pending" | "approved" | "rejected";
  created_at: string;
  decided_at: string | null;
  api_keys: { name: string; prefix: string } | null;
}

interface AuditLogRow {
  id: string;
  tool_name: string;
  status: "success" | "pending_approval" | "error";
  result_summary: string;
  created_at: string;
  api_keys: { name: string; prefix: string } | null;
}

const TOOL_LABELS: Record<string, string> = {
  send_message: "Enviar mensagem",
  mute_member: "Silenciar membro",
  ban_member: "Banir membro",
  delete_message: "Apagar mensagem",
  apply_blueprint: "Montar servidor (Blueprint)",
  activate_flow: "Ativar fluxo de conversa",
};

export function ApprovalsClient() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [actions, setActions] = useState<PendingActionRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkConfirmTeam, setBulkConfirmTeam] = useState(false);
  const [bulkConfirmDestructive, setBulkConfirmDestructive] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [confirmFlags, setConfirmFlags] = useState<
    Record<string, { team: boolean; destructive: boolean }>
  >({});

  const loadData = useCallback(async (swr = false) => {
    const cacheKey = "approvals";
    if (swr) {
      const hit = readPanelCache<{
        actions?: PendingActionRow[];
        auditLogs?: AuditLogRow[];
      }>(cacheKey, 15_000);
      if (hit) {
        setActions(hit.data.actions ?? []);
        setAuditLogs(hit.data.auditLogs ?? []);
        setLoading(false);
        if (hit.isFresh) return;
      }
    }
    try {
      const res = await fetch("/api/approvals", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao carregar fila.");
      setActions(data.actions ?? []);
      setAuditLogs(data.auditLogs ?? []);
      writePanelCache(cacheKey, data);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao carregar aprovações",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData(true);
  }, [loadData]);

  const filtered = useMemo(() => {
    if (filter === "all") return actions;
    return actions.filter((a) => a.status === "pending");
  }, [actions, filter]);

  async function decide(id: string, decision: "approve" | "reject") {
    const flags = confirmFlags[id] ?? { team: false, destructive: false };
    setDecidingId(id);
    try {
      const res = await fetch(`/api/approvals/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          confirmTeamRoles: flags.team,
          confirmDestructive: flags.destructive,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao processar decisão.");
      toast({
        type: "success",
        title:
          decision === "approve"
            ? "Ação aprovada e executada!"
            : "Ação rejeitada.",
      });
      await loadData();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao decidir ação",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDecidingId(null);
    }
  }

  const pendingActions = useMemo(
    () => actions.filter((a) => a.status === "pending"),
    [actions]
  );

  const bulkSummaryByTool = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of pendingActions) {
      counts.set(a.tool_name, (counts.get(a.tool_name) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([tool, count]) => ({
      tool,
      label: TOOL_LABELS[tool] ?? tool,
      count,
    }));
  }, [pendingActions]);

  const bulkNeedsTeamConfirm = useMemo(
    () =>
      pendingActions.some(
        (a) =>
          a.tool_name === "apply_blueprint" &&
          Boolean(a.params?.requires_team_confirmation)
      ),
    [pendingActions]
  );

  const bulkNeedsDestructiveConfirm = useMemo(
    () =>
      pendingActions.some(
        (a) =>
          a.tool_name === "apply_blueprint" &&
          Boolean(a.params?.requires_destructive_confirmation)
      ),
    [pendingActions]
  );

  async function handleBulkApproveAll() {
    if (pendingActions.length === 0) return;

    const total = pendingActions.length;
    setBulkProgress({ done: 0, total });
    let successCount = 0;
    let failCount = 0;
    let firstError: string | null = null;

    // Executa em ordem cronológica (mais antiga -> mais recente) para preservar sequência das ações
    const ordered = pendingActions.slice().reverse();

    for (let i = 0; i < ordered.length; i++) {
      const item = ordered[i];
      const existingFlags = confirmFlags[item.id] ?? {
        team: false,
        destructive: false,
      };
      try {
        const res = await fetch(`/api/approvals/${item.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            decision: "approve",
            confirmTeamRoles: existingFlags.team || bulkConfirmTeam,
            confirmDestructive:
              existingFlags.destructive || bulkConfirmDestructive,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || "Falha ao aprovar ação.");
        }
        successCount += 1;
      } catch (err) {
        failCount += 1;
        if (!firstError) {
          firstError =
            err instanceof Error ? err.message : "Erro ao aprovar item.";
        }
      } finally {
        setBulkProgress({ done: i + 1, total });
      }
    }

    setBulkProgress(null);
    setBulkModalOpen(false);
    setBulkConfirmTeam(false);
    setBulkConfirmDestructive(false);
    await loadData();

    if (failCount === 0) {
      toast({
        type: "success",
        title: `${successCount} ${successCount === 1 ? "ação aprovada e executada" : "ações aprovadas e executadas"}!`,
      });
    } else {
      toast({
        type: successCount > 0 ? "info" : "error",
        title: `${successCount} aprovada(s), ${failCount} falhou(aram)`,
        description: firstError ?? undefined,
      });
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-72 rounded-2xl" />
        <Skeleton className="h-56 rounded-3xl" />
      </div>
    );
  }

  const pendingCount = actions.filter((a) => a.status === "pending").length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="heading-page text-text-primary">Aprovações</h1>
          <p className="mt-1 text-base text-text-secondary">
            Confirme ações sensíveis solicitadas por agentes MCP ou sinalizadas pelo filtro de IA antes da execução.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {pendingCount > 1 && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<CheckCheck className="h-4 w-4" />}
              disabled={Boolean(bulkProgress) || Boolean(decidingId)}
              onClick={() => {
                setBulkConfirmTeam(false);
                setBulkConfirmDestructive(false);
                setBulkModalOpen(true);
              }}
            >
              Aprovar todas ({pendingCount})
            </Button>
          )}

          <div className="inline-flex rounded-full border border-border-default bg-surface p-1">
            <button
              type="button"
              onClick={() => setFilter("pending")}
              className={`rounded-full px-4 py-1.5 text-xs font-medium transition cursor-pointer ${
                filter === "pending"
                  ? "bg-accent text-text-on-dark"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Pendentes ({pendingCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`rounded-full px-4 py-1.5 text-xs font-medium transition cursor-pointer ${
                filter === "all"
                  ? "bg-accent text-text-on-dark"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Histórico ({actions.length})
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldAlert className="h-6 w-6" />}
          title="Nenhuma ação pendente"
          description="Quando um agente MCP (Claude Desktop, Cursor) solicitar banimento, exclusão de mensagem ou envio sem chave trusted, ela aparecerá aqui."
        />
      ) : (
        <div className="grid gap-3">
          {filtered.map((item) => (
            <Card key={item.id} className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-medium text-text-primary">
                      {TOOL_LABELS[item.tool_name] ?? item.tool_name}
                    </span>
                    <Badge
                      variant={
                        item.status === "pending"
                          ? "warning"
                          : item.status === "approved"
                            ? "success"
                            : "error"
                      }
                    >
                      {item.status === "pending"
                        ? "Aguardando aprovação"
                        : item.status === "approved"
                          ? "Aprovada"
                          : "Rejeitada"}
                    </Badge>
                    {item.api_keys ? (
                      <Badge variant="primary">
                        MCP: {item.api_keys.name}
                      </Badge>
                    ) : (
                      <Badge>IA Moderadora</Badge>
                    )}
                  </div>
                  <p className="text-sm text-text-primary">{item.summary}</p>
                  <p className="text-xs text-text-secondary">
                    Solicitado em{" "}
                    {new Date(item.created_at).toLocaleString("pt-BR")}
                  </p>
                </div>

                {item.status === "pending" && (
                  <div className="flex flex-wrap items-center gap-2">
                    {item.tool_name === "apply_blueprint" &&
                      typeof item.params?.blueprint_id === "string" && (
                        <Link
                          href={`${ROUTES.servidor}?blueprint=${item.params.blueprint_id}`}
                        >
                          <Button
                            size="sm"
                            variant="outline"
                            rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
                          >
                            Ver árvore
                          </Button>
                        </Link>
                      )}
                    {item.tool_name === "activate_flow" &&
                      typeof item.params?.flow_id === "string" && (
                        <Link href={ROUTES.fluxos}>
                          <Button
                            size="sm"
                            variant="outline"
                            rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
                          >
                            Revisar fluxo
                          </Button>
                        </Link>
                      )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={decidingId === item.id}
                      leftIcon={<X className="h-4 w-4 text-error" />}
                      onClick={() => void decide(item.id, "reject")}
                    >
                      Rejeitar
                    </Button>
                    <Button
                      size="sm"
                      loading={decidingId === item.id}
                      disabled={
                        item.tool_name === "apply_blueprint" &&
                        ((Boolean(item.params?.requires_team_confirmation) &&
                          !confirmFlags[item.id]?.team) ||
                          (Boolean(item.params?.requires_destructive_confirmation) &&
                            !confirmFlags[item.id]?.destructive))
                      }
                      leftIcon={<Check className="h-4 w-4" />}
                      onClick={() => void decide(item.id, "approve")}
                    >
                      Aprovar e executar
                    </Button>
                  </div>
                )}
              </div>

              {item.status === "pending" &&
                item.tool_name === "apply_blueprint" &&
                (Boolean(item.params?.requires_team_confirmation) ||
                  Boolean(item.params?.requires_destructive_confirmation)) && (
                  <div className="space-y-2 rounded-2xl border border-warning/30 bg-warning-soft/50 p-3 text-xs text-text-primary">
                    {Boolean(item.params?.requires_team_confirmation) && (
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={Boolean(confirmFlags[item.id]?.team)}
                          onChange={(e) =>
                            setConfirmFlags((prev) => ({
                              ...prev,
                              [item.id]: {
                                team: e.target.checked,
                                destructive: Boolean(prev[item.id]?.destructive),
                              },
                            }))
                          }
                          className="h-4 w-4 accent-accent"
                        />
                        Confirmo a criação/configuração de cargos ou canais de equipe (moderação/equipe privada).
                      </label>
                    )}
                    {Boolean(item.params?.requires_destructive_confirmation) && (
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={Boolean(confirmFlags[item.id]?.destructive)}
                          onChange={(e) =>
                            setConfirmFlags((prev) => ({
                              ...prev,
                              [item.id]: {
                                team: Boolean(prev[item.id]?.team),
                                destructive: e.target.checked,
                              },
                            }))
                          }
                          className="h-4 w-4 accent-accent"
                        />
                        Confirmo que este plano contém ações destrutivas (exclusão/renomeação).
                      </label>
                    )}
                  </div>
                )}

              <details className="rounded-2xl border border-border-default bg-surface px-4 py-2.5 text-xs">
                <summary className="cursor-pointer font-medium text-text-secondary">
                  Ver parâmetros técnicos (JSON)
                </summary>
                <pre className="mt-2 overflow-x-auto text-[11px] text-text-primary">
                  {JSON.stringify(item.params, null, 2)}
                </pre>
              </details>
            </Card>
          ))}
        </div>
      )}

      {auditLogs.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-text-secondary" />
            <h2 className="text-sm font-medium text-text-secondary">
              Log de auditoria MCP recente
            </h2>
          </div>
          <Card padding="none" className="divide-y divide-border-default">
            {auditLogs.slice(0, 15).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
              >
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      log.status === "success"
                        ? "success"
                        : log.status === "pending_approval"
                          ? "warning"
                          : "error"
                    }
                  >
                    {log.tool_name}
                  </Badge>
                  <span className="text-text-secondary">
                    {log.result_summary || log.status}
                  </span>
                </div>
                <span className="text-text-secondary">
                  {new Date(log.created_at).toLocaleString("pt-BR")}
                </span>
              </div>
            ))}
          </Card>
        </section>
      )}

      <Modal
        open={bulkModalOpen}
        onClose={() => {
          if (!bulkProgress) setBulkModalOpen(false);
        }}
        title={`Aprovar e executar todas (${pendingCount})?`}
        description="Leia o aviso antes de confirmar a execução em lote."
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={Boolean(bulkProgress)}
              onClick={() => setBulkModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={Boolean(bulkProgress)}
              disabled={
                (bulkNeedsTeamConfirm && !bulkConfirmTeam) ||
                (bulkNeedsDestructiveConfirm && !bulkConfirmDestructive)
              }
              leftIcon={<CheckCheck className="h-4 w-4" />}
              onClick={() => void handleBulkApproveAll()}
            >
              {bulkProgress
                ? `Executando ${bulkProgress.done} de ${bulkProgress.total}...`
                : `Confirmar e executar ${pendingCount} ações`}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-2xl border border-warning/40 bg-warning-soft p-3.5 text-xs text-text-primary">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <div className="space-y-1">
              <p className="font-semibold">
                Aviso: esta ação será aplicada imediatamente no Discord / Telegram
              </p>
              <p className="text-text-secondary">
                Todas as <strong>{pendingCount}</strong> ações pendentes serão aprovadas e enviadas para execução na ordem em que foram solicitadas. Ações como <strong>apagar mensagens</strong>, <strong>banir membros</strong> ou <strong>enviar mensagens</strong> não podem ser desfeitas depois de executadas.
              </p>
            </div>
          </div>

          <div className="space-y-2 rounded-2xl border border-border-default bg-surface p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
              Resumo do que será executado agora
            </p>
            <div className="flex flex-wrap gap-2">
              {bulkSummaryByTool.map((entry) => (
                <Badge key={entry.tool} variant="neutral">
                  {entry.label}: {entry.count}
                </Badge>
              ))}
            </div>
          </div>

          {(bulkNeedsTeamConfirm || bulkNeedsDestructiveConfirm) && (
            <div className="space-y-2 rounded-2xl border border-error/30 bg-error-soft/60 p-3 text-xs text-text-primary">
              {bulkNeedsTeamConfirm && (
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkConfirmTeam}
                    onChange={(e) => setBulkConfirmTeam(e.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                  Confirmo a criação/configuração de cargos ou canais de equipe incluídos na fila.
                </label>
              )}
              {bulkNeedsDestructiveConfirm && (
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkConfirmDestructive}
                    onChange={(e) => setBulkConfirmDestructive(e.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                  Confirmo que há plano(s) com ações destrutivas (exclusão/renomeação) nesta fila.
                </label>
              )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
