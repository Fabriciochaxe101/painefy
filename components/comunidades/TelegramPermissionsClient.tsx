"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FolderLock,
  Lock,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock,
} from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import type { Community } from "@/lib/types/database";
import type {
  FullTelegramPermissionsState,
  TelegramLinkedChatInfo,
} from "@/lib/telegram/permissions-api";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge, PlatformBadge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";
import { ContextualErrorHelpBox } from "@/components/help/ContextualErrorHelpBox";
import { TelegramVisualGuide } from "@/components/comunidades/permissions/TelegramVisualGuide";

type TgPermTab = "diagnostico" | "grupo" | "topicos";

type MemberPermState = NonNullable<TelegramLinkedChatInfo["memberPermissions"]>;

const MEMBER_PERM_LABELS: Array<{
  key: keyof MemberPermState;
  label: string;
  desc: string;
}> = [
  {
    key: "can_send_messages",
    label: "Enviar mensagens de texto",
    desc: "Permite que membros comuns escrevam no grupo.",
  },
  {
    key: "can_send_photos",
    label: "Enviar fotos",
    desc: "Permite envio de imagens.",
  },
  {
    key: "can_send_videos",
    label: "Enviar vídeos",
    desc: "Permite envio de vídeos.",
  },
  {
    key: "can_send_documents",
    label: "Enviar documentos / arquivos",
    desc: "Permite envio de PDFs e arquivos.",
  },
  {
    key: "can_send_audios",
    label: "Enviar áudios / músicas",
    desc: "Permite envio de arquivos de áudio.",
  },
  {
    key: "can_send_polls",
    label: "Criar enquetes",
    desc: "Permite abrir votações no grupo.",
  },
  {
    key: "can_add_web_page_previews",
    label: "Pré-visualização de links",
    desc: "Mostra prévia de URLs nas mensagens dos membros.",
  },
  {
    key: "can_invite_users",
    label: "Adicionar membros",
    desc: "Permite que membros convidem outras pessoas.",
  },
  {
    key: "can_pin_messages",
    label: "Fixar mensagens",
    desc: "Permite que membros comuns fixem mensagens.",
  },
  {
    key: "can_manage_topics",
    label: "Criar / gerenciar tópicos",
    desc: "Permite que membros criem tópicos em grupos Fórum.",
  },
];

export function TelegramPermissionsClient({
  community,
}: {
  community: Community;
}) {
  const { toast } = useToast();
  const [tab, setTab] = useState<TgPermTab>("diagnostico");
  const [state, setState] = useState<FullTelegramPermissionsState | null>(null);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [rechecking, setRechecking] = useState(false);
  const [refreshingWebhook, setRefreshingWebhook] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Grupo & Permissões state
  const [titleInput, setTitleInput] = useState("");
  const [descInput, setDescInput] = useState("");
  const [memberPerms, setMemberPerms] = useState<MemberPermState | null>(null);
  const [savingTitle, setSavingTitle] = useState(false);
  const [savingDesc, setSavingDesc] = useState(false);
  const [savingPerms, setSavingPerms] = useState(false);

  // Tópicos & Comandos state
  const [newTopicName, setNewTopicName] = useState("");
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [renamingTopicId, setRenamingTopicId] = useState<number | null>(null);
  const [renameTopicValue, setRenameTopicValue] = useState("");
  const [busyTopicThreadId, setBusyTopicThreadId] = useState<number | null>(null);
  const [syncingCmds, setSyncingCmds] = useState(false);

  const hydrateChatForms = useCallback(
    (nextState: FullTelegramPermissionsState, chatId: string | null) => {
      const chat =
        nextState.chats.find((c) => c.chatId === chatId) ??
        nextState.chats[0] ??
        null;
      setTitleInput(chat?.title ?? "");
      setDescInput(chat?.description ?? "");
      setMemberPerms(
        chat?.memberPermissions ?? {
          can_send_messages: true,
          can_send_photos: true,
          can_send_videos: true,
          can_send_documents: true,
          can_send_audios: true,
          can_send_polls: true,
          can_add_web_page_previews: true,
          can_invite_users: true,
          can_pin_messages: false,
          can_change_info: false,
          can_manage_topics: false,
        }
      );
    },
    []
  );

  const fetchDiagnosis = useCallback(
    async (chatOverride?: string | null, swr = false) => {
      const cacheKey = `tg_perms:${community.id}:${chatOverride ?? "default"}`;
      try {
        if (swr) {
          const hit = readPanelCache<FullTelegramPermissionsState>(cacheKey, 45_000);
          if (hit) {
            setState(hit.data);
            setSelectedChatId(hit.data.selectedChatId);
            hydrateChatForms(hit.data, hit.data.selectedChatId);
            setLoading(false);
            if (hit.isFresh) return;
          } else {
            setLoading(true);
          }
        } else {
          setLoading(true);
        }
        setLoadError(null);
        const query = chatOverride
          ? `?chatId=${encodeURIComponent(chatOverride)}`
          : "";
        const res = await fetch(
          `/api/communities/${community.id}/telegram-permissions/diagnose${query}`,
          { cache: "no-store" }
        );
        const data = (await res.json()) as {
          state?: FullTelegramPermissionsState;
          error?: string;
        };
        if (!res.ok || !data.state) {
          throw new Error(
            data.error || "Não foi possível diagnosticar o bot Telegram."
          );
        }
        setState(data.state);
        setSelectedChatId(data.state.selectedChatId);
        hydrateChatForms(data.state, data.state.selectedChatId);
        writePanelCache(cacheKey, data.state);
      } catch (err) {
        setLoadError(
          err instanceof Error
            ? err.message
            : "Falha ao carregar diagnóstico do Telegram."
        );
      } finally {
        setLoading(false);
      }
    },
    [community.id, hydrateChatForms]
  );

  useEffect(() => {
    void fetchDiagnosis(undefined, true);
  }, [fetchDiagnosis]);

  async function handleRecheck() {
    try {
      setRechecking(true);
      setLoadError(null);
      const query = selectedChatId
        ? `?chatId=${encodeURIComponent(selectedChatId)}`
        : "";
      const res = await fetch(
        `/api/communities/${community.id}/telegram-permissions/diagnose${query}`,
        { method: "POST" }
      );
      const data = (await res.json()) as {
        state?: FullTelegramPermissionsState;
        error?: string;
      };
      if (!res.ok || !data.state) {
        throw new Error(data.error || "Falha ao verificar novamente.");
      }
      setState(data.state);
      setSelectedChatId(data.state.selectedChatId);
      hydrateChatForms(data.state, data.state.selectedChatId);
      toast({ type: "success", title: "Diagnóstico Telegram atualizado" });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Erro ao verificar novamente.";
      setLoadError(msg);
      toast({ type: "error", title: "Erro ao verificar", description: msg });
    } finally {
      setRechecking(false);
    }
  }

  async function handleRefreshWebhook() {
    try {
      setRefreshingWebhook(true);
      const res = await fetch(`/api/communities/${community.id}/reconnect`, {
        method: "POST",
      });
      const data = (await res.json()) as { warning?: string; error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao registrar webhook.");
      toast({
        type: data.warning ? "info" : "success",
        title: data.warning ? "Aviso no webhook" : "Webhook atualizado",
        description: data.warning,
      });
      await handleRecheck();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao registrar webhook",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setRefreshingWebhook(false);
    }
  }

  const activeChat =
    state?.chats.find((c) => c.chatId === selectedChatId) ??
    state?.chats[0] ??
    null;

  async function handleSaveTitle(e: FormEvent) {
    e.preventDefault();
    if (!activeChat || !titleInput.trim()) return;
    try {
      setSavingTitle(true);
      const res = await fetch(
        `/api/communities/${community.id}/telegram-permissions/chat`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "set_title",
            chatId: activeChat.chatId,
            title: titleInput.trim(),
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao alterar título.");
      toast({ type: "success", title: "Título atualizado no Telegram" });
      await handleRecheck();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao salvar título",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingTitle(false);
    }
  }

  async function handleSaveDescription(e: FormEvent) {
    e.preventDefault();
    if (!activeChat) return;
    try {
      setSavingDesc(true);
      const res = await fetch(
        `/api/communities/${community.id}/telegram-permissions/chat`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "set_description",
            chatId: activeChat.chatId,
            description: descInput.trim(),
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao alterar descrição.");
      toast({ type: "success", title: "Descrição atualizada no Telegram" });
      await handleRecheck();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao salvar descrição",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingDesc(false);
    }
  }

  async function applyMemberPermissions(nextPerms: MemberPermState) {
    if (!activeChat) return;
    try {
      setSavingPerms(true);
      const res = await fetch(
        `/api/communities/${community.id}/telegram-permissions/chat`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "set_permissions",
            chatId: activeChat.chatId,
            permissions: nextPerms,
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao salvar permissões.");
      toast({
        type: "success",
        title: "Permissões dos membros salvas no Telegram",
      });
      await handleRecheck();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao atualizar permissões",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingPerms(false);
    }
  }

  function applyPreset(mode: "read_only" | "members") {
    const preset: MemberPermState =
      mode === "read_only"
        ? {
            can_send_messages: false,
            can_send_photos: false,
            can_send_videos: false,
            can_send_documents: false,
            can_send_audios: false,
            can_send_polls: false,
            can_add_web_page_previews: false,
            can_invite_users: false,
            can_pin_messages: false,
            can_change_info: false,
            can_manage_topics: false,
          }
        : {
            can_send_messages: true,
            can_send_photos: true,
            can_send_videos: true,
            can_send_documents: true,
            can_send_audios: true,
            can_send_polls: true,
            can_add_web_page_previews: true,
            can_invite_users: true,
            can_pin_messages: false,
            can_change_info: false,
            can_manage_topics: false,
          };
    setMemberPerms(preset);
    void applyMemberPermissions(preset);
  }

  async function handleCreateTopic(e: FormEvent) {
    e.preventDefault();
    if (!activeChat || !newTopicName.trim()) return;
    try {
      setCreatingTopic(true);
      const res = await fetch(
        `/api/communities/${community.id}/telegram-permissions/topics`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId: activeChat.chatId,
            name: newTopicName.trim(),
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao criar tópico.");
      setNewTopicName("");
      toast({ type: "success", title: "Tópico criado no Telegram!" });
      await handleRecheck();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao criar tópico",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreatingTopic(false);
    }
  }

  async function handleTopicAction(
    action: "rename" | "close" | "reopen",
    threadId: number,
    name?: string
  ) {
    if (!activeChat) return;
    try {
      setBusyTopicThreadId(threadId);
      const res = await fetch(
        `/api/communities/${community.id}/telegram-permissions/topics`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            chatId: activeChat.chatId,
            threadId,
            ...(name ? { name } : {}),
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao atualizar tópico.");
      setRenamingTopicId(null);
      toast({
        type: "success",
        title:
          action === "rename"
            ? "Tópico renomeado"
            : action === "close"
              ? "Tópico fechado"
              : "Tópico reaberto",
      });
      await handleRecheck();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro no tópico",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyTopicThreadId(null);
    }
  }

  async function handleSyncCommands() {
    try {
      setSyncingCmds(true);
      const res = await fetch(
        `/api/communities/${community.id}/telegram-permissions/chat`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "sync_commands" }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao sincronizar.");
      toast({ type: "success", title: "Menu / sincronizado no Telegram" });
      await handleRecheck();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao sincronizar comandos",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSyncingCmds(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <Link
            href={ROUTES.comunidades}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para Comunidades
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="heading-page text-text-primary">
              Permissões &amp; Segurança · {community.name}
            </h1>
            <PlatformBadge platform="telegram" />
          </div>
          <p className="text-sm text-text-secondary">
            Diagnóstico do @BotFather, permissões de administrador, editor de grupo, tópicos do fórum e comandos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <HelpButton tutorialId="telegram-connect-bot" />
          <Link href={ROUTES.comunidadesMonitoramento}>
            <Button variant="outline" size="sm">
              Monitoramento
            </Button>
          </Link>
          <Button
            variant="secondary"
            size="sm"
            loading={rechecking}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void handleRecheck()}
          >
            Verificar novamente
          </Button>
        </div>
      </div>

      {/* Seletor de grupo se o bot estiver em múltiplos grupos */}
      {state && state.chats.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border-default bg-surface px-4 py-2.5 text-xs">
          <span className="font-medium text-text-secondary">
            Grupo/Canal selecionado:
          </span>
          <select
            value={selectedChatId ?? ""}
            onChange={(e) => {
              const id = e.target.value;
              setSelectedChatId(id);
              void fetchDiagnosis(id);
            }}
            className="h-8 rounded-full border border-border-default bg-primary px-3 text-text-primary"
          >
            {state.chats.map((c) => (
              <option key={c.chatId} value={c.chatId}>
                {c.title} ({c.isForum ? "Fórum" : c.chatType})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Navegação em pílula */}
      <div className="flex w-fit flex-wrap gap-1.5 rounded-full border border-border-default bg-primary p-1.5">
        {(
          [
            { id: "diagnostico", label: "Diagnóstico", icon: ShieldCheck },
            { id: "grupo", label: "Grupo & Permissões", icon: FolderLock },
            { id: "topicos", label: "Tópicos & Comandos", icon: Terminal },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition-colors",
                tab === item.id
                  ? "bg-accent text-text-on-dark"
                  : "text-text-secondary hover:bg-surface hover:text-text-primary"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loadError && (
        <div className="space-y-2">
          <Card padding="md" className="border-error/30 bg-error-soft">
            <p className="text-sm font-medium text-text-primary">{loadError}</p>
          </Card>
          <ContextualErrorHelpBox error={loadError} severity="critical" />
        </div>
      )}

      {loading && !state ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-3xl" />
          <Skeleton className="h-44 w-full rounded-3xl" />
        </div>
      ) : !state ? null : tab === "diagnostico" ? (
        <div className="space-y-5">
          {/* 4 Cards de resumo */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card padding="sm">
              <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                Bot conectado
              </p>
              <p className="mt-1 text-base font-semibold text-text-primary">
                @{state.botUsername}
              </p>
              <p className="mt-0.5 text-xs text-text-secondary">
                {activeChat
                  ? activeChat.botAdmin.isAdmin
                    ? "Administrador no grupo"
                    : "Membro comum (promover)"
                  : "Aguardando vincular grupo"}
              </p>
            </Card>

            <Card padding="sm">
              <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                Privacy Mode (@BotFather)
              </p>
              <div className="mt-1.5">
                <Badge variant={state.privacyModeDisabled ? "success" : "warning"}>
                  {state.privacyModeDisabled
                    ? "Desativado (lê o grupo)"
                    : "Ativado (só lê /comandos)"}
                </Badge>
              </div>
            </Card>

            <Card padding="sm">
              <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                Tipo do Grupo &amp; Fórum
              </p>
              <div className="mt-1.5">
                <Badge
                  variant={
                    activeChat?.isForum
                      ? "success"
                      : activeChat
                        ? "neutral"
                        : "warning"
                  }
                >
                  {activeChat
                    ? activeChat.chatType === "channel"
                      ? "Canal de transmissão"
                      : activeChat.isForum
                        ? "Supergrupo · Tópicos ON"
                        : `${activeChat.chatType} · Sem tópicos`
                    : "Nenhum grupo detectado"}
                </Badge>
              </div>
            </Card>

            <Card padding="sm">
              <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                Webhook oficial
              </p>
              <div className="mt-1.5 flex items-center gap-2">
                <Badge
                  variant={
                    state.webhook.active && !state.webhook.lastError
                      ? "success"
                      : state.webhook.active
                        ? "warning"
                        : "error"
                  }
                >
                  {state.webhook.active
                    ? state.webhook.lastError
                      ? "Ativo com erro recente"
                      : "Ativo"
                    : "Não registrado"}
                </Badge>
              </div>
            </Card>
          </div>

          {/* Achados detalhados */}
          <div className="space-y-3">
            {state.diagnostics.map((d, idx) => (
              <Card
                key={`${d.code}-${idx}`}
                padding="md"
                className={cn(
                  d.status === "issue" && d.severity === "critical"
                    ? "border-error/40"
                    : d.status === "issue" && d.severity === "warning"
                      ? "border-warning/40"
                      : undefined
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {d.status === "ok" ? (
                        <CheckCircle2 className="h-4 w-4 text-success" />
                      ) : d.severity === "critical" ? (
                        <ShieldAlert className="h-4 w-4 text-error" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-warning" />
                      )}

                      <h3 className="text-sm font-semibold text-text-primary">
                        {d.title}
                      </h3>

                      <Badge
                        variant={
                          d.status === "ok"
                            ? "success"
                            : d.severity === "critical"
                              ? "error"
                              : d.severity === "warning"
                                ? "warning"
                                : "neutral"
                        }
                      >
                        {d.status === "ok"
                          ? "OK"
                          : d.severity === "critical"
                            ? "Crítico"
                            : d.severity === "warning"
                              ? "Atenção"
                              : "Informativo"}
                      </Badge>
                    </div>

                    <p className="text-xs leading-relaxed text-text-secondary">
                      {d.description}
                    </p>

                    {d.affectedFeatures.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-medium text-text-secondary">
                          Afeta:
                        </span>
                        {d.affectedFeatures.map((feat) => (
                          <Badge key={feat} variant="neutral">
                            {feat}
                          </Badge>
                        ))}
                      </div>
                    )}

                    <p className="text-xs text-text-primary">
                      <strong>Solução recomendada:</strong> {d.recommendedFix}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {(d.code === "webhook_not_registered" ||
                      d.code === "webhook_delivery_error") && (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={refreshingWebhook}
                        onClick={() => void handleRefreshWebhook()}
                      >
                        Atualizar webhook
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={rechecking}
                      onClick={() => void handleRecheck()}
                    >
                      Verificar novamente
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>

          <TelegramVisualGuide
            botUsername={state.botUsername}
            privacyModeDisabled={state.privacyModeDisabled}
            canJoinGroups={state.canJoinGroups}
            webhookActive={state.webhook.active}
            selectedChat={activeChat}
            onRefreshWebhook={() => void handleRefreshWebhook()}
            onRecheck={() => void handleRecheck()}
            rechecking={rechecking}
            refreshingWebhook={refreshingWebhook}
          />
        </div>
      ) : tab === "grupo" ? (
        <div className="space-y-5">
          {!activeChat ? (
            <Card padding="lg" className="space-y-2 text-sm text-text-secondary">
              <p className="font-semibold text-text-primary">
                Nenhum grupo vinculado ainda
              </p>
              <p>
                Adicione <strong>@{state.botUsername}</strong> a um grupo/supergrupo no Telegram, promova-o a administrador e envie 1 mensagem lá para liberar a edição direta por aqui.
              </p>
            </Card>
          ) : (
            <>
              {!activeChat.botAdmin.canChangeInfo && (
                <Card
                  padding="md"
                  className="flex flex-wrap items-center justify-between gap-3 border-warning/40 bg-warning-soft/40 text-xs"
                >
                  <span>
                    Para editar título e descrição, ative <strong>Alterar dados do grupo</strong> nas permissões do administrador <strong>@{state.botUsername}</strong> dentro do Telegram.
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setTab("diagnostico")}
                  >
                    Ver onde ativar
                  </Button>
                </Card>
              )}

              <div className="grid gap-5 lg:grid-cols-2">
                <Card padding="lg">
                  <form onSubmit={handleSaveTitle} className="space-y-4">
                    <h2 className="text-base font-semibold text-text-primary">
                      Título do grupo / canal
                    </h2>
                    <Input
                      label="Nome exibido no Telegram"
                      value={titleInput}
                      onChange={(e) => setTitleInput(e.target.value)}
                      maxLength={128}
                      required
                    />
                    <Button
                      type="submit"
                      size="sm"
                      loading={savingTitle}
                      disabled={!activeChat.botAdmin.canChangeInfo}
                    >
                      Salvar título no Telegram
                    </Button>
                  </form>
                </Card>

                <Card padding="lg">
                  <form onSubmit={handleSaveDescription} className="space-y-4">
                    <h2 className="text-base font-semibold text-text-primary">
                      Descrição / Bio do grupo
                    </h2>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                        Texto da descrição (até 255 caracteres)
                      </label>
                      <textarea
                        value={descInput}
                        onChange={(e) => setDescInput(e.target.value)}
                        maxLength={255}
                        rows={3}
                        className="w-full rounded-2xl border border-border-default bg-surface px-3.5 py-2.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                        placeholder="Regras rápidas, horários e links oficiais da comunidade..."
                      />
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      loading={savingDesc}
                      disabled={!activeChat.botAdmin.canChangeInfo}
                    >
                      Salvar descrição no Telegram
                    </Button>
                  </form>
                </Card>
              </div>

              {activeChat.chatType !== "channel" && memberPerms && (
                <Card padding="lg" className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-text-primary">
                        Permissões globais dos membros no grupo
                      </h2>
                      <p className="text-xs text-text-secondary">
                        Controla o que membros comuns (não-admins) podem fazer em{" "}
                        <strong>{activeChat.title}</strong>. Exige permissão{" "}
                        <strong>Banir usuários</strong> ativa para o bot.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        leftIcon={<Lock className="h-3.5 w-3.5" />}
                        loading={savingPerms}
                        disabled={!activeChat.botAdmin.canRestrictMembers}
                        onClick={() => applyPreset("read_only")}
                      >
                        Modo somente leitura
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<Unlock className="h-3.5 w-3.5" />}
                        loading={savingPerms}
                        disabled={!activeChat.botAdmin.canRestrictMembers}
                        onClick={() => applyPreset("members")}
                      >
                        Liberar membros padrão
                      </Button>
                    </div>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {MEMBER_PERM_LABELS.map((item) => {
                      const checked = Boolean(memberPerms[item.key]);
                      return (
                        <label
                          key={item.key}
                          className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-border-default bg-surface p-3.5"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-text-primary">
                              {item.label}
                            </p>
                            <p className="text-xs text-text-secondary">
                              {item.desc}
                            </p>
                          </div>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setMemberPerms((prev) =>
                                prev
                                  ? { ...prev, [item.key]: e.target.checked }
                                  : prev
                              )
                            }
                            className="h-4 w-4 shrink-0 accent-accent"
                          />
                        </label>
                      );
                    })}
                  </div>

                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      size="sm"
                      loading={savingPerms}
                      disabled={!activeChat.botAdmin.canRestrictMembers}
                      onClick={() => void applyMemberPermissions(memberPerms)}
                    >
                      Aplicar permissões no Telegram
                    </Button>
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Seção Tópicos do Fórum */}
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-text-primary">
                  Tópicos do Fórum (canais organizados no Telegram)
                </h2>
                <p className="text-xs text-text-secondary">
                  Crie, renomeie, feche ou reabra tópicos diretamente no supergrupo Telegram.
                </p>
              </div>
              {activeChat && (
                <Badge variant={activeChat.isForum ? "success" : "warning"}>
                  {activeChat.isForum ? "Fórum ativo" : "Modo Tópicos desligado"}
                </Badge>
              )}
            </div>

            {!activeChat ? (
              <p className="text-xs text-text-secondary">
                Adicione o bot a um supergrupo e envie uma mensagem lá para gerenciar tópicos.
              </p>
            ) : !activeChat.isForum ? (
              <div className="rounded-2xl border border-warning/35 bg-warning-soft/50 p-4 text-xs text-text-primary space-y-2">
                <p className="font-semibold">
                  O grupo &ldquo;{activeChat.title}&rdquo; ainda não está com o modo Tópicos ligado
                </p>
                <p className="text-text-secondary">
                  A API do Telegram só permite bots criarem tópicos depois que o administrador ativa o modo Fórum no aplicativo:{" "}
                  <strong className="text-text-primary">
                    abra o grupo no Telegram → Editar (lápis) → Tópicos → Ativar
                  </strong>
                  . Depois disso, clique em <strong>Verificar novamente</strong>.
                </p>
              </div>
            ) : (
              <>
                <form
                  onSubmit={handleCreateTopic}
                  className="flex flex-wrap items-end gap-3"
                >
                  <div className="min-w-[220px] flex-1">
                    <Input
                      label="Criar novo tópico no Telegram"
                      placeholder="Ex.: 📌 Regras, 🛟 Suporte, 🔥 Ofertas..."
                      value={newTopicName}
                      onChange={(e) => setNewTopicName(e.target.value)}
                      maxLength={128}
                      required
                    />
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    loading={creatingTopic}
                    disabled={!activeChat.botAdmin.canManageTopics}
                    leftIcon={<MessageSquarePlus className="h-4 w-4" />}
                  >
                    Criar tópico
                  </Button>
                </form>

                {!activeChat.botAdmin.canManageTopics && (
                  <p className="text-xs text-warning">
                    Ative a permissão <strong>Gerenciar tópicos</strong> para @{state.botUsername} nas configurações de Administrador do grupo.
                  </p>
                )}

                {state.topics.length === 0 ? (
                  <p className="text-xs text-text-secondary">
                    Nenhum tópico sincronizado ainda. Crie o primeiro acima ou envie uma mensagem em qualquer tópico no Telegram.
                  </p>
                ) : (
                  <div className="divide-y divide-border-default rounded-2xl border border-border-default bg-surface">
                    {state.topics.map((topic) => (
                      <div
                        key={topic.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          {renamingTopicId === topic.threadId ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={renameTopicValue}
                                onChange={(e) =>
                                  setRenameTopicValue(e.target.value)
                                }
                                maxLength={128}
                                className="h-8 rounded-full border border-border-default bg-primary px-3 text-xs text-text-primary"
                              />
                              <Button
                                size="sm"
                                variant="primary"
                                loading={busyTopicThreadId === topic.threadId}
                                onClick={() =>
                                  topic.threadId &&
                                  void handleTopicAction(
                                    "rename",
                                    topic.threadId,
                                    renameTopicValue.trim()
                                  )
                                }
                              >
                                Salvar
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setRenamingTopicId(null)}
                              >
                                Cancelar
                              </Button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-text-primary">
                                #{topic.name}
                              </span>
                              {topic.threadId !== null && (
                                <span className="font-mono text-[11px] text-text-secondary">
                                  thread {topic.threadId}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {topic.threadId !== null &&
                          renamingTopicId !== topic.threadId && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                leftIcon={<Pencil className="h-3.5 w-3.5" />}
                                disabled={!activeChat.botAdmin.canManageTopics}
                                onClick={() => {
                                  setRenamingTopicId(topic.threadId);
                                  setRenameTopicValue(topic.name);
                                }}
                              >
                                Renomear
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                loading={busyTopicThreadId === topic.threadId}
                                disabled={!activeChat.botAdmin.canManageTopics}
                                onClick={() =>
                                  void handleTopicAction(
                                    "close",
                                    topic.threadId!
                                  )
                                }
                              >
                                Fechar
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                loading={busyTopicThreadId === topic.threadId}
                                disabled={!activeChat.botAdmin.canManageTopics}
                                onClick={() =>
                                  void handleTopicAction(
                                    "reopen",
                                    topic.threadId!
                                  )
                                }
                              >
                                Reabrir
                              </Button>
                            </div>
                          )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </Card>

          {/* Seção Comandos / do Telegram */}
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-text-primary">
                  Comandos / do Bot no Telegram
                </h2>
                <p className="text-xs text-text-secondary">
                  Lista os comandos ativos no Painefy e mantém o menu oficial <code>/</code> sincronizado no Telegram.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={ROUTES.comandos}>
                  <Button variant="outline" size="sm">
                    Gerenciar comandos
                  </Button>
                </Link>
                <Button
                  variant="primary"
                  size="sm"
                  loading={syncingCmds}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => void handleSyncCommands()}
                >
                  Sincronizar menu / no Telegram
                </Button>
              </div>
            </div>

            {state.commands.length === 0 ? (
              <p className="text-xs text-text-secondary">
                Nenhum comando criado para este bot ainda. Você pode criá-los em{" "}
                <Link href={ROUTES.comandos} className="text-accent hover:underline">
                  Painel → Comandos
                </Link>{" "}
                ou pelo Montador IA / MCP.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {state.commands.map((cmd) => {
                  const cleanTrigger = cmd.trigger.replace(/^[/!]+/, "").toLowerCase();
                  const syncedLive = state.liveTelegramCommands.some(
                    (c) => c.command === cleanTrigger
                  );
                  return (
                    <div
                      key={cmd.id}
                      className="flex items-start justify-between gap-2 rounded-2xl border border-border-default bg-surface p-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-text-primary">
                          /{cleanTrigger}
                        </p>
                        <p className="mt-0.5 truncate text-text-secondary">
                          {cmd.response_text}
                        </p>
                      </div>
                      <Badge variant={syncedLive ? "success" : "warning"}>
                        {syncedLive ? "No menu /" : "Pendente sync"}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
