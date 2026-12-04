"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Bot,
  GitBranch,
  Link2Off,
  MessageSquarePlus,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Zap,
} from "lucide-react";
import type { Platform } from "@/lib/config";
import { ROUTES } from "@/lib/routes";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import {
  ACTION_LABELS,
  REACTIVE_AUTOMATION_ACTION_TYPES,
  getAutomationActionLabel,
  type ReactiveAutomationActionType,
} from "@/lib/automations/actions";
import { Button, IconButton } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Textarea } from "@/components/ui/Input";
import { Badge, PlatformBadge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";
import { ConfigTestButton } from "@/components/help/ConfigTestButton";

interface CommunityOption {
  id: string;
  name: string;
  platform: Platform;
}

interface ChannelOption {
  id: string;
  community_id: string;
  name: string;
  type: string;
}

interface AutomationRow {
  id: string;
  community_id: string | null;
  name: string;
  trigger_event: string;
  conditions: Record<string, unknown>;
  actions: Array<Record<string, unknown>>;
  enabled: boolean;
  runs_count: number;
  last_run_at: string | null;
  created_at: string;
}

interface AutomationLog {
  id: string;
  payload: Record<string, unknown>;
  created_at: string;
}

const TRIGGER_LABELS: Record<string, string> = {
  "member.joined": "Membro entrou",
  "message.created": "Nova mensagem",
  "member.left": "Membro saiu",
};

const SELECT_CLASS =
  "h-12 w-full rounded-2xl border border-border-default bg-primary px-4 text-sm text-text-primary outline-none focus:border-accent focus:ring-2 focus:ring-accent/20";

export function AutomationsClient() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [automations, setAutomations] = useState<AutomationRow[]>([]);
  const [communities, setCommunities] = useState<CommunityOption[]>([]);
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [logs, setLogs] = useState<AutomationLog[]>([]);

  // Modal Criar Automação ("Quando -> Se -> Então")
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [communityId, setCommunityId] = useState<string>("");
  const [triggerEvent, setTriggerEvent] = useState("member.joined");
  const [conditionKind, setConditionKind] = useState("always");
  const [allowedDomains, setAllowedDomains] = useState("youtube.com, twitch.tv");
  const [containsText, setContainsText] = useState("");
  const [repeatCount, setRepeatCount] = useState("4");
  const [windowSeconds, setWindowSeconds] = useState("10");

  const [actionType, setActionType] =
    useState<ReactiveAutomationActionType>("send_message");
  const [actionChannelId, setActionChannelId] = useState("");
  const [actionText, setActionText] = useState(
    "Bem-vindo(a), {user}! Leia as regras do servidor."
  );
  const [actionRoleId, setActionRoleId] = useState("");
  const [actionDuration, setActionDuration] = useState("10");
  const [actionWebhookUrl, setActionWebhookUrl] = useState("");
  const [alsoDeleteMessage, setAlsoDeleteMessage] = useState(false);

  // Modal Painel de Botão Discord (Verificação ou Ticket)
  const [buttonModalOpen, setButtonModalOpen] = useState(false);
  const [btnKind, setBtnKind] = useState<"verify" | "ticket">("verify");
  const [btnCommunityId, setBtnCommunityId] = useState("");
  const [btnChannelId, setBtnChannelId] = useState("");
  const [btnRoleId, setBtnRoleId] = useState("");
  const [btnMessage, setBtnMessage] = useState(
    "Clique no botão abaixo para liberar seu acesso ao servidor!"
  );
  const [sendingBtn, setSendingBtn] = useState(false);

  // Modal AutoMod Nativo Discord
  const [automodOpen, setAutomodOpen] = useState(false);
  const [amCommunityId, setAmCommunityId] = useState("");
  const [amName, setAmName] = useState("Filtro de palavras");
  const [amMode, setAmMode] = useState<"keywords" | "spam">("keywords");
  const [amKeywords, setAmKeywords] = useState("golpe, nitro grátis, scam");
  const [savingAm, setSavingAm] = useState(false);

  const loadData = useCallback(async (swr = false) => {
    const cacheKey = "automations";
    if (swr) {
      const hit = readPanelCache<{
        automations?: AutomationRow[];
        communities?: CommunityOption[];
        channels?: ChannelOption[];
        logs?: AutomationLog[];
      }>(cacheKey);
      if (hit) {
        setAutomations(hit.data.automations ?? []);
        setCommunities(hit.data.communities ?? []);
        setChannels(hit.data.channels ?? []);
        setLogs(hit.data.logs ?? []);
        setLoading(false);
        if (hit.isFresh) return;
      }
    }
    try {
      const res = await fetch("/api/automations", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao carregar.");
      setAutomations(data.automations ?? []);
      setCommunities(data.communities ?? []);
      setChannels(data.channels ?? []);
      setLogs(data.logs ?? []);
      writePanelCache(cacheKey, data);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao carregar automações",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData(true);
  }, [loadData]);

  const discordCommunities = useMemo(
    () => communities.filter((c) => c.platform === "discord"),
    [communities]
  );

  const filteredChannelsForCreate = useMemo(() => {
    if (!communityId) return channels;
    return channels.filter((ch) => ch.community_id === communityId);
  }, [channels, communityId]);

  const filteredChannelsForButton = useMemo(() => {
    const cid = btnCommunityId || discordCommunities[0]?.id;
    if (!cid) return [];
    return channels.filter((ch) => ch.community_id === cid);
  }, [channels, btnCommunityId, discordCommunities]);

  function openTemplate(
    tpl:
      | "welcome"
      | "anti_link"
      | "anti_spam"
      | "telegram_captcha"
      | "discord_verify"
      | "discord_ticket"
  ) {
    if (tpl === "discord_verify") {
      setBtnKind("verify");
      setBtnCommunityId(discordCommunities[0]?.id ?? "");
      setBtnMessage("Clique em **Verificar agora** para liberar os canais!");
      setButtonModalOpen(true);
      return;
    }
    if (tpl === "discord_ticket") {
      setBtnKind("ticket");
      setBtnCommunityId(discordCommunities[0]?.id ?? "");
      setBtnMessage(
        "Precisa de ajuda? Clique em **Abrir ticket** para falar com a equipe."
      );
      setButtonModalOpen(true);
      return;
    }

    setCommunityId("");
    setAlsoDeleteMessage(false);
    if (tpl === "welcome") {
      setName("Boas-vindas para novos membros");
      setTriggerEvent("member.joined");
      setConditionKind("always");
      setActionType("send_message");
      setActionText("Olá {user}! Seja muito bem-vindo(a) à comunidade.");
    } else if (tpl === "anti_link") {
      setName("Bloqueio Anti-link");
      setTriggerEvent("message.created");
      setConditionKind("anti_link");
      setAllowedDomains("youtube.com, twitch.tv, instagram.com");
      setActionType("delete_message");
      setActionText("{user}, links externos não são permitidos aqui.");
      setAlsoDeleteMessage(true);
    } else if (tpl === "anti_spam") {
      setName("Proteção Anti-spam");
      setTriggerEvent("message.created");
      setConditionKind("anti_spam");
      setRepeatCount("4");
      setWindowSeconds("10");
      setActionType("mute");
      setActionDuration("10");
      setAlsoDeleteMessage(true);
    } else if (tpl === "telegram_captcha") {
      setName("Captcha 2 minutos (Telegram)");
      const tg = communities.find((c) => c.platform === "telegram");
      setCommunityId(tg?.id ?? "");
      setTriggerEvent("member.joined");
      setConditionKind("always");
      setActionType("telegram_captcha");
      setActionText(
        "Olá {user}! Clique no botão abaixo em até 2 minutos para liberar o envio de mensagens."
      );
    }
    setCreateOpen(true);
  }

  async function handleCreateAutomation(e: FormEvent) {
    e.preventDefault();
    setSaving(true);

    const conditions: Record<string, unknown> =
      conditionKind === "always"
        ? {}
        : conditionKind === "anti_link"
          ? {
              kind: "anti_link",
              allowed_domains: allowedDomains
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : conditionKind === "anti_spam"
            ? {
                kind: "anti_spam",
                repeat_count: Number(repeatCount) || 4,
                window_seconds: Number(windowSeconds) || 10,
              }
            : { kind: "contains_text", text: containsText };

    const actions: Array<Record<string, unknown>> = [];
    if (alsoDeleteMessage && actionType !== "delete_message") {
      actions.push({ type: "delete_message" });
    }

    if (actionType === "send_message") {
      actions.push({
        type: "send_message",
        channel_id: actionChannelId || undefined,
        text: actionText,
      });
    } else if (actionType === "delete_message") {
      actions.push({ type: "delete_message" });
      if (actionText.trim()) {
        actions.push({
          type: "send_message",
          channel_id: actionChannelId || undefined,
          text: actionText,
        });
      }
    } else if (actionType === "send_dm") {
      actions.push({
        type: "send_dm",
        text: actionText,
      });
    } else if (actionType === "mute") {
      actions.push({
        type: "mute",
        duration_minutes: Number(actionDuration) || 10,
      });
    } else if (actionType === "kick" || actionType === "ban") {
      actions.push({ type: actionType });
    } else if (actionType === "add_role" || actionType === "remove_role") {
      actions.push({ type: actionType, role_id: actionRoleId });
    } else if (actionType === "telegram_captcha") {
      actions.push({
        type: "telegram_captcha",
        text: actionText,
      });
    } else if (actionType === "call_webhook") {
      actions.push({ type: "call_webhook", url: actionWebhookUrl });
    }

    try {
      const res = await fetch("/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          communityId: communityId || null,
          name,
          triggerEvent,
          conditions,
          actions,
          enabled: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao criar automação.");
      toast({ type: "success", title: "Automação criada com sucesso!" });
      setCreateOpen(false);
      setName("");
      await loadData();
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

  async function toggleEnabled(row: AutomationRow) {
    try {
      const res = await fetch(`/api/automations/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !row.enabled }),
      });
      if (!res.ok) throw new Error("Falha ao atualizar status.");
      setAutomations((prev) =>
        prev.map((a) => (a.id === row.id ? { ...a, enabled: !row.enabled } : a))
      );
      toast({
        type: "success",
        title: row.enabled ? "Automação pausada" : "Automação ativada",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao atualizar",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function deleteAutomation(id: string) {
    try {
      const res = await fetch(`/api/automations/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Falha ao excluir automação.");
      setAutomations((prev) => prev.filter((a) => a.id !== id));
      toast({ type: "success", title: "Automação removida" });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao remover",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handlePublishButton(e: FormEvent) {
    e.preventDefault();
    const targetCommId = btnCommunityId || discordCommunities[0]?.id;
    const targetChanId = btnChannelId || filteredChannelsForButton[0]?.id;
    if (!targetCommId || !targetChanId) {
      toast({
        type: "error",
        title: "Selecione um servidor e canal do Discord",
      });
      return;
    }

    setSendingBtn(true);
    try {
      const res = await fetch("/api/automations/discord-button", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          communityId: targetCommId,
          channelId: targetChanId,
          kind: btnKind,
          roleId: btnKind === "verify" ? btnRoleId : undefined,
          messageText: btnMessage,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao publicar painel.");
      toast({
        type: "success",
        title: "Mensagem com botão publicada no Discord!",
      });
      setButtonModalOpen(false);
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao enviar botão",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSendingBtn(false);
    }
  }

  async function handleCreateAutoMod(e: FormEvent) {
    e.preventDefault();
    const targetCommId = amCommunityId || discordCommunities[0]?.id;
    if (!targetCommId) {
      toast({ type: "error", title: "Conecte um servidor Discord primeiro." });
      return;
    }
    setSavingAm(true);
    try {
      const res = await fetch("/api/automations/discord-automod", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          communityId: targetCommId,
          name: amName,
          mode: amMode,
          keywords: amKeywords
            .split(",")
            .map((k) => k.trim())
            .filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao criar regra AutoMod.");
      toast({
        type: "success",
        title: "Regra nativa criada no Discord AutoMod!",
      });
      setAutomodOpen(false);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro no Discord AutoMod",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingAm(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-72 rounded-2xl" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-32 rounded-3xl" />
          <Skeleton className="h-32 rounded-3xl" />
          <Skeleton className="h-32 rounded-3xl" />
        </div>
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="heading-page text-text-primary">Automações</h1>
          <p className="mt-1 text-base text-text-secondary">
            Regras automáticas de boas-vindas, proteção antispam, captcha e verificação para Discord e Telegram.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <HelpButton tutorialId="automations-setup" label="Como funciona?" />
          <ConfigTestButton
            targetType="automation"
            getPayload={() => ({
              automation: {
                name: automations[0]?.name ?? "Regra de exemplo",
                triggerEvent: automations[0]?.trigger_event ?? "message.created",
                conditions: automations[0]?.conditions ?? { block_links: true },
                actions: automations[0]?.actions ?? [{ type: "send_message", text: "Olá!" }],
                enabled: automations[0]?.enabled ?? true,
              },
            })}
          />
          <Link href={ROUTES.fluxos}>
            <Button
              variant="secondary"
              leftIcon={<GitBranch className="h-4 w-4" />}
            >
              Fluxos em etapas
            </Button>
          </Link>
          {discordCommunities.length > 0 && (
            <Button
              variant="secondary"
              leftIcon={<ShieldCheck className="h-4 w-4" />}
              onClick={() => {
                setAmCommunityId(discordCommunities[0]?.id ?? "");
                setAutomodOpen(true);
              }}
            >
              Discord AutoMod
            </Button>
          )}
          <Button
            data-tour="automations-new-btn"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => openTemplate("welcome")}
          >
            Nova regra
          </Button>
        </div>
      </div>

      {/* Templates rápidos */}
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-text-secondary">
          Templates prontos
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card
            interactive
            className="flex flex-col justify-between gap-3"
            onClick={() => openTemplate("welcome")}
          >
            <div className="flex items-start justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent-soft text-accent-soft-text">
                <MessageSquarePlus className="h-5 w-5" />
              </div>
              <Badge variant="primary">Discord + Telegram</Badge>
            </div>
            <div>
              <h3 className="text-base font-medium text-text-primary">
                Boas-vindas
              </h3>
              <p className="mt-1 text-xs text-text-secondary">
                Envia mensagem personalizada no canal sempre que um novo membro entrar.
              </p>
            </div>
          </Card>

          <Card
            interactive
            className="flex flex-col justify-between gap-3"
            onClick={() => openTemplate("anti_link")}
          >
            <div className="flex items-start justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-error-soft text-error">
                <Link2Off className="h-5 w-5" />
              </div>
              <Badge variant="error">Moderação</Badge>
            </div>
            <div>
              <h3 className="text-base font-medium text-text-primary">
                Anti-link com whitelist
              </h3>
              <p className="mt-1 text-xs text-text-secondary">
                Apaga links não autorizados mantendo YouTube, Twitch ou domínios permitidos.
              </p>
            </div>
          </Card>

          <Card
            interactive
            className="flex flex-col justify-between gap-3"
            onClick={() => openTemplate("anti_spam")}
          >
            <div className="flex items-start justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-warning-soft text-warning">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <Badge variant="warning">Proteção</Badge>
            </div>
            <div>
              <h3 className="text-base font-medium text-text-primary">
                Anti-spam automático
              </h3>
              <p className="mt-1 text-xs text-text-secondary">
                Silencia quem repetir a mesma mensagem várias vezes em poucos segundos.
              </p>
            </div>
          </Card>

          <Card
            interactive
            className="flex flex-col justify-between gap-3"
            onClick={() => openTemplate("telegram_captcha")}
          >
            <div className="flex items-start justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-telegram-soft text-telegram">
                <Bot className="h-5 w-5" />
              </div>
              <PlatformBadge platform="telegram" />
            </div>
            <div>
              <h3 className="text-base font-medium text-text-primary">
                Captcha no Telegram
              </h3>
              <p className="mt-1 text-xs text-text-secondary">
                Restringe recém-chegados por 2 min até clicarem em “Sou humano”.
              </p>
            </div>
          </Card>

          <Card
            interactive
            className="flex flex-col justify-between gap-3"
            onClick={() => openTemplate("discord_verify")}
          >
            <div className="flex items-start justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-success-soft text-success">
                <Sparkles className="h-5 w-5" />
              </div>
              <PlatformBadge platform="discord" />
            </div>
            <div>
              <h3 className="text-base font-medium text-text-primary">
                Botão de Verificação
              </h3>
              <p className="mt-1 text-xs text-text-secondary">
                Publica um botão no Discord que entrega o cargo de membro verificado.
              </p>
            </div>
          </Card>

          <Card
            interactive
            className="flex flex-col justify-between gap-3"
            onClick={() => openTemplate("discord_ticket")}
          >
            <div className="flex items-start justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-secondary text-text-primary">
                <Ticket className="h-5 w-5" />
              </div>
              <PlatformBadge platform="discord" />
            </div>
            <div>
              <h3 className="text-base font-medium text-text-primary">
                Painel Abrir Ticket
              </h3>
              <p className="mt-1 text-xs text-text-secondary">
                Envia botão no Discord para membros abrirem canais privados de atendimento.
              </p>
            </div>
          </Card>
        </div>
      </section>

      {/* Regras configuradas */}
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-text-secondary">
          Regras ativas e pausadas ({automations.length})
        </h2>
        {automations.length === 0 ? (
          <EmptyState
            icon={<Zap className="h-6 w-6" />}
            title="Nenhuma automação criada"
            description="Escolha um template pronto acima ou crie uma regra personalizada no formato Quando → Se → Então."
            action={
              <Button onClick={() => setCreateOpen(true)}>
                Criar primeira regra
              </Button>
            }
          />
        ) : (
          <div className="grid gap-3">
            {automations.map((auto) => {
              const comm = communities.find((c) => c.id === auto.community_id);
              return (
                <Card
                  key={auto.id}
                  className="flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-medium text-text-primary">
                        {auto.name}
                      </span>
                      <Badge variant={auto.enabled ? "success" : "neutral"}>
                        {auto.enabled ? "Ativa" : "Pausada"}
                      </Badge>
                      {comm ? (
                        <PlatformBadge platform={comm.platform} />
                      ) : (
                        <Badge>Todas as comunidades</Badge>
                      )}
                    </div>
                    <p className="text-xs text-text-secondary">
                      Quando:{" "}
                      <strong className="font-medium text-text-primary">
                        {TRIGGER_LABELS[auto.trigger_event] ?? auto.trigger_event}
                      </strong>{" "}
                      → Ações:{" "}
                      {(auto.actions ?? [])
                        .map((a) => getAutomationActionLabel(a.type))
                        .join(", ")}{" "}
                      · {auto.runs_count} execuções
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void toggleEnabled(auto)}
                    >
                      {auto.enabled ? "Pausar" : "Ativar"}
                    </Button>
                    <IconButton
                      size="sm"
                      label="Excluir automação"
                      onClick={() => void deleteAutomation(auto.id)}
                    >
                      <Trash2 className="h-4 w-4 text-error" />
                    </IconButton>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Logs recentes */}
      {logs.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium text-text-secondary">
            Execuções recentes
          </h2>
          <Card padding="none" className="divide-y divide-border-default">
            {logs.slice(0, 10).map((log) => (
              <div
                key={log.id}
                className="flex items-center justify-between gap-4 px-5 py-3 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <span className="h-2 w-2 rounded-full bg-success" />
                  <span className="font-medium text-text-primary">
                    {String(log.payload.name ?? "Automação executada")}
                  </span>
                  <span className="text-text-secondary">
                    ({String(log.payload.platform ?? "sistema")})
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

      {/* Modal Nova Regra */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Criar automação (Quando → Se → Então)"
        size="lg"
      >
        <form onSubmit={handleCreateAutomation} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                Nome da regra
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Boas-vindas VIP"
                required
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                Comunidade
              </label>
              <select
                value={communityId}
                onChange={(e) => setCommunityId(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="">Todas do workspace</option>
                {communities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.platform})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                1. Quando acontecer
              </label>
              <select
                value={triggerEvent}
                onChange={(e) => setTriggerEvent(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="member.joined">Membro entrar</option>
                <option value="message.created">Mensagem recebida</option>
                <option value="member.left">Membro sair</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                2. Condição (Se)
              </label>
              <select
                value={conditionKind}
                onChange={(e) => setConditionKind(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="always">Sempre executar</option>
                <option value="anti_link">Contém link não permitido</option>
                <option value="anti_spam">Repetição rápida (Anti-spam)</option>
                <option value="contains_text">Contém palavra/frase</option>
              </select>
            </div>
          </div>

          {conditionKind === "anti_link" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                Domínios permitidos (separados por vírgula)
              </label>
              <Input
                value={allowedDomains}
                onChange={(e) => setAllowedDomains(e.target.value)}
                placeholder="youtube.com, twitch.tv"
              />
            </div>
          )}

          {conditionKind === "anti_spam" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                  Mensagens repetidas
                </label>
                <Input
                  type="number"
                  min={2}
                  max={20}
                  value={repeatCount}
                  onChange={(e) => setRepeatCount(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                  Janela (segundos)
                </label>
                <Input
                  type="number"
                  min={3}
                  max={120}
                  value={windowSeconds}
                  onChange={(e) => setWindowSeconds(e.target.value)}
                />
              </div>
            </div>
          )}

          {conditionKind === "contains_text" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                Texto a detectar
              </label>
              <Input
                value={containsText}
                onChange={(e) => setContainsText(e.target.value)}
                placeholder="Ex.: comprar conta"
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              3. Então executar
            </label>
            <select
              value={actionType}
              onChange={(e) =>
                setActionType(e.target.value as ReactiveAutomationActionType)
              }
              className={SELECT_CLASS}
            >
              {REACTIVE_AUTOMATION_ACTION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {ACTION_LABELS[t]}
                </option>
              ))}
            </select>
          </div>

          {(actionType === "send_message" ||
            actionType === "send_dm" ||
            actionType === "delete_message" ||
            actionType === "telegram_captcha") && (
            <div className="space-y-3">
              {actionType !== "telegram_captcha" && actionType !== "send_dm" && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                    Canal de destino (opcional, padrão usa o mesmo canal do evento)
                  </label>
                  <select
                    value={actionChannelId}
                    onChange={(e) => setActionChannelId(e.target.value)}
                    className={SELECT_CLASS}
                  >
                    <option value="">Mesmo canal do evento</option>
                    {filteredChannelsForCreate.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        #{ch.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                  Texto da mensagem (use {"{user}"} para mencionar o membro)
                </label>
                <Textarea
                  rows={3}
                  value={actionText}
                  onChange={(e) => setActionText(e.target.value)}
                />
              </div>
            </div>
          )}

          {actionType === "mute" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                Duração do silenciamento (minutos)
              </label>
              <Input
                type="number"
                min={1}
                max={1440}
                value={actionDuration}
                onChange={(e) => setActionDuration(e.target.value)}
              />
            </div>
          )}

          {(actionType === "add_role" || actionType === "remove_role") && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                ID do Cargo no Discord
              </label>
              <Input
                value={actionRoleId}
                onChange={(e) => setActionRoleId(e.target.value)}
                placeholder="Ex.: 123456789012345678"
                required
              />
            </div>
          )}

          {actionType === "call_webhook" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                URL do Webhook
              </label>
              <Input
                type="url"
                value={actionWebhookUrl}
                onChange={(e) => setActionWebhookUrl(e.target.value)}
                placeholder="https://..."
                required
              />
            </div>
          )}

          {triggerEvent === "message.created" &&
            actionType !== "delete_message" && (
              <label className="flex items-center gap-2 text-xs text-text-primary">
                <input
                  type="checkbox"
                  checked={alsoDeleteMessage}
                  onChange={(e) => setAlsoDeleteMessage(e.target.checked)}
                  className="h-4 w-4 rounded accent-accent"
                />
                Também apagar a mensagem que disparou a regra
              </label>
            )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" loading={saving}>
              Salvar regra
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Botão Discord (Verificação ou Ticket) */}
      <Modal
        open={buttonModalOpen}
        onClose={() => setButtonModalOpen(false)}
        title={
          btnKind === "verify"
            ? "Publicar botão de Verificação no Discord"
            : "Publicar botão de Abrir Ticket no Discord"
        }
      >
        <form onSubmit={handlePublishButton} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Servidor Discord
            </label>
            <select
              value={btnCommunityId}
              onChange={(e) => {
                setBtnCommunityId(e.target.value);
                setBtnChannelId("");
              }}
              className={SELECT_CLASS}
              required
            >
              {discordCommunities.length === 0 && (
                <option value="">Nenhum Discord conectado</option>
              )}
              {discordCommunities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Canal de publicação
            </label>
            <select
              value={btnChannelId || filteredChannelsForButton[0]?.id || ""}
              onChange={(e) => setBtnChannelId(e.target.value)}
              className={SELECT_CLASS}
              required
            >
              {filteredChannelsForButton.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  #{ch.name}
                </option>
              ))}
            </select>
          </div>

          {btnKind === "verify" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                ID do cargo liberado ao clicar
              </label>
              <Input
                value={btnRoleId}
                onChange={(e) => setBtnRoleId(e.target.value)}
                placeholder="Ex.: 123456789012345678"
                required
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Texto do painel
            </label>
            <Textarea
              rows={3}
              value={btnMessage}
              onChange={(e) => setBtnMessage(e.target.value)}
              required
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setButtonModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" loading={sendingBtn}>
              Publicar no canal
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal AutoMod nativo Discord */}
      <Modal
        open={automodOpen}
        onClose={() => setAutomodOpen(false)}
        title="Criar regra nativa no Discord AutoMod"
      >
        <form onSubmit={handleCreateAutoMod} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Servidor Discord
            </label>
            <select
              value={amCommunityId}
              onChange={(e) => setAmCommunityId(e.target.value)}
              className={SELECT_CLASS}
            >
              {discordCommunities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Nome da regra no Discord
            </label>
            <Input
              value={amName}
              onChange={(e) => setAmName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Tipo de filtro nativo
            </label>
            <select
              value={amMode}
              onChange={(e) => setAmMode(e.target.value as "keywords" | "spam")}
              className={SELECT_CLASS}
            >
              <option value="keywords">Palavras proibidas</option>
              <option value="spam">Suspeita de spam (Discord ML)</option>
            </select>
          </div>
          {amMode === "keywords" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">
                Palavras bloqueadas (separadas por vírgula)
              </label>
              <Textarea
                rows={2}
                value={amKeywords}
                onChange={(e) => setAmKeywords(e.target.value)}
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAutomodOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" loading={savingAm}>
              Criar no Discord
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
