"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Eye, RefreshCw, Server } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";

interface AdminWorkspaceItem {
  id: string;
  name: string;
  created_at: string;
  subscription: { plan: string; status: string };
  communities: Array<{
    id: string;
    name: string;
    platform: string;
    bot_status: string;
  }>;
}

interface SystemErrorRow {
  id: string;
  source: string;
  level: string;
  message: string;
  created_at: string;
}

interface InspectionPayload {
  workspace: { id: string; name: string; created_at: string };
  subscription: { plan: string; status: string };
  communities: Array<{
    id: string;
    name: string;
    platform: string;
    bot_status: string;
    last_event_at: string | null;
  }>;
  peopleCount: number;
  auditEventsCount: number;
}

export function AdminDashboardClient() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [workspaces, setWorkspaces] = useState<AdminWorkspaceItem[]>([]);
  const [errors, setErrors] = useState<SystemErrorRow[]>([]);
  const [heartbeat, setHeartbeat] = useState<{
    status?: string;
    last_seen_at?: string;
  } | null>(null);
  const [inspection, setInspection] = useState<InspectionPayload | null>(null);
  const [refreshingTg, setRefreshingTg] = useState(false);

  async function handleBatchRefreshTelegram() {
    try {
      setRefreshingTg(true);
      const res = await fetch("/api/admin/telegram/refresh-webhooks", {
        method: "POST",
      });
      const data = (await res.json()) as {
        total?: number;
        updated?: number;
        failed?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro ao atualizar lote.");
      toast({
        type: data.failed ? "info" : "success",
        title: `Webhooks Telegram: ${data.updated}/${data.total} atualizados`,
        description: data.failed
          ? `${data.failed} comunidade(s) falharam. Veja os logs abaixo.`
          : "Todas as comunidades Telegram receberam o novo allowed_updates.",
      });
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

  useEffect(() => {
    fetch("/api/admin/workspaces")
      .then((r) => r.json())
      .then(
        (data: {
          workspaces?: AdminWorkspaceItem[];
          errors?: SystemErrorRow[];
          workerHeartbeat?: { status?: string; last_seen_at?: string } | null;
        }) => {
          setWorkspaces(data.workspaces ?? []);
          setErrors(data.errors ?? []);
          setHeartbeat(data.workerHeartbeat ?? null);
        }
      )
      .finally(() => setLoading(false));
  }, []);

  async function inspectWorkspace(id: string) {
    try {
      const res = await fetch(
        `/api/admin/workspaces?inspectWorkspaceId=${encodeURIComponent(id)}`
      );
      const data = (await res.json()) as {
        inspection?: InspectionPayload;
        error?: string;
      };
      if (!res.ok || !data.inspection) {
        throw new Error(data.error || "Erro ao abrir visualização.");
      }
      setInspection(data.inspection);
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao inspecionar",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <Card padding="lg" className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Server className="h-5 w-5 text-accent" />
          <div>
            <p className="text-sm font-semibold text-text-primary">
              Worker principal
            </p>
            <p className="text-xs text-text-secondary">
              Último heartbeat:{" "}
              {heartbeat?.last_seen_at
                ? new Date(heartbeat.last_seen_at).toLocaleString("pt-BR")
                : "Sem registro"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={heartbeat?.status === "online" ? "success" : "warning"}>
            {heartbeat?.status ?? "offline"}
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            loading={refreshingTg}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={handleBatchRefreshTelegram}
          >
            Atualizar webhooks Telegram (lote)
          </Button>
        </div>
      </Card>

      <Card padding="lg" className="space-y-4">
        <h2 className="text-lg font-semibold text-text-primary">
          Workspaces ({workspaces.length})
        </h2>

        {workspaces.length === 0 ? (
          <EmptyState
            title="Nenhum workspace encontrado"
            description="Quando novos workspaces forem criados, eles aparecerão aqui."
          />
        ) : (
          <div className="divide-y divide-border-default">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-xs first:pt-0 last:pb-0"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-text-primary">
                      {ws.name}
                    </span>
                    <Badge variant="neutral">{ws.subscription.plan}</Badge>
                    <Badge variant="success">{ws.subscription.status}</Badge>
                  </div>
                  <p className="text-text-secondary">
                    {ws.communities.length} comunidade(s):{" "}
                    {ws.communities
                      .map((c) => `${c.name} [${c.bot_status}]`)
                      .join(", ") || "nenhuma"}
                  </p>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Eye className="h-3.5 w-3.5" />}
                  onClick={() => inspectWorkspace(ws.id)}
                >
                  Ver como cliente (somente leitura)
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card padding="lg" className="space-y-4">
        <h2 className="text-lg font-semibold text-text-primary">
          Últimos erros registrados ({errors.length})
        </h2>

        {errors.length === 0 ? (
          <EmptyState
            title="Nenhum erro recente"
            description="Erros capturados pelo site ou worker aparecerão aqui."
          />
        ) : (
          <div className="divide-y divide-border-default">
            {errors.map((err) => (
              <div
                key={err.id}
                className="flex items-start justify-between gap-3 py-3 text-xs first:pt-0 last:pb-0"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" />
                  <div>
                    <p className="font-semibold text-text-primary">
                      [{err.source}] {err.message}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 text-text-secondary">
                  {new Date(err.created_at).toLocaleString("pt-BR")}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(inspection)}
        onClose={() => setInspection(null)}
        title={`Inspeção somente leitura: ${inspection?.workspace.name ?? ""}`}
        description="Acesso auditado automaticamente em audit_logs."
        size="md"
      >
        {inspection && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-border-default bg-surface p-4 text-xs">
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
                    {c.name} ({c.platform})
                  </span>
                  <Badge variant={c.bot_status === "online" ? "success" : "error"}>
                    {c.bot_status}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
