"use client";

import { useCallback, useEffect, useState } from "react";
import { Archive, GitCompare, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import type { SnapshotDiffResult } from "@/lib/discord/permissions";

interface SnapshotListItem {
  id: string;
  label: string;
  trigger_type: "manual" | "pre_change" | "restore_backup";
  summary: { roleCount?: number; channelCount?: number };
  created_at: string;
}

export function DiscordSnapshotsTab({
  communityId,
  onRestored,
}: {
  communityId: string;
  onRestored: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [snapshots, setSnapshots] = useState<SnapshotListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [diffModal, setDiffModal] = useState<{
    title: string;
    diff: SnapshotDiffResult;
    compatibleChanges?: string[];
    skippedItems?: string[];
    dangerousWarnings?: string[];
    snapshotId?: string;
  } | null>(null);

  const loadSnapshots = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(
        `/api/communities/${communityId}/permissions/snapshots`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const data = (await res.json()) as { snapshots?: SnapshotListItem[] };
      setSnapshots(data.snapshots ?? []);
    } finally {
      setLoading(false);
    }
  }, [communityId]);

  useEffect(() => {
    void loadSnapshots();
  }, [loadSnapshots]);

  async function handleCreateManual() {
    try {
      setBusy(true);
      const res = await fetch(
        `/api/communities/${communityId}/permissions/snapshots`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "create" }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao criar backup.");
      toast({ type: "success", title: "Snapshot criado com sucesso" });
      await loadSnapshots();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha no backup",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCompareWithLive(snap: SnapshotListItem) {
    try {
      setBusy(true);
      const res = await fetch(
        `/api/communities/${communityId}/permissions/snapshots`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "compare", snapshotId: snap.id }),
        }
      );
      const data = (await res.json()) as {
        diff?: SnapshotDiffResult;
        error?: string;
      };
      if (!res.ok || !data.diff) {
        throw new Error(data.error || "Erro ao comparar snapshot.");
      }
      setDiffModal({
        title: `Diferenças · ${snap.label} vs Estado Atual`,
        diff: data.diff,
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao comparar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateRestore(snap: SnapshotListItem) {
    try {
      setBusy(true);
      const res = await fetch(
        `/api/communities/${communityId}/permissions/snapshots/${snap.id}/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ simulate: true }),
        }
      );
      const data = (await res.json()) as {
        diff?: SnapshotDiffResult;
        compatibleChanges?: string[];
        skippedItems?: string[];
        dangerousWarnings?: string[];
        error?: string;
      };
      if (!res.ok || !data.diff) {
        throw new Error(data.error || "Erro ao simular restauração.");
      }
      setDiffModal({
        title: `Simulação de Restauração · ${snap.label}`,
        diff: data.diff,
        compatibleChanges: data.compatibleChanges,
        skippedItems: data.skippedItems,
        dangerousWarnings: data.dangerousWarnings,
        snapshotId: snap.id,
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Falha na simulação",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleExecuteRestore(snapshotId: string, queueApproval = false) {
    try {
      setBusy(true);
      const res = await fetch(
        `/api/communities/${communityId}/permissions/snapshots/${snapshotId}/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ simulate: false, queueApproval }),
        }
      );
      const data = (await res.json()) as {
        queuedForApproval?: boolean;
        message?: string;
        appliedCount?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro na restauração.");

      if (data.queuedForApproval) {
        toast({
          type: "info",
          title: "Restauração enviada para Aprovações",
          description: data.message,
        });
      } else {
        toast({
          type: "success",
          title: "Restauração aplicada",
          description: `${data.appliedCount ?? 0} item(ns) restaurado(s) com backup automático prévio.`,
        });
      }

      setDiffModal(null);
      await loadSnapshots();
      await onRestored();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro na restauração",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-secondary">
          Snapshots salvam cargos, hierarquia, permissões, canais, categorias e sobrescritas.
        </p>
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          leftIcon={<Archive className="h-3.5 w-3.5" />}
          onClick={() => void handleCreateManual()}
        >
          Criar backup manual
        </Button>
      </div>

      <Card padding="none" className="overflow-hidden">
        {loading ? (
          <div className="p-6 text-center text-xs text-text-secondary">
            Carregando backups...
          </div>
        ) : snapshots.length === 0 ? (
          <div className="p-6 text-center text-xs text-text-secondary">
            Nenhum snapshot criado ainda. Clique em &quot;Criar backup manual&quot; ou faça qualquer ajuste para gerar um backup automático.
          </div>
        ) : (
          <div className="divide-y divide-border-default">
            {snapshots.map((snap) => (
              <div
                key={snap.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-text-primary">
                      {snap.label}
                    </span>
                    <Badge variant="neutral">
                      {snap.trigger_type === "manual"
                        ? "Manual"
                        : snap.trigger_type === "restore_backup"
                          ? "Pré-restauração"
                          : "Pré-alteração"}
                    </Badge>
                  </div>
                  <p className="text-text-secondary">
                    {snap.summary?.roleCount ?? 0} cargos ·{" "}
                    {snap.summary?.channelCount ?? 0} canais/categorias ·{" "}
                    {new Date(snap.created_at).toLocaleString("pt-BR")}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    leftIcon={<GitCompare className="h-3.5 w-3.5" />}
                    onClick={() => void handleCompareWithLive(snap)}
                  >
                    Comparar
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    leftIcon={<Play className="h-3.5 w-3.5" />}
                    onClick={() => void handleSimulateRestore(snap)}
                  >
                    Simular restauração
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(diffModal)}
        onClose={() => setDiffModal(null)}
        title={diffModal?.title ?? "Diferenças"}
        size="lg"
        footer={
          diffModal?.snapshotId ? (
            <>
              <Button variant="secondary" onClick={() => setDiffModal(null)}>
                Fechar
              </Button>
              <Button
                variant="outline"
                loading={busy}
                onClick={() =>
                  void handleExecuteRestore(diffModal.snapshotId!, true)
                }
              >
                Enviar para Aprovações
              </Button>
              <Button
                variant="primary"
                loading={busy}
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={() =>
                  void handleExecuteRestore(diffModal.snapshotId!, false)
                }
              >
                Restaurar compatíveis
              </Button>
            </>
          ) : undefined
        }
      >
        {diffModal && (
          <div className="space-y-4 text-xs">
            {diffModal.compatibleChanges && (
              <div className="rounded-2xl border border-border-default bg-surface p-3.5 space-y-1">
                <p className="font-semibold text-text-primary">
                  Alterações compatíveis ({diffModal.compatibleChanges.length}):
                </p>
                {diffModal.compatibleChanges.length === 0 ? (
                  <p className="text-text-secondary">Nenhuma diferença compatível a aplicar.</p>
                ) : (
                  <ul className="list-disc pl-4 text-text-secondary">
                    {diffModal.compatibleChanges.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {diffModal.skippedItems && diffModal.skippedItems.length > 0 && (
              <div className="rounded-2xl border border-warning/30 bg-warning-soft p-3.5 space-y-1">
                <p className="font-semibold text-text-primary">
                  Itens não restauráveis automaticamente ({diffModal.skippedItems.length}):
                </p>
                <ul className="list-disc pl-4 text-text-secondary">
                  {diffModal.skippedItems.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-2xl border border-border-default p-3.5 space-y-1">
              <p className="font-semibold text-text-primary">Resumo técnico do diff</p>
              <p className="text-text-secondary">
                Cargos modificados: {diffModal.diff.modifiedRoles.length} · Canais modificados: {diffModal.diff.modifiedChannels.length}
              </p>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
