"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Mail, Trash2, UserPlus } from "lucide-react";
import type { Workspace, WorkspaceRole } from "@/lib/types/database";
import { Button, IconButton } from "@/components/ui/Button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Badge, TelegramIcon } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { TelegramLoginButton } from "@/components/auth/TelegramLoginButton";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";

interface MemberRow {
  user_id: string;
  email: string;
  role: WorkspaceRole;
  created_at: string;
}

interface InviteRow {
  id: string;
  email: string;
  role: WorkspaceRole;
  status: string;
  created_at: string;
}

interface LinkedTelegram {
  provider_user_id: string;
  username: string | null;
  display_name: string | null;
}

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Proprietário",
  admin: "Admin",
  moderator: "Moderador",
  attendant: "Atendente",
  viewer: "Leitor",
  member: "Leitor",
};

export function SettingsClient({
  initialWorkspace,
  currentUserId,
  currentRole,
  linkedTelegram,
  urlFeedback,
}: {
  initialWorkspace: Workspace;
  currentUserId: string;
  currentRole: WorkspaceRole;
  linkedTelegram: LinkedTelegram | null;
  urlFeedback?: { type: "success" | "error"; message: string } | null;
}) {
  const { toast } = useToast();

  const [workspaceName, setWorkspaceName] = useState(initialWorkspace.name);
  const [savingName, setSavingName] = useState(false);

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [loadingTeam, setLoadingTeam] = useState(true);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "moderator" | "member">(
    "moderator"
  );
  const [inviting, setInviting] = useState(false);

  const canManage = currentRole === "owner" || currentRole === "admin";

  useEffect(() => {
    if (urlFeedback) {
      toast({
        type: urlFeedback.type,
        title: urlFeedback.message,
      });
    }
  }, [urlFeedback, toast]);

  const loadTeam = useCallback(async (swr = false) => {
    const cacheKey = `settings_team:${initialWorkspace.id}`;
    if (swr) {
      const hit = readPanelCache<{
        members?: MemberRow[];
        invites?: InviteRow[];
      }>(cacheKey, 60_000);
      if (hit) {
        setMembers(hit.data.members ?? []);
        setInvites(hit.data.invites ?? []);
        setLoadingTeam(false);
        if (hit.isFresh) return;
      } else {
        setLoadingTeam(true);
      }
    } else {
      setLoadingTeam(true);
    }
    try {
      const res = await fetch("/api/workspaces/members", { cache: "no-store" });
      const data = (await res.json()) as {
        members?: MemberRow[];
        invites?: InviteRow[];
      };
      if (res.ok) {
        setMembers(data.members ?? []);
        setInvites(data.invites ?? []);
        writePanelCache(cacheKey, data);
      }
    } finally {
      setLoadingTeam(false);
    }
  }, [initialWorkspace.id]);

  useEffect(() => {
    void loadTeam(true);
  }, [loadTeam]);

  async function handleSaveWorkspace(e: FormEvent) {
    e.preventDefault();
    try {
      setSavingName(true);
      const res = await fetch("/api/workspaces", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: initialWorkspace.id,
          name: workspaceName,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao salvar.");
      toast({ type: "success", title: "Nome do workspace atualizado" });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao atualizar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingName(false);
    }
  }

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    try {
      setInviting(true);
      const res = await fetch("/api/workspaces/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: initialWorkspace.id,
          email: inviteEmail,
          role: inviteRole,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao enviar convite.");

      setInviteEmail("");
      toast({
        type: "success",
        title: "Convite registrado",
        description:
          "Quando a pessoa entrar com este e-mail no painel, terá acesso automático ao workspace.",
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

  async function handleRemove(target: { userId?: string; inviteId?: string }) {
    try {
      const res = await fetch("/api/workspaces/members", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: initialWorkspace.id,
          ...target,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao remover.");
      toast({ type: "success", title: "Equipe atualizada" });
      await loadTeam();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao remover",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-8">
      <div>
        <h1 className="heading-page text-text-primary">Configurações</h1>
        <p className="mt-2 text-base text-text-secondary">
          Gerencie seu workspace, contas de login vinculadas e convites da
          equipe.
        </p>
      </div>

      <SettingsNav />

      {/* Vincular Telegram na conta atual */}
      <Card padding="lg">
        <CardHeader>
          <CardTitle>Sua conta e login</CardTitle>
          <CardDescription>
            Vincule seu Telegram pessoal para entrar rapidamente com um clique.
          </CardDescription>
        </CardHeader>

        {linkedTelegram ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-default bg-surface p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-telegram-soft text-telegram">
                <TelegramIcon className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-medium text-text-primary">
                  {linkedTelegram.display_name || "Telegram vinculado"}
                </p>
                <p className="text-sm text-text-secondary">
                  {linkedTelegram.username
                    ? `@${linkedTelegram.username}`
                    : `ID ${linkedTelegram.provider_user_id}`}
                </p>
              </div>
            </div>

            <Badge variant="success">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Vinculado
            </Badge>
          </div>
        ) : (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-text-secondary">
              Nenhuma conta do Telegram vinculada ainda.
            </p>
            <div className="w-full sm:w-72">
              <TelegramLoginButton label="Vincular Telegram" />
            </div>
          </div>
        )}
      </Card>

      {/* Workspace */}
      <Card padding="lg">
        <CardHeader>
          <CardTitle>Dados do workspace</CardTitle>
          <CardDescription>
            Identificação exibida na barra lateral para toda a equipe.
          </CardDescription>
        </CardHeader>

        <form
          onSubmit={handleSaveWorkspace}
          className="flex flex-col gap-4 sm:flex-row sm:items-end"
        >
          <Input
            label="Nome do workspace"
            value={workspaceName}
            onChange={(e) => setWorkspaceName(e.target.value)}
            disabled={!canManage}
            required
          />
          {canManage && (
            <Button
              type="submit"
              variant="primary"
              loading={savingName}
              className="shrink-0"
            >
              Salvar nome
            </Button>
          )}
        </form>
      </Card>

      {/* Convite */}
      {canManage && (
        <Card padding="lg">
          <CardHeader>
            <CardTitle>Convidar membro para a equipe</CardTitle>
            <CardDescription>
              Adicione moderadores ou administradores informando o e-mail que
              eles usam para entrar no painel.
            </CardDescription>
          </CardHeader>

          <form
            onSubmit={handleInvite}
            className="grid gap-4 sm:grid-cols-[1fr_180px_auto] sm:items-end"
          >
            <Input
              label="E-mail"
              type="email"
              placeholder="mod@suacomunidade.com.br"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              leftIcon={<Mail className="h-4 w-4" />}
              required
            />

            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium text-text-primary">
                Papel
              </label>
              <select
                value={inviteRole}
                onChange={(e) =>
                  setInviteRole(
                    e.target.value as "admin" | "moderator" | "member"
                  )
                }
                className="h-[52px] rounded-2xl border border-border-default bg-surface px-4 text-base text-text-primary focus:border-accent focus:bg-primary focus:outline-none"
              >
                <option value="moderator">Moderador</option>
                <option value="admin">Administrador</option>
                <option value="member">Somente leitura</option>
              </select>
            </div>

            <Button
              type="submit"
              variant="primary"
              loading={inviting}
              leftIcon={<UserPlus className="h-4 w-4" />}
            >
              Convidar
            </Button>
          </form>
        </Card>
      )}

      {/* Lista de membros e convites */}
      <Card padding="lg">
        <CardHeader>
          <CardTitle>Membros da equipe</CardTitle>
          <CardDescription>
            Pessoas com acesso ao painel deste workspace.
          </CardDescription>
        </CardHeader>

        {loadingTeam ? (
          <div className="space-y-3">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : (
          <div className="space-y-3">
            {members.map((m) => (
              <div
                key={m.user_id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border-default bg-surface px-5 py-3.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-base font-medium text-text-primary">
                    {m.email}
                    {m.user_id === currentUserId && " (você)"}
                  </p>
                  <p className="text-sm text-text-secondary">
                    Desde {new Date(m.created_at).toLocaleDateString("pt-BR")}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Badge variant={m.role === "owner" ? "primary" : "neutral"}>
                    {ROLE_LABELS[m.role]}
                  </Badge>
                  {canManage &&
                    m.role !== "owner" &&
                    m.user_id !== currentUserId && (
                      <IconButton
                        size="sm"
                        variant="ghost"
                        label="Remover membro"
                        onClick={() => handleRemove({ userId: m.user_id })}
                        className="hover:bg-error-soft hover:text-error"
                      >
                        <Trash2 className="h-4 w-4" />
                      </IconButton>
                    )}
                </div>
              </div>
            ))}

            {invites.length > 0 && (
              <div className="pt-4">
                <p className="mb-3 text-sm font-medium text-text-secondary">
                  Convites pendentes
                </p>
                <div className="space-y-2.5">
                  {invites.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-border-default px-5 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-text-primary">
                          {inv.email}
                        </p>
                        <p className="text-sm text-text-secondary">
                          Aguardando login com este e-mail
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="warning">
                          {ROLE_LABELS[inv.role]}
                        </Badge>
                        {canManage && (
                          <IconButton
                            size="sm"
                            variant="ghost"
                            label="Revogar convite"
                            onClick={() => handleRemove({ inviteId: inv.id })}
                            className="hover:bg-error-soft hover:text-error"
                          >
                            <Trash2 className="h-4 w-4" />
                          </IconButton>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
