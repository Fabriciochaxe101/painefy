"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  GitCompare,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { ContextualErrorHelpBox } from "@/components/help/ContextualErrorHelpBox";
import {
  DISCORD_PERMISSION_CATALOG,
  compareTwoRoles,
  decodePermissionKeys,
  encodePermissionKeys,
  findDangerousPermissions,
  type DiscordRoleData,
} from "@/lib/discord/permissions";

export interface DiscordRolesTabProps {
  communityId: string;
  guildId: string;
  roles: DiscordRoleData[];
  botHighestPosition: number;
  botIsOwner: boolean;
  onRefresh: () => Promise<void>;
}

const GROUPS = ["Geral", "Texto", "Moderação", "Voz"] as const;

export function DiscordRolesTab({
  communityId,
  guildId,
  roles,
  botHighestPosition,
  botIsOwner,
  onRefresh,
}: DiscordRolesTabProps) {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [roleError, setRoleError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Editor modal (criar / editar)
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<DiscordRoleData | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleColorHex, setRoleColorHex] = useState("#0052ff");
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);

  // Comparador de 2 cargos
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareA, setCompareA] = useState(roles[0]?.id ?? "");
  const [compareB, setCompareB] = useState(roles[1]?.id ?? roles[0]?.id ?? "");

  const filteredRoles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...roles]
      .sort((a, b) => b.position - a.position)
      .filter((r) => !q || r.name.toLowerCase().includes(q));
  }, [roles, search]);

  function openCreate() {
    setEditingRole(null);
    setRoleName("");
    setRoleColorHex("#0052ff");
    setSelectedKeys(["VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY"]);
    setPreviewOpen(false);
    setEditorOpen(true);
  }

  function openEdit(role: DiscordRoleData) {
    setEditingRole(role);
    setRoleName(role.name);
    setRoleColorHex(
      role.color > 0
        ? `#${role.color.toString(16).padStart(6, "0")}`
        : "#5b616e"
    );
    setSelectedKeys(decodePermissionKeys(role.permissions));
    setPreviewOpen(false);
    setEditorOpen(true);
  }

  function togglePermKey(key: string) {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  const encodedPerms = useMemo(
    () => encodePermissionKeys(selectedKeys),
    [selectedKeys]
  );
  const dangerousSelected = useMemo(
    () => findDangerousPermissions(encodedPerms),
    [encodedPerms]
  );

  function canManageRole(role: DiscordRoleData) {
    if (role.managed) return false;
    if (role.id === guildId) return true;
    return botIsOwner || role.position < botHighestPosition;
  }

  async function applySave(queueApproval = false) {
    if (!roleName.trim()) return;
    setRoleError(null);
    const colorInt = Number.parseInt(roleColorHex.replace("#", ""), 16) || 0;

    try {
      setSaving(true);
      const isCreate = !editingRole;
      const res = await fetch(`/api/communities/${communityId}/permissions/roles`, {
        method: isCreate ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isCreate
            ? {
                name: roleName.trim(),
                color: colorInt,
                permissions: encodedPerms,
                queueApproval,
              }
            : {
                action: "update",
                roleId: editingRole.id,
                ...(editingRole.id !== guildId
                  ? { name: roleName.trim(), color: colorInt }
                  : {}),
                permissions: encodedPerms,
                queueApproval,
              }
        ),
      });

      const data = (await res.json()) as {
        queuedForApproval?: boolean;
        message?: string;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || "Falha ao salvar cargo.");
      }

      if (data.queuedForApproval) {
        toast({
          type: "info",
          title: "Enviado para Aprovações",
          description: data.message,
        });
      } else {
        toast({
          type: "success",
          title: editingRole ? "Cargo atualizado" : "Cargo criado",
          description: "Snapshot pré-alteração e auditoria registrados.",
        });
      }

      setEditorOpen(false);
      setPreviewOpen(false);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao salvar cargo.";
      setRoleError(msg);
      toast({ type: "error", title: "Erro ao salvar cargo", description: msg });
    } finally {
      setSaving(false);
    }
  }

  async function handleMoveRole(role: DiscordRoleData, direction: "up" | "down") {
    const sorted = [...roles].sort((a, b) => b.position - a.position);
    const idx = sorted.findIndex((r) => r.id === role.id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    const neighbor = sorted[swapIdx];
    if (!neighbor || neighbor.id === guildId) return;

    setRoleError(null);
    try {
      setSaving(true);
      const res = await fetch(`/api/communities/${communityId}/permissions/roles`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reorder",
          positions: [
            { id: role.id, position: neighbor.position },
            { id: neighbor.id, position: role.position },
          ],
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao reordenar cargo.");
      toast({ type: "success", title: "Hierarquia atualizada no Discord" });
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao mover cargo.";
      setRoleError(msg);
      toast({ type: "error", title: "Hierarquia bloqueada", description: msg });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteRole(role: DiscordRoleData) {
    if (!window.confirm(`Excluir o cargo "${role.name}" do servidor Discord?`)) {
      return;
    }
    setRoleError(null);
    try {
      setSaving(true);
      const res = await fetch(
        `/api/communities/${communityId}/permissions/roles?roleId=${encodeURIComponent(role.id)}`,
        { method: "DELETE" }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao excluir cargo.");
      toast({ type: "success", title: `Cargo "${role.name}" excluído` });
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao excluir cargo.";
      setRoleError(msg);
      toast({ type: "error", title: "Falha ao excluir", description: msg });
    } finally {
      setSaving(false);
    }
  }

  const comparison = useMemo(() => {
    const rA = roles.find((r) => r.id === compareA);
    const rB = roles.find((r) => r.id === compareB);
    if (!rA || !rB) return null;
    return { rA, rB, diff: compareTwoRoles(rA, rB) };
  }, [compareA, compareB, roles]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar cargos..."
            className="h-10 w-full rounded-full border border-border-default bg-primary pl-10 pr-4 text-sm text-text-primary placeholder:text-text-secondary focus:border-accent focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<GitCompare className="h-3.5 w-3.5" />}
            onClick={() => setCompareOpen(true)}
          >
            Comparar 2 cargos
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={openCreate}
          >
            Criar cargo
          </Button>
        </div>
      </div>

      {roleError && <ContextualErrorHelpBox error={roleError} severity="critical" />}

      <Card padding="none" className="overflow-hidden">
        <div className="divide-y divide-border-default">
          {filteredRoles.map((role) => {
            const manageable = canManageRole(role);
            const dangerous = findDangerousPermissions(role.permissions);
            const hex =
              role.color > 0
                ? `#${role.color.toString(16).padStart(6, "0")}`
                : "#9aa1ad";

            return (
              <div
                key={role.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: hex }}
                    />
                    <span className="font-medium text-text-primary">
                      {role.name}
                    </span>
                    <span className="text-[11px] text-text-secondary">
                      pos. {role.position}
                    </span>
                    {role.managed && <Badge variant="neutral">Integração/Bot</Badge>}
                    {!manageable && role.id !== guildId && !role.managed && (
                      <Badge variant="warning">Acima do bot</Badge>
                    )}
                    {manageable && role.id !== guildId && (
                      <Badge variant="success">Gerenciável</Badge>
                    )}
                  </div>

                  {dangerous.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-warning">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span>
                        Permissões sensíveis:{" "}
                        {dangerous.map((d) => d.label).join(", ")}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {manageable && role.id !== guildId && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={saving}
                        aria-label={`Subir ${role.name}`}
                        onClick={() => void handleMoveRole(role, "up")}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={saving}
                        aria-label={`Descer ${role.name}`}
                        onClick={() => void handleMoveRole(role, "down")}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!manageable}
                    leftIcon={<Pencil className="h-3.5 w-3.5" />}
                    onClick={() => openEdit(role)}
                  >
                    Editar
                  </Button>
                  {manageable && role.id !== guildId && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={saving}
                      aria-label={`Excluir ${role.name}`}
                      className="text-error hover:bg-error-soft"
                      onClick={() => void handleDeleteRole(role)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Modal Criar / Editar Cargo + Prévia */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingRole ? `Editar cargo · ${editingRole.name}` : "Criar novo cargo"}
        description="Alterações criam um snapshot automático antes de salvar no Discord."
        size="lg"
        footer={
          previewOpen ? (
            <>
              <Button variant="secondary" onClick={() => setPreviewOpen(false)}>
                Voltar à edição
              </Button>
              {dangerousSelected.length > 0 && (
                <Button
                  variant="outline"
                  loading={saving}
                  onClick={() => void applySave(true)}
                >
                  Enviar para Aprovações
                </Button>
              )}
              <Button
                variant="primary"
                loading={saving}
                onClick={() => void applySave(false)}
              >
                Confirmar e aplicar no Discord
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setEditorOpen(false)}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                disabled={!roleName.trim()}
                onClick={() => setPreviewOpen(true)}
              >
                Pré-visualizar alterações
              </Button>
            </>
          )
        }
      >
        {previewOpen ? (
          <div className="space-y-4 text-sm">
            <div className="rounded-2xl border border-border-default bg-surface p-4 space-y-2">
              <p className="font-semibold text-text-primary">
                Resumo da alteração
              </p>
              <p className="text-xs text-text-secondary">
                Cargo: <strong>{roleName}</strong> ·{" "}
                {selectedKeys.length} permissão(ões) selecionada(s)
              </p>
              {editingRole && (
                <p className="text-xs text-text-secondary">
                  Bitfield: {editingRole.permissions} → {encodedPerms}
                </p>
              )}
            </div>

            {dangerousSelected.length > 0 && (
              <div className="rounded-2xl border border-warning/40 bg-warning-soft p-4 space-y-1.5 text-xs">
                <p className="font-semibold text-text-primary">
                  Atenção: permissões de alto risco selecionadas
                </p>
                <ul className="list-disc pl-4 text-text-secondary">
                  {dangerousSelected.map((d) => (
                    <li key={d.key}>
                      <strong>{d.label}:</strong> {d.dangerReason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            {editingRole?.id !== guildId && (
              <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
                <Input
                  label="Nome do cargo"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="Ex.: VIP, Moderador..."
                />
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                    Cor
                  </label>
                  <input
                    type="color"
                    value={roleColorHex}
                    onChange={(e) => setRoleColorHex(e.target.value)}
                    className="h-11 w-full cursor-pointer rounded-2xl border border-border-default bg-surface p-1"
                  />
                </div>
              </div>
            )}

            <div className="space-y-4 max-h-[45dvh] overflow-y-auto pr-1">
              {GROUPS.map((grp) => (
                <div key={grp} className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                    {grp}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {DISCORD_PERMISSION_CATALOG.filter((p) => p.group === grp).map(
                      (perm) => {
                        const checked = selectedKeys.includes(perm.key);
                        return (
                          <label
                            key={perm.key}
                            className={cn(
                              "flex cursor-pointer items-start gap-2.5 rounded-2xl border p-3 text-xs transition-colors",
                              checked
                                ? "border-accent/40 bg-accent-soft/30"
                                : "border-border-default bg-surface hover:bg-secondary/50"
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePermKey(perm.key)}
                              className="mt-0.5 h-4 w-4 accent-accent"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-text-primary">
                                  {perm.label}
                                </span>
                                {perm.dangerous && (
                                  <Badge variant="warning">Sensível</Badge>
                                )}
                              </div>
                              <p className="mt-0.5 text-[11px] text-text-secondary">
                                {perm.description}
                              </p>
                            </div>
                          </label>
                        );
                      }
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Comparar 2 Cargos */}
      <Modal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="Comparar dois cargos"
        description="Veja diferenças de hierarquia e permissões entre dois cargos do servidor."
        size="lg"
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-text-secondary">
                Cargo A
              </label>
              <select
                value={compareA}
                onChange={(e) => setCompareA(e.target.value)}
                className="h-10 w-full rounded-2xl border border-border-default bg-surface px-3 text-sm"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} (pos. {r.position})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-text-secondary">
                Cargo B
              </label>
              <select
                value={compareB}
                onChange={(e) => setCompareB(e.target.value)}
                className="h-10 w-full rounded-2xl border border-border-default bg-surface px-3 text-sm"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} (pos. {r.position})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {comparison && (
            <div className="space-y-3 text-xs">
              <div className="rounded-2xl border border-border-default bg-surface p-3">
                <strong>Hierarquia:</strong>{" "}
                {comparison.diff.hierarchyRelation === "A_above_B"
                  ? `${comparison.rA.name} está acima de ${comparison.rB.name}.`
                  : comparison.diff.hierarchyRelation === "B_above_A"
                    ? `${comparison.rB.name} está acima de ${comparison.rA.name}.`
                    : "Mesma posição na hierarquia."}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-border-default p-3">
                  <p className="font-semibold text-text-primary">
                    Apenas em {comparison.rA.name} ({comparison.diff.onlyInA.length})
                  </p>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-text-secondary">
                    {comparison.diff.onlyInA.length === 0 ? (
                      <li>Nenhuma exclusiva</li>
                    ) : (
                      comparison.diff.onlyInA.map((p) => (
                        <li key={p.key}>{p.label}</li>
                      ))
                    )}
                  </ul>
                </div>

                <div className="rounded-2xl border border-border-default p-3">
                  <p className="font-semibold text-text-primary">
                    Apenas em {comparison.rB.name} ({comparison.diff.onlyInB.length})
                  </p>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-text-secondary">
                    {comparison.diff.onlyInB.length === 0 ? (
                      <li>Nenhuma exclusiva</li>
                    ) : (
                      comparison.diff.onlyInB.map((p) => (
                        <li key={p.key}>{p.label}</li>
                      ))
                    )}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
