"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowRightLeft,
  Copy,
  Shield,
  Trash2,
  UserPlus,
} from "lucide-react";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, hasPermission, normalizeRole, type CanonicalRole } from "@/lib/permissions";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";

interface MemberRow {
  workspace_id: string;
  user_id: string;
  email: string;
  role: string;
  created_at: string;
}

interface InviteRow {
  id: string;
  email: string;
  role: string;
  expires_at: string | null;
  created_at: string;
}

const INVITABLE_ROLES: Array<{ value: Exclude<CanonicalRole, "owner">; label: string }> = [
  { value: "admin", label: "Administrador" },
  { value: "moderator", label: "Moderador" },
  { value: "attendant", label: "Atendente" },
  { value: "viewer", label: "Leitor" },
];

export function TeamClient({ workspaceId }: { workspaceId: string }) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [currentRole, setCurrentRole] = useState<CanonicalRole>("viewer");
  const [currentUserId, setCurrentUserId] = useState<string>("");

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<CanonicalRole, "owner">>("moderator");
  const [inviting, setInviting] = useState(false);
  const [latestInvite, setLatestInvite] = useState<{
    email: string;
    url: string;
  } | null>(null);

  const [transferTarget, setTransferTarget] = useState<MemberRow | null>(null);
  const [transferring, setTransferring] = useState(false);

  const canManageTeam = hasPermission(currentRole, "team:manage");
  const canTransfer = hasPermission(currentRole, "workspace:transfer");

  const loadTeam = useCallback(async (swr = false) => {
    const cacheKey = `team:${workspaceId}`;
    try {
      if (swr) {
        const hit = readPanelCache<{
          members?: MemberRow[];
          invites?: InviteRow[];
          currentRole?: string;
          currentUserId?: string;
        }>(cacheKey, 60_000);
        if (hit) {
          setMembers(hit.data.members ?? []);
          setInvites(hit.data.invites ?? []);
          setCurrentRole(normalizeRole(hit.data.currentRole));
          setCurrentUserId(hit.data.currentUserId ?? "");
          setLoading(false);
          if (hit.isFresh) return;
        } else {
          setLoading(true);
        }
      } else {
        setLoading(true);
      }
      const res = await fetch("/api/workspaces/members", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        members?: MemberRow[];
        invites?: InviteRow[];
        currentRole?: string;
        currentUserId?: string;
      };
      setMembers(data.members ?? []);
      setInvites(data.invites ?? []);
      setCurrentRole(normalizeRole(data.currentRole));
      setCurrentUserId(data.currentUserId ?? "");
      writePanelCache(cacheKey, data);
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void loadTeam(true);
  }, [loadTeam]);

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!clean) return;
    try {
      setInviting(true);
      const res = await fetch("/api/workspaces/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, email: clean, role }),
      });
      const data = (await res.json()) as {
        invite?: InviteRow;
        inviteUrl?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro ao enviar convite.");

      setEmail("");
      if (data.inviteUrl) {
        const resolvedUrl = data.inviteUrl.startsWith("http")
          ? data.inviteUrl
          : `${window.location.origin}${data.inviteUrl}`;
        setLatestInvite({ email: clean, url: resolvedUrl });
      }
      toast({
        type: "success",
        title: "Convite criado",
        description: "E-mail enviado e link de convite gerado.",
      });
      await loadTeam();
    } catch (err) {
      toast({
        type: "error",
        title: "Não foi possível convidar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setInviting(false);
    }
  }

  async function handleRoleChange(userId: string, nextRole: string) {
    try {
      const res = await fetch("/api/workspaces/members", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "change_role",
          workspaceId,
          userId,
          role: nextRole,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao alterar papel.");

      toast({ type: "success", title: "Papel atualizado" });
      await loadTeam();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao alterar papel",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleRemove(opts: { userId?: string; inviteId?: string }) {
    try {
      const res = await fetch("/api/workspaces/members", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, ...opts }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao remover.");

      toast({
        type: "success",
        title: opts.inviteId ? "Convite revogado" : "Membro removido",
      });
      await loadTeam();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao remover",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleTransferOwnership() {
    if (!transferTarget) return;
    try {
      setTransferring(true);
      const res = await fetch("/api/workspaces/members", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "transfer_ownership",
          workspaceId,
          targetUserId: transferTarget.user_id,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro na transferência.");

      toast({
        type: "success",
        title: "Propriedade transferida",
        description: `${transferTarget.email} agora é o proprietário do workspace.`,
      });
      setTransferTarget(null);
      await loadTeam();
    } catch (err) {
      toast({
        type: "error",
        title: "Não foi possível transferir",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setTransferring(false);
    }
  }

  function copyInviteLink(urlOrPath: string) {
    void navigator.clipboard.writeText(urlOrPath);
    toast({ type: "success", title: "Link copiado" });
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Card padding="lg" className="space-y-3">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-12 w-full" />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {canManageTeam && (
        <Card padding="lg">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-text-primary">
                Convidar membro para a equipe
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                O convidado receberá um link seguro por e-mail válido por 7 dias.
              </p>
            </div>
            <HelpButton tutorialId="settings-security-team" label="Papéis e 2FA?" />
          </div>

          <form
            onSubmit={handleInvite}
            className="mt-4 grid gap-3 sm:grid-cols-[1fr_200px_auto]"
          >
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colega@empresa.com"
              required
            />
            <select
              value={role}
              onChange={(e) =>
                setRole(e.target.value as Exclude<CanonicalRole, "owner">)
              }
              className="h-11 rounded-full border border-border-default bg-primary px-4 text-sm text-text-primary focus:border-accent focus:outline-none"
            >
              {INVITABLE_ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <Button
              type="submit"
              variant="primary"
              loading={inviting}
              leftIcon={<UserPlus className="h-4 w-4" />}
            >
              Convidar
            </Button>
          </form>

          {latestInvite && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/30 bg-accent-soft/30 px-4 py-3 text-xs">
              <div className="min-w-0">
                <p className="font-semibold text-text-primary">
                  Link único para {latestInvite.email} (exibido apenas agora):
                </p>
                <p className="truncate font-mono text-text-secondary">
                  {latestInvite.url}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<Copy className="h-3.5 w-3.5" />}
                onClick={() => copyInviteLink(latestInvite.url)}
              >
                Copiar link
              </Button>
            </div>
          )}

          <div className="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {INVITABLE_ROLES.map((r) => (
              <div
                key={r.value}
                className="rounded-2xl border border-border-default bg-surface p-3 text-xs"
              >
                <p className="font-semibold text-text-primary">{r.label}</p>
                <p className="mt-1 text-text-secondary">
                  {ROLE_DESCRIPTIONS[r.value]}
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card padding="lg">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-text-primary">
            Membros ativos ({members.length})
          </h2>
          <Badge variant="neutral">
            Seu papel: {ROLE_LABELS[currentRole]}
          </Badge>
        </div>

        <div className="mt-4 divide-y divide-border-default">
          {members.map((m) => {
            const canonical = normalizeRole(m.role);
            const isOwnerRow = canonical === "owner";
            const isSelf = m.user_id === currentUserId;

            return (
              <div
                key={m.user_id}
                className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-text-primary">
                    {m.email} {isSelf && "(você)"}
                  </p>
                  <p className="text-xs text-text-secondary">
                    Na equipe desde{" "}
                    {new Date(m.created_at).toLocaleDateString("pt-BR")}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isOwnerRow ? (
                    <Badge variant="success">
                      <Shield className="mr-1 h-3 w-3" />
                      Proprietário
                    </Badge>
                  ) : canManageTeam ? (
                    <select
                      value={canonical}
                      onChange={(e) =>
                        handleRoleChange(m.user_id, e.target.value)
                      }
                      className="h-9 rounded-full border border-border-default bg-surface px-3 text-xs font-medium text-text-primary"
                    >
                      {INVITABLE_ROLES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Badge variant="neutral">{ROLE_LABELS[canonical]}</Badge>
                  )}

                  {canTransfer && !isOwnerRow && (
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<ArrowRightLeft className="h-3.5 w-3.5" />}
                      onClick={() => setTransferTarget(m)}
                    >
                      Transferir posse
                    </Button>
                  )}

                  {canManageTeam && !isOwnerRow && !isSelf && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-error hover:bg-error-soft"
                      onClick={() => handleRemove({ userId: m.user_id })}
                      aria-label="Remover membro"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card padding="lg">
        <h2 className="text-lg font-semibold text-text-primary">
          Convites pendentes ({invites.length})
        </h2>

        {invites.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title="Nenhum convite pendente"
              description="Convites enviados aparecem aqui até serem aceitos ou expirarem."
            />
          </div>
        ) : (
          <div className="mt-4 divide-y divide-border-default">
            {invites.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div>
                  <p className="text-sm font-medium text-text-primary">
                    {inv.email}
                  </p>
                  <p className="text-xs text-text-secondary">
                    Papel: {ROLE_LABELS[normalizeRole(inv.role)]} •{" "}
                    {inv.expires_at
                      ? `Expira em ${new Date(inv.expires_at).toLocaleDateString("pt-BR")}`
                      : "Sem expiração"}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {canManageTeam && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-error hover:bg-error-soft"
                      onClick={() => handleRemove({ inviteId: inv.id })}
                    >
                      Revogar
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(transferTarget)}
        onClose={() => setTransferTarget(null)}
        title="Transferir propriedade do workspace"
        description={`Você deixará de ser owner e passará a atuar como administrador. "${transferTarget?.email}" assumirá a posse total.`}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setTransferTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={transferring}
              onClick={handleTransferOwnership}
            >
              Confirmar transferência
            </Button>
          </>
        }
      >
        <p className="text-sm text-text-secondary">
          Esta ação é registrada no log de auditoria e altera imediatamente o
          controle de cobrança e exclusão do workspace.
        </p>
      </Modal>
    </div>
  );
}
