"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Edit3, Plus, Terminal, Trash2 } from "lucide-react";
import type { Platform } from "@/lib/config";
import { ROUTES } from "@/lib/routes";
import type { Command, PlatformScope } from "@/lib/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Textarea } from "@/components/ui/Input";
import { Badge, PlatformBadge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";
import { ConfigTestButton } from "@/components/help/ConfigTestButton";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";

interface CommunityOption {
  id: string;
  name: string;
  platform: Platform;
}

export function CommandsClient() {
  const { toast } = useToast();

  const [commands, setCommands] = useState<Command[]>([]);
  const [communities, setCommunities] = useState<CommunityOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Command | null>(null);
  const [communityId, setCommunityId] = useState("");
  const [trigger, setTrigger] = useState("");
  const [responseText, setResponseText] = useState("");
  const [platformScope, setPlatformScope] = useState<PlatformScope>("all");
  const [enabled, setEnabled] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [description, setDescription] = useState("");
  const [ephemeral, setEphemeral] = useState(false);
  const [allowDm, setAllowDm] = useState(true);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [aliasesText, setAliasesText] = useState("");
  const [embedTitle, setEmbedTitle] = useState("");
  const [embedDescription, setEmbedDescription] = useState("");
  const [embedColor, setEmbedColor] = useState("#5865F2");
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Command | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadCommands = useCallback(async (swr = false) => {
    const cacheKey = "commands";
    if (swr) {
      const hit = readPanelCache<{
        commands: Command[];
        communities: CommunityOption[];
      }>(cacheKey);
      if (hit) {
        setCommands(hit.data.commands);
        setCommunities(hit.data.communities);
        if (hit.data.communities.length > 0 && !communityId) {
          setCommunityId(hit.data.communities[0].id);
        }
        setLoading(false);
        if (hit.isFresh) return;
      } else {
        setLoading(true);
      }
    }
    try {
      const res = await fetch("/api/commands", { cache: "no-store" });
      const data = (await res.json()) as {
        commands?: Command[];
        communities?: CommunityOption[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro ao carregar comandos.");
      const nextCmds = data.commands ?? [];
      const comms = data.communities ?? [];
      setCommands(nextCmds);
      setCommunities(comms);
      writePanelCache(cacheKey, { commands: nextCmds, communities: comms });
      if (comms.length > 0 && !communityId) {
        setCommunityId(comms[0].id);
      }
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao carregar comandos",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [communityId, toast]);

  useEffect(() => {
    void loadCommands(true);
  }, [loadCommands]);

  function openCreateModal() {
    setEditing(null);
    setCommunityId(communities[0]?.id ?? "");
    setTrigger("");
    setResponseText("");
    setPlatformScope("all");
    setEnabled(true);
    setShowAdvanced(false);
    setDescription("");
    setEphemeral(false);
    setAllowDm(true);
    setCooldownSeconds(0);
    setAliasesText("");
    setEmbedTitle("");
    setEmbedDescription("");
    setEmbedColor("#5865F2");
    setModalOpen(true);
  }

  function openEditModal(cmd: Command) {
    setEditing(cmd);
    setCommunityId(cmd.community_id);
    setTrigger(cmd.trigger);
    setResponseText(cmd.response_text);
    setPlatformScope(cmd.platform_scope);
    setEnabled(cmd.enabled);
    const ec = (cmd.embed_config ?? null) as {
      title?: string;
      description?: string;
      color?: string;
    } | null;
    const hasAdv = Boolean(
      cmd.description ||
        cmd.ephemeral ||
        cmd.allow_dm === false ||
        (cmd.cooldown_seconds ?? 0) > 0 ||
        (cmd.aliases?.length ?? 0) > 0 ||
        ec?.title ||
        ec?.description
    );
    setShowAdvanced(hasAdv);
    setDescription(cmd.description ?? "");
    setEphemeral(Boolean(cmd.ephemeral));
    setAllowDm(cmd.allow_dm !== false);
    setCooldownSeconds(cmd.cooldown_seconds ?? 0);
    setAliasesText((cmd.aliases ?? []).join(", "));
    setEmbedTitle(ec?.title ?? "");
    setEmbedDescription(ec?.description ?? "");
    setEmbedColor(ec?.color ?? "#5865F2");
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      setSaving(true);
      const url = editing ? `/api/commands/${editing.id}` : "/api/commands";
      const method = editing ? "PATCH" : "POST";

      const parsedAliases = aliasesText
        .split(",")
        .map((a) => a.trim().toLowerCase())
        .filter((a) => a.length >= 2);
      const hasEmbed = Boolean(embedTitle.trim() || embedDescription.trim());

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editing ? {} : { communityId }),
          trigger,
          responseText,
          platformScope,
          enabled,
          ...(description.trim() ? { description: description.trim() } : editing ? { description: null } : {}),
          ...(ephemeral ? { ephemeral: true } : editing ? { ephemeral: false } : {}),
          ...(!allowDm ? { allowDm: false } : editing ? { allowDm: true } : {}),
          ...(cooldownSeconds > 0 ? { cooldownSeconds } : editing ? { cooldownSeconds: 0 } : {}),
          ...(parsedAliases.length > 0 ? { aliases: parsedAliases } : editing ? { aliases: [] } : {}),
          ...(hasEmbed
            ? {
                embedConfig: {
                  ...(embedTitle.trim() ? { title: embedTitle.trim() } : {}),
                  ...(embedDescription.trim() ? { description: embedDescription.trim() } : {}),
                  ...(embedColor.trim() ? { color: embedColor.trim() } : {}),
                },
              }
            : editing
              ? { embedConfig: null }
              : {}),
        }),
      });

      const data = (await res.json()) as {
        command?: Command;
        telegramSync?: {
          synced: number;
          skipped: Array<{ trigger: string; reason: string }>;
        } | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Falha ao salvar comando.");

      toast({
        type: data.telegramSync?.skipped?.length ? "info" : "success",
        title: editing ? "Comando atualizado" : "Comando criado",
        description: data.telegramSync?.skipped?.length
          ? `Telegram ignorou ${data.telegramSync.skipped[0].trigger}: ${data.telegramSync.skipped[0].reason}`
          : undefined,
      });
      setModalOpen(false);
      await loadCommands();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao salvar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleEnabled(cmd: Command) {
    try {
      const res = await fetch(`/api/commands/${cmd.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !cmd.enabled }),
      });
      if (!res.ok) throw new Error("Erro ao alterar status.");
      setCommands((prev) => {
        const next = prev.map((c) =>
          c.id === cmd.id ? { ...c, enabled: !c.enabled } : c
        );
        writePanelCache("commands", { commands: next, communities });
        return next;
      });
    } catch {
      toast({
        type: "error",
        title: "Não foi possível alterar o comando",
      });
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      const res = await fetch(`/api/commands/${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Erro ao excluir comando.");
      toast({ type: "success", title: "Comando removido" });
      const deletedId = deleteTarget.id;
      setDeleteTarget(null);
      setCommands((prev) => {
        const next = prev.filter((c) => c.id !== deletedId);
        writePanelCache("commands", { commands: next, communities });
        return next;
      });
    } catch {
      toast({
        type: "error",
        title: "Erro ao excluir comando",
      });
    } finally {
      setDeleting(false);
    }
  }

  const commById = new Map(communities.map((c) => [c.id, c]));

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="heading-page text-text-primary">
            Comandos automáticos
          </h1>
          <p className="mt-2 text-base text-text-secondary">
            Quando alguém digitar o gatilho no chat (ex.: /regras), o bot
            responde na hora.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <HelpButton tutorialId="commands-setup" label="Como configurar?" />
          {commands.length > 0 && (
            <ConfigTestButton
              targetType="command"
              communityId={commands[0]?.community_id ?? null}
              getPayload={() => ({
                command: {
                  trigger: commands[0]?.trigger ?? "/regras",
                  responseText: commands[0]?.response_text ?? "",
                  platformScope: commands[0]?.platform_scope ?? "all",
                  enabled: commands[0]?.enabled ?? true,
                },
              })}
            />
          )}
          {communities.length > 0 && (
            <Button
              variant="primary"
              data-tour="commands-new-btn"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={openCreateModal}
            >
              Novo comando
            </Button>
          )}
        </div>
      </div>

      {loading ? (
        <Card padding="md" className="space-y-3">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </Card>
      ) : communities.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<Terminal className="h-7 w-7" />}
            title="Conecte uma comunidade primeiro"
            description="Você precisa conectar um servidor do Discord ou bot do Telegram antes de cadastrar comandos automáticos."
            action={
              <Link href={ROUTES.comunidades}>
                <Button variant="primary">Conectar comunidade</Button>
              </Link>
            }
          />
        </Card>
      ) : commands.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<Terminal className="h-7 w-7" />}
            title="Nenhum comando cadastrado"
            description="Crie seu primeiro comando (como /regras, /live ou !discord) para automatizar dúvidas frequentes."
            action={
              <Button
                variant="primary"
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={openCreateModal}
              >
                Criar primeiro comando
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4">
          {commands.map((cmd) => {
            const comm = commById.get(cmd.community_id);
            return (
              <Card key={cmd.id} padding="md">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 font-mono text-sm font-bold text-[var(--accent-soft-text)]">
                        {cmd.trigger}
                      </code>
                      {comm && <PlatformBadge platform={comm.platform} />}
                      <span className="text-xs font-medium text-[var(--text-secondary)]">
                        {comm?.name ?? "Comunidade"}
                      </span>
                      <Badge variant={cmd.enabled ? "success" : "neutral"}>
                        {cmd.enabled ? "Ativo" : "Pausado"}
                      </Badge>
                      <Badge variant="neutral">
                        {cmd.uses_count}{" "}
                        {cmd.uses_count === 1 ? "uso" : "usos"}
                      </Badge>
                      {cmd.ephemeral ? <Badge variant="neutral">Ephemeral</Badge> : null}
                      {cmd.embed_config ? <Badge variant="neutral">Embed</Badge> : null}
                      {(cmd.aliases?.length ?? 0) > 0 ? (
                        <Badge variant="neutral">+{cmd.aliases!.length} alias</Badge>
                      ) : null}
                      {(cmd.cooldown_seconds ?? 0) > 0 ? (
                        <Badge variant="neutral">{cmd.cooldown_seconds}s cooldown</Badge>
                      ) : null}
                    </div>

                    <p className="whitespace-pre-wrap text-sm text-[var(--text-primary)]">
                      {cmd.response_text}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleToggleEnabled(cmd)}
                    >
                      {cmd.enabled ? "Pausar" : "Ativar"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                      onClick={() => openEditModal(cmd)}
                    >
                      Editar
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDeleteTarget(cmd)}
                      aria-label="Excluir comando"
                      className="text-[var(--error)] hover:bg-[var(--error-soft)]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Modal Criar / Editar */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Editar comando" : "Novo comando"}
        description="O bot responderá automaticamente quando um membro enviar exatamente esse gatilho."
      >
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {!editing && (
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-[var(--text-primary)]">
                Comunidade
              </label>
              <select
                value={communityId}
                onChange={(e) => setCommunityId(e.target.value)}
                className="h-11 rounded-xl border border-[var(--border-default)] bg-[var(--bg-primary)] px-3.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
              >
                {communities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.platform === "discord" ? "Discord" : "Telegram"}
                    )
                  </option>
                ))}
              </select>
            </div>
          )}

          <Input
            label="Gatilho"
            placeholder="Ex.: /regras ou !live"
            value={trigger}
            onChange={(e) => setTrigger(e.target.value)}
            helperText="Sem espaços. Diferenciação de maiúsculas é ignorada."
            required
          />

          <Textarea
            label="Resposta automática"
            placeholder="Ex.: 1. Respeite o chat · 2. Sem spam ou links sem permissão."
            value={responseText}
            onChange={(e) => setResponseText(e.target.value)}
            required
          />

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-[var(--text-primary)]">
              Escopo de plataforma
            </label>
            <select
              value={platformScope}
              onChange={(e) =>
                setPlatformScope(e.target.value as PlatformScope)
              }
              className="h-11 rounded-xl border border-[var(--border-default)] bg-[var(--bg-primary)] px-3.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
            >
              <option value="all">Todas as plataformas</option>
              <option value="discord">Somente Discord</option>
              <option value="telegram">Somente Telegram</option>
            </select>
          </div>

          <label className="flex items-center gap-2.5 text-sm text-[var(--text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--accent-primary)]"
            />
            Comando ativo imediatamente
          </label>

          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-primary)]/40 p-3">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-semibold text-[var(--text-primary)]"
            >
              <span>Opções avançadas (Slash description, Ephemeral, Embed, Cooldown, Aliases)</span>
              {showAdvanced ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>

            {showAdvanced ? (
              <div className="mt-3 space-y-3 border-t border-[var(--border-default)] pt-3">
                <Input
                  label="Descrição no menu / (opcional)"
                  placeholder="Ex.: Mostra os planos e valores disponíveis"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input
                    label="Aliases (separados por vírgula)"
                    placeholder="Ex.: !cat, /produtos"
                    value={aliasesText}
                    onChange={(e) => setAliasesText(e.target.value)}
                  />
                  <Input
                    label="Cooldown por usuário (segundos)"
                    type="number"
                    min={0}
                    max={86400}
                    value={String(cooldownSeconds)}
                    onChange={(e) =>
                      setCooldownSeconds(Math.max(0, Number(e.target.value) || 0))
                    }
                  />
                </div>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ephemeral}
                      onChange={(e) => setEphemeral(e.target.checked)}
                      className="h-4 w-4 rounded accent-[var(--accent-primary)]"
                    />
                    Ephemeral (só quem executou vê no Discord)
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowDm}
                      onChange={(e) => setAllowDm(e.target.checked)}
                      className="h-4 w-4 rounded accent-[var(--accent-primary)]"
                    />
                    Permitir em DM / privado
                  </label>
                </div>
                <div className="space-y-2 rounded-lg border border-[var(--border-default)] p-2.5">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Embed / Cartão Rico (opcional)
                  </span>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <Input
                        label="Título do Embed"
                        placeholder="Ex.: Catálogo Oficial"
                        value={embedTitle}
                        onChange={(e) => setEmbedTitle(e.target.value)}
                      />
                    </div>
                    <Input
                      label="Cor Hex"
                      placeholder="#5865F2"
                      value={embedColor}
                      onChange={(e) => setEmbedColor(e.target.value)}
                    />
                  </div>
                  <Textarea
                    label="Descrição do Embed"
                    placeholder="Texto formatado do cartão (no Telegram vira HTML em negrito)."
                    value={embedDescription}
                    onChange={(e) => setEmbedDescription(e.target.value)}
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {editing ? "Salvar alterações" : "Criar comando"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal confirmar exclusão */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Excluir comando"
        description={`Tem certeza que deseja excluir o comando "${deleteTarget?.trigger}"?`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
              Cancelar
            </Button>
            <Button variant="danger" loading={deleting} onClick={handleDelete}>
              Excluir comando
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--text-secondary)]">
          Os bots deixarão de responder a esse gatilho imediatamente.
        </p>
      </Modal>
    </div>
  );
}
