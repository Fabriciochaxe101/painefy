"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Edit3,
  Eye,
  Play,
  Plus,
  RotateCw,
  ShieldAlert,
  Trash2,
  Webhook,
} from "lucide-react";
import { APP_EVENT_TYPES, type AppEventType } from "@/lib/events/constants";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import type { Platform } from "@/lib/config";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Textarea } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { HelpButton } from "@/components/help/HelpButton";
import { ConfigTestButton } from "@/components/help/ConfigTestButton";

interface EndpointRow {
  id: string;
  url: string;
  event_types: AppEventType[];
  enabled: boolean;
  description: string;
  has_secret?: boolean;
  created_at: string;
}

interface DeliveryRow {
  id: string;
  endpoint_id: string;
  event_id: string;
  status: "pending" | "success" | "failed";
  attempts: number;
  response_status: number | null;
  response_ms: number | null;
  last_error: string | null;
  created_at: string;
  events:
    | { id: string; type: string; payload: Record<string, unknown> }
    | Array<{ id: string; type: string; payload: Record<string, unknown> }>
    | null;
}

interface InboundHookRow {
  id: string;
  name: string;
  token_prefix: string;
  action: Record<string, unknown>;
  enabled: boolean;
  calls_count: number;
  last_called_at: string | null;
  created_at: string;
}

interface InboundHookLogRow {
  id: string;
  hook_id: string;
  status: "success" | "failed";
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
}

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

type InboundActionType =
  | "send_message"
  | "add_role"
  | "remove_role"
  | "create_invite_link"
  | "emit_event";

export function WebhooksClient() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<"outbound" | "inbound">(
    "outbound"
  );

  // Outbound state
  const [endpoints, setEndpoints] = useState<EndpointRow[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [loadingOut, setLoadingOut] = useState(true);
  const [epModalOpen, setEpModalOpen] = useState(false);
  const [editingEp, setEditingEp] = useState<EndpointRow | null>(null);
  const [epUrl, setEpUrl] = useState("");
  const [epDesc, setEpDesc] = useState("");
  const [epEvents, setEpEvents] = useState<AppEventType[]>([
    "message.created",
    "member.joined",
  ]);
  const [epEnabled, setEpEnabled] = useState(true);
  const [savingEp, setSavingEp] = useState(false);
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [testingEpId, setTestingEpId] = useState<string | null>(null);
  const [payloadPreview, setPayloadPreview] = useState<Record<
    string,
    unknown
  > | null>(null);

  // Inbound state
  const [hooks, setHooks] = useState<InboundHookRow[]>([]);
  const [hookLogs, setHookLogs] = useState<InboundHookLogRow[]>([]);
  const [communities, setCommunities] = useState<CommunityOption[]>([]);
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [loadingIn, setLoadingIn] = useState(true);
  const [hookModalOpen, setHookModalOpen] = useState(false);
  const [hookName, setHookName] = useState("");
  const [hookActionType, setHookActionType] =
    useState<InboundActionType>("send_message");
  const [hookCommId, setHookCommId] = useState("");
  const [hookChannelId, setHookChannelId] = useState("");
  const [hookTemplate, setHookTemplate] = useState(
    "Nova atualização de {{nome}}!"
  );
  const [hookRoleId, setHookRoleId] = useState("");
  const [hookExtUserTpl, setHookExtUserTpl] = useState("{{discord_id}}");
  const [hookEventType, setHookEventType] =
    useState<AppEventType>("message.created");
  const [savingHook, setSavingHook] = useState(false);
  const [createdHookInfo, setCreatedHookInfo] = useState<{
    id: string;
    token: string;
  } | null>(null);

  const [testHookTarget, setTestHookTarget] = useState<InboundHookRow | null>(
    null
  );
  const [testHookJson, setTestHookJson] = useState(
    '{\n  "nome": "Lucas",\n  "valor": "R$ 49,90"\n}'
  );
  const [runningHookTest, setRunningHookTest] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadOutbound = useCallback(async (swr = false) => {
    const cacheKey = "webhooks_outbound";
    if (swr) {
      const hit = readPanelCache<{
        endpoints?: EndpointRow[];
        deliveries?: DeliveryRow[];
      }>(cacheKey, 45_000);
      if (hit) {
        setEndpoints(hit.data.endpoints ?? []);
        setDeliveries(hit.data.deliveries ?? []);
        setLoadingOut(false);
        if (hit.isFresh) return;
      } else {
        setLoadingOut(true);
      }
    } else {
      setLoadingOut(true);
    }
    try {
      const res = await fetch("/api/webhooks", { cache: "no-store" });
      const data = (await res.json()) as {
        endpoints?: EndpointRow[];
        deliveries?: DeliveryRow[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro ao carregar webhooks.");
      setEndpoints(data.endpoints ?? []);
      setDeliveries(data.deliveries ?? []);
      writePanelCache(cacheKey, data);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao carregar webhooks",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoadingOut(false);
    }
  }, [toast]);

  const loadInbound = useCallback(async (swr = false) => {
    const cacheKey = "webhooks_inbound";
    if (swr) {
      const hit = readPanelCache<{
        hooks?: InboundHookRow[];
        logs?: InboundHookLogRow[];
        communities?: CommunityOption[];
        channels?: ChannelOption[];
      }>(cacheKey, 45_000);
      if (hit) {
        setHooks(hit.data.hooks ?? []);
        setHookLogs(hit.data.logs ?? []);
        const comms = hit.data.communities ?? [];
        const chs = hit.data.channels ?? [];
        setCommunities(comms);
        setChannels(chs);
        if (comms.length > 0 && !hookCommId) {
          setHookCommId(comms[0].id);
          const firstCh = chs.find((c) => c.community_id === comms[0].id);
          if (firstCh) setHookChannelId(firstCh.id);
        }
        setLoadingIn(false);
        if (hit.isFresh) return;
      } else {
        setLoadingIn(true);
      }
    } else {
      setLoadingIn(true);
    }
    try {
      const res = await fetch("/api/inbound-hooks", { cache: "no-store" });
      const data = (await res.json()) as {
        hooks?: InboundHookRow[];
        logs?: InboundHookLogRow[];
        communities?: CommunityOption[];
        channels?: ChannelOption[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro ao carregar hooks.");
      setHooks(data.hooks ?? []);
      setHookLogs(data.logs ?? []);
      writePanelCache(cacheKey, data);
      const comms = data.communities ?? [];
      const chs = data.channels ?? [];
      setCommunities(comms);
      setChannels(chs);
      if (comms.length > 0 && !hookCommId) {
        setHookCommId(comms[0].id);
        const firstCh = chs.find((c) => c.community_id === comms[0].id);
        if (firstCh) setHookChannelId(firstCh.id);
      }
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao carregar hooks de entrada",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoadingIn(false);
    }
  }, [hookCommId, toast]);

  useEffect(() => {
    void loadOutbound(true);
    void loadInbound(true);
  }, [loadOutbound, loadInbound]);

  function openCreateEndpoint() {
    setEditingEp(null);
    setEpUrl("");
    setEpDesc("");
    setEpEvents(["message.created", "member.joined"]);
    setEpEnabled(true);
    setEpModalOpen(true);
  }

  function openEditEndpoint(ep: EndpointRow) {
    setEditingEp(ep);
    setEpUrl(ep.url);
    setEpDesc(ep.description);
    setEpEvents(ep.event_types);
    setEpEnabled(ep.enabled);
    setEpModalOpen(true);
  }

  function toggleEvent(ev: AppEventType) {
    setEpEvents((prev) =>
      prev.includes(ev) ? prev.filter((e) => e !== ev) : [...prev, ev]
    );
  }

  async function handleSaveEndpoint(e: FormEvent) {
    e.preventDefault();
    if (epEvents.length === 0) {
      toast({ type: "error", title: "Selecione pelo menos um evento" });
      return;
    }

    try {
      setSavingEp(true);
      const url = editingEp
        ? `/api/webhooks/${editingEp.id}`
        : "/api/webhooks";
      const method = editingEp ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: epUrl,
          description: epDesc,
          eventTypes: epEvents,
          enabled: epEnabled,
        }),
      });
      const data = (await res.json()) as {
        secret?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro ao salvar endpoint.");

      setEpModalOpen(false);
      if (data.secret) {
        setCreatedSecret(data.secret);
      } else {
        toast({ type: "success", title: "Webhook atualizado" });
      }
      await loadOutbound();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao salvar webhook",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingEp(false);
    }
  }

  async function handleToggleEndpoint(ep: EndpointRow) {
    const res = await fetch(`/api/webhooks/${ep.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !ep.enabled }),
    });
    if (res.ok) {
      setEndpoints((prev) =>
        prev.map((x) => (x.id === ep.id ? { ...x, enabled: !x.enabled } : x))
      );
    }
  }

  async function handleDeleteEndpoint(epId: string) {
    const res = await fetch(`/api/webhooks/${epId}`, { method: "DELETE" });
    if (res.ok) {
      toast({ type: "success", title: "Webhook removido" });
      await loadOutbound();
    }
  }

  async function handleTestEndpoint(epId: string) {
    try {
      setTestingEpId(epId);
      const res = await fetch(`/api/webhooks/${epId}/test`, { method: "POST" });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Falha no envio de teste.");

      toast({
        type: "success",
        title: "Evento de teste entregue",
        description: "O destino respondeu com sucesso (2xx).",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Teste de webhook falhou",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setTestingEpId(null);
      await loadOutbound();
    }
  }

  async function handleRetryDelivery(deliveryId: string) {
    const res = await fetch(`/api/webhooks/deliveries/${deliveryId}/retry`, {
      method: "POST",
    });
    if (res.ok) {
      toast({
        type: "success",
        title: "Reenvio agendado",
        description: "O worker tentará entregar novamente em instantes.",
      });
      await loadOutbound();
    } else {
      toast({ type: "error", title: "Não foi possível reagendar" });
    }
  }

  async function handleCreateHook(e: FormEvent) {
    e.preventDefault();

    let action: Record<string, unknown>;
    if (hookActionType === "send_message") {
      action = {
        type: "send_message",
        community_id: hookCommId,
        channel_id: hookChannelId,
        text_template: hookTemplate,
      };
    } else if (hookActionType === "add_role" || hookActionType === "remove_role") {
      action = {
        type: hookActionType,
        community_id: hookCommId,
        external_user_id_template: hookExtUserTpl,
        role_id: hookRoleId,
      };
    } else if (hookActionType === "create_invite_link") {
      action = {
        type: "create_invite_link",
        community_id: hookCommId,
        ...(hookChannelId ? { channel_id: hookChannelId } : {}),
      };
    } else {
      action = {
        type: "emit_event",
        event_type: hookEventType,
        ...(hookCommId ? { community_id: hookCommId } : {}),
      };
    }

    try {
      setSavingHook(true);
      const res = await fetch("/api/inbound-hooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: hookName,
          action,
          enabled: true,
        }),
      });
      const data = (await res.json()) as {
        hook?: InboundHookRow;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.hook || !data.token) {
        throw new Error(data.error || "Erro ao criar hook.");
      }

      setHookModalOpen(false);
      setHookName("");
      setCreatedHookInfo({ id: data.hook.id, token: data.token });
      await loadInbound();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao criar hook",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingHook(false);
    }
  }

  async function handleToggleHook(hook: InboundHookRow) {
    const res = await fetch(`/api/inbound-hooks/${hook.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !hook.enabled }),
    });
    if (res.ok) {
      setHooks((prev) =>
        prev.map((h) => (h.id === hook.id ? { ...h, enabled: !h.enabled } : h))
      );
    }
  }

  async function handleDeleteHook(hookId: string) {
    const res = await fetch(`/api/inbound-hooks/${hookId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      toast({ type: "success", title: "Hook removido" });
      await loadInbound();
    }
  }

  async function handleRunHookTest(e: FormEvent) {
    e.preventDefault();
    if (!testHookTarget) return;

    let payloadObj: Record<string, unknown>;
    try {
      payloadObj = JSON.parse(testHookJson) as Record<string, unknown>;
    } catch {
      toast({ type: "error", title: "JSON de teste inválido" });
      return;
    }

    try {
      setRunningHookTest(true);
      const res = await fetch(`/api/inbound-hooks/${testHookTarget.id}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload: payloadObj }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Falha ao testar hook.");

      toast({
        type: "success",
        title: "Hook executado com sucesso",
      });
      setTestHookTarget(null);
      await loadInbound();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro no teste do hook",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setRunningHookTest(false);
    }
  }

  async function copyText(id: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast({ type: "success", title: "Copiado para a área de transferência" });
    setTimeout(() => setCopiedId(null), 2000);
  }

  const endpointById = new Map(endpoints.map((e) => [e.id, e]));
  const hookById = new Map(hooks.map((h) => [h.id, h]));
  const filteredChannels = channels.filter((c) => c.community_id === hookCommId);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://seu-site";

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8">
      <div
        className="flex flex-wrap items-end justify-between gap-4"
        data-tour="webhooks-header"
      >
        <div>
          <h1 className="heading-page text-text-primary">Webhooks e Hooks</h1>
          <p className="mt-2 text-base text-text-secondary">
            Receba eventos em tempo real no seu sistema ou dispare ações no
            painel por URL.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <HelpButton tutorialId="integrations-webhooks" label="Como configurar?" />
          <ConfigTestButton
            targetType="webhook"
            allowRealTest={false}
            getPayload={() => ({
              webhook: {
                url: endpoints[0]?.url ?? "",
                eventTypes: endpoints[0]?.event_types ?? [],
                enabled: endpoints[0]?.enabled ?? true,
              },
            })}
          />
          {activeTab === "outbound" ? (
            <Button
              variant="primary"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={openCreateEndpoint}
            >
              Novo webhook de saída
            </Button>
          ) : (
            <Button
              variant="primary"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => setHookModalOpen(true)}
            >
              Novo hook de entrada
            </Button>
          )}
        </div>
      </div>

      <SettingsNav />

      {/* Alternador Saída / Entrada */}
      <div className="inline-flex w-fit rounded-full border border-border-default bg-primary p-1">
        <button
          type="button"
          onClick={() => setActiveTab("outbound")}
          className={cn(
            "inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-medium transition-colors cursor-pointer",
            activeTab === "outbound"
              ? "bg-accent text-text-on-dark"
              : "text-text-secondary hover:text-text-primary"
          )}
        >
          <ArrowUpRight className="h-4 w-4" />
          Webhooks de saída
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("inbound")}
          className={cn(
            "inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-medium transition-colors cursor-pointer",
            activeTab === "inbound"
              ? "bg-accent text-text-on-dark"
              : "text-text-secondary hover:text-text-primary"
          )}
        >
          <ArrowDownLeft className="h-4 w-4" />
          Hooks de entrada
        </button>
      </div>

      {activeTab === "outbound" ? (
        <div className="space-y-8">
          {loadingOut ? (
            <Card padding="lg" className="space-y-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </Card>
          ) : endpoints.length === 0 ? (
            <Card padding="lg">
              <EmptyState
                icon={<Webhook className="h-6 w-6" />}
                title="Nenhum webhook de saída cadastrado"
                description="Cadastre uma URL HTTPS para ser notificado sempre que ocorrerem mensagens, entradas de membros, comandos ou moderação."
                action={
                  <Button
                    variant="primary"
                    leftIcon={<Plus className="h-4 w-4" />}
                    onClick={openCreateEndpoint}
                  >
                    Criar primeiro webhook
                  </Button>
                }
              />
            </Card>
          ) : (
            <div className="grid gap-4">
              {endpoints.map((ep) => (
                <Card key={ep.id} padding="md">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="break-all text-sm font-mono font-medium text-text-primary">
                          {ep.url}
                        </code>
                        <Badge variant={ep.enabled ? "success" : "neutral"}>
                          {ep.enabled ? "Ativo" : "Pausado"}
                        </Badge>
                        {ep.has_secret !== false && (
                          <Badge variant="neutral">segredo configurado</Badge>
                        )}
                      </div>

                      {ep.description && (
                        <p className="text-sm text-text-secondary">
                          {ep.description}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-1.5">
                        {ep.event_types.map((ev) => (
                          <Badge key={ev} variant="primary">
                            {ev}
                          </Badge>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={testingEpId === ep.id}
                        leftIcon={<Play className="h-3.5 w-3.5" />}
                        onClick={() => void handleTestEndpoint(ep.id)}
                      >
                        Enviar evento de teste
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleToggleEndpoint(ep)}
                      >
                        {ep.enabled ? "Pausar" : "Ativar"}
                      </Button>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        label="Editar webhook"
                        onClick={() => openEditEndpoint(ep)}
                      >
                        <Edit3 className="h-4 w-4" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        label="Excluir webhook"
                        onClick={() => void handleDeleteEndpoint(ep.id)}
                        className="hover:bg-error-soft hover:text-error"
                      >
                        <Trash2 className="h-4 w-4" />
                      </IconButton>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}

          {/* Log de entregas */}
          <div className="space-y-4">
            <h2 className="heading-section text-text-primary">
              Log de entregas
            </h2>

            {deliveries.length === 0 ? (
              <Card padding="md">
                <p className="text-center text-sm text-text-secondary py-6">
                  Nenhuma entrega registrada ainda. Envie um evento de teste
                  acima para validar a assinatura HMAC.
                </p>
              </Card>
            ) : (
              <Card padding="none" className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="h-[52px] border-b border-border-default bg-surface text-xs font-medium uppercase tracking-wider text-text-secondary">
                        <th className="px-6">Evento / Endpoint</th>
                        <th className="px-6">Status</th>
                        <th className="px-6">Tentativas</th>
                        <th className="px-6">Resposta</th>
                        <th className="px-6 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-default">
                      {deliveries.map((del) => {
                        const ev = Array.isArray(del.events)
                          ? del.events[0]
                          : del.events;
                        const ep = endpointById.get(del.endpoint_id);

                        return (
                          <tr key={del.id} className="h-[60px]">
                            <td className="px-6 py-3">
                              <p className="font-mono text-xs font-medium text-text-primary">
                                {ev?.type ?? "evento"}
                              </p>
                              <p className="truncate max-w-xs text-xs text-text-secondary">
                                {ep?.url ?? del.endpoint_id}
                              </p>
                              {del.last_error && (
                                <p className="truncate max-w-xs text-xs text-error">
                                  {del.last_error}
                                </p>
                              )}
                            </td>
                            <td className="px-6 py-3">
                              <Badge
                                variant={
                                  del.status === "success"
                                    ? "success"
                                    : del.status === "failed"
                                      ? "error"
                                      : "warning"
                                }
                              >
                                {del.status === "success"
                                  ? "Entregue"
                                  : del.status === "failed"
                                    ? "Falhou"
                                    : "Pendente"}
                              </Badge>
                            </td>
                            <td className="px-6 py-3 text-sm text-text-secondary">
                              {del.attempts}/6
                            </td>
                            <td className="px-6 py-3 text-xs text-text-secondary">
                              {del.response_status
                                ? `HTTP ${del.response_status}`
                                : "—"}{" "}
                              {del.response_ms !== null &&
                                `(${del.response_ms} ms)`}
                            </td>
                            <td className="px-6 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {ev?.payload && (
                                  <IconButton
                                    size="sm"
                                    variant="ghost"
                                    label="Ver payload"
                                    onClick={() =>
                                      setPayloadPreview(ev.payload)
                                    }
                                  >
                                    <Eye className="h-4 w-4" />
                                  </IconButton>
                                )}
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  leftIcon={<RotateCw className="h-3.5 w-3.5" />}
                                  onClick={() => void handleRetryDelivery(del.id)}
                                  className="h-9 px-3 text-xs"
                                >
                                  Reenviar
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {loadingIn ? (
            <Card padding="lg" className="space-y-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </Card>
          ) : hooks.length === 0 ? (
            <Card padding="lg">
              <EmptyState
                icon={<ArrowDownLeft className="h-6 w-6" />}
                title="Nenhum hook de entrada criado"
                description="Receba chamadas POST externas (ex.: N8N, Zapier, checkout) para enviar mensagens, dar cargos ou gerar convites."
                action={
                  <Button
                    variant="primary"
                    leftIcon={<Plus className="h-4 w-4" />}
                    onClick={() => setHookModalOpen(true)}
                  >
                    Criar primeiro hook
                  </Button>
                }
              />
            </Card>
          ) : (
            <div className="grid gap-4">
              {hooks.map((hook) => {
                const hookUrl = `${origin}/api/hooks/${hook.id}`;
                const actionType = String(hook.action?.type ?? "send_message");
                return (
                  <Card key={hook.id} padding="md">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-medium text-text-primary">
                            {hook.name}
                          </span>
                          <Badge variant="primary">{actionType}</Badge>
                          <Badge variant={hook.enabled ? "success" : "neutral"}>
                            {hook.enabled ? "Ativo" : "Pausado"}
                          </Badge>
                          <Badge variant="neutral">
                            {hook.calls_count} chamadas
                          </Badge>
                        </div>

                        <div className="flex items-center gap-2">
                          <code className="truncate rounded-xl bg-surface px-3 py-1.5 font-mono text-xs text-text-secondary">
                            POST {hookUrl}
                          </code>
                          <IconButton
                            size="sm"
                            variant="secondary"
                            label="Copiar URL"
                            onClick={() => void copyText(hook.id, hookUrl)}
                          >
                            {copiedId === hook.id ? (
                              <Check className="h-3.5 w-3.5 text-success" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </IconButton>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          leftIcon={<Play className="h-3.5 w-3.5" />}
                          onClick={() => setTestHookTarget(hook)}
                        >
                          Testar
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleToggleHook(hook)}
                        >
                          {hook.enabled ? "Pausar" : "Ativar"}
                        </Button>
                        <IconButton
                          size="sm"
                          variant="ghost"
                          label="Excluir hook"
                          onClick={() => void handleDeleteHook(hook.id)}
                          className="hover:bg-error-soft hover:text-error"
                        >
                          <Trash2 className="h-4 w-4" />
                        </IconButton>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Últimas chamadas */}
          <div className="space-y-4">
            <h2 className="heading-section text-text-primary">
              Últimas chamadas recebidas
            </h2>
            {hookLogs.length === 0 ? (
              <Card padding="md">
                <p className="py-6 text-center text-sm text-text-secondary">
                  Nenhuma chamada registrada ainda.
                </p>
              </Card>
            ) : (
              <Card padding="none" className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="h-[52px] border-b border-border-default bg-surface text-xs font-medium uppercase tracking-wider text-text-secondary">
                        <th className="px-6">Hook</th>
                        <th className="px-6">Status</th>
                        <th className="px-6">Quando</th>
                        <th className="px-6 text-right">Payload</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-default">
                      {hookLogs.map((log) => (
                        <tr key={log.id} className="h-[60px]">
                          <td className="px-6 py-3">
                            <p className="font-medium text-text-primary">
                              {hookById.get(log.hook_id)?.name ?? log.hook_id}
                            </p>
                            {log.error && (
                              <p className="truncate max-w-xs text-xs text-error">
                                {log.error}
                              </p>
                            )}
                          </td>
                          <td className="px-6 py-3">
                            <Badge
                              variant={
                                log.status === "success" ? "success" : "error"
                              }
                            >
                              {log.status === "success" ? "Sucesso" : "Falhou"}
                            </Badge>
                          </td>
                          <td className="px-6 py-3 text-xs text-text-secondary">
                            {new Date(log.created_at).toLocaleString("pt-BR")}
                          </td>
                          <td className="px-6 py-3 text-right">
                            <IconButton
                              size="sm"
                              variant="ghost"
                              label="Ver payload"
                              onClick={() => setPayloadPreview(log.payload)}
                            >
                              <Eye className="h-4 w-4" />
                            </IconButton>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* Modal criar/editar endpoint de saída */}
      <Modal
        open={epModalOpen}
        onClose={() => setEpModalOpen(false)}
        title={editingEp ? "Editar webhook de saída" : "Novo webhook de saída"}
        description="Apenas URLs HTTPS públicas (com proteção SSRF ativa)."
      >
        <form onSubmit={handleSaveEndpoint} className="flex flex-col gap-4">
          <Input
            label="URL de destino (HTTPS)"
            type="url"
            placeholder="https://webhook.site/..."
            value={epUrl}
            onChange={(e) => setEpUrl(e.target.value)}
            required
          />
          <Input
            label="Descrição (opcional)"
            placeholder="Ex.: Integração CRM ou N8N"
            value={epDesc}
            onChange={(e) => setEpDesc(e.target.value)}
          />

          <div className="space-y-2">
            <p className="text-sm font-medium text-text-primary">Eventos</p>
            <div className="grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2 pr-1">
              {APP_EVENT_TYPES.map((ev) => (
                <label
                  key={ev}
                  className="flex items-center gap-2 rounded-xl border border-border-default bg-surface px-3 py-2 text-xs font-mono text-text-primary cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={epEvents.includes(ev)}
                    onChange={() => toggleEvent(ev)}
                    className="h-4 w-4 accent-accent"
                  />
                  <span>{ev}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEpModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={savingEp}>
              {editingEp ? "Salvar alterações" : "Criar webhook"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal segredo do webhook (mostrado uma vez) */}
      <Modal
        open={Boolean(createdSecret)}
        onClose={() => setCreatedSecret(null)}
        title="Segredo de assinatura (HMAC)"
        description="Use este segredo para validar X-Signature (HMAC-SHA256 de X-Timestamp + '.' + corpo)."
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-2xl border border-warning/30 bg-warning-soft p-4 text-sm text-text-primary">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
            <span>Guarde agora: não exibiremos este segredo novamente.</span>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-border-default bg-surface p-3.5">
            <code className="flex-1 break-all font-mono text-xs text-text-primary">
              {createdSecret}
            </code>
            <IconButton
              size="sm"
              variant="secondary"
              label="Copiar segredo"
              onClick={() =>
                createdSecret && void copyText("wh-secret", createdSecret)
              }
            >
              {copiedId === "wh-secret" ? (
                <Check className="h-4 w-4 text-success" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </IconButton>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" onClick={() => setCreatedSecret(null)}>
              Fechar
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal criar hook de entrada */}
      <Modal
        open={hookModalOpen}
        onClose={() => setHookModalOpen(false)}
        title="Novo hook de entrada"
        description="Sistemas externos poderão disparar esta ação via POST autenticado."
      >
        <form onSubmit={handleCreateHook} className="flex flex-col gap-4">
          <Input
            label="Nome do hook"
            placeholder="Ex.: Aviso de nova venda"
            value={hookName}
            onChange={(e) => setHookName(e.target.value)}
            required
          />

          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium text-text-primary">
              Ação executada
            </label>
            <select
              value={hookActionType}
              onChange={(e) =>
                setHookActionType(e.target.value as InboundActionType)
              }
              className="h-[52px] rounded-2xl border border-border-default bg-surface px-4 text-sm text-text-primary focus:border-accent focus:outline-none"
            >
              <option value="send_message">Enviar mensagem no canal</option>
              <option value="add_role">Adicionar cargo (Discord)</option>
              <option value="remove_role">Remover cargo (Discord)</option>
              <option value="create_invite_link">Gerar link de convite</option>
              <option value="emit_event">Emitir evento no barramento</option>
            </select>
          </div>

          {hookActionType !== "emit_event" && (
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium text-text-primary">
                Comunidade
              </label>
              <select
                value={hookCommId}
                onChange={(e) => {
                  const id = e.target.value;
                  setHookCommId(id);
                  const firstCh = channels.find((c) => c.community_id === id);
                  setHookChannelId(firstCh?.id ?? "");
                }}
                className="h-[52px] rounded-2xl border border-border-default bg-surface px-4 text-sm text-text-primary focus:border-accent focus:outline-none"
                required
              >
                {communities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.platform})
                  </option>
                ))}
              </select>
            </div>
          )}

          {(hookActionType === "send_message" ||
            hookActionType === "create_invite_link") && (
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium text-text-primary">
                Canal
              </label>
              <select
                value={hookChannelId}
                onChange={(e) => setHookChannelId(e.target.value)}
                className="h-[52px] rounded-2xl border border-border-default bg-surface px-4 text-sm text-text-primary focus:border-accent focus:outline-none"
                required={hookActionType === "send_message"}
              >
                {filteredChannels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    #{ch.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {hookActionType === "send_message" && (
            <Textarea
              label="Texto com variáveis {{campo}}"
              placeholder="Ex.: Novo pedido de {{nome}} no valor de {{valor}}!"
              value={hookTemplate}
              onChange={(e) => setHookTemplate(e.target.value)}
              helperText="Use {{campo}} para interpolar qualquer campo do JSON recebido."
              required
            />
          )}

          {(hookActionType === "add_role" ||
            hookActionType === "remove_role") && (
            <>
              <Input
                label="ID do usuário Discord (ou template {{campo}})"
                value={hookExtUserTpl}
                onChange={(e) => setHookExtUserTpl(e.target.value)}
                required
              />
              <Input
                label="ID do cargo (Role ID)"
                value={hookRoleId}
                onChange={(e) => setHookRoleId(e.target.value)}
                required
              />
            </>
          )}

          {hookActionType === "emit_event" && (
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium text-text-primary">
                Tipo do evento
              </label>
              <select
                value={hookEventType}
                onChange={(e) =>
                  setHookEventType(e.target.value as AppEventType)
                }
                className="h-[52px] rounded-2xl border border-border-default bg-surface px-4 text-sm text-text-primary focus:border-accent focus:outline-none"
              >
                {APP_EVENT_TYPES.map((ev) => (
                  <option key={ev} value={ev}>
                    {ev}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setHookModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={savingHook}>
              Criar hook
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal URL + token do hook criado (mostrado uma vez) */}
      <Modal
        open={Boolean(createdHookInfo)}
        onClose={() => setCreatedHookInfo(null)}
        title="Hook de entrada criado"
        description="Copie o token agora, pois apenas o hash fica armazenado."
      >
        {createdHookInfo && (
          <div className="flex flex-col gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-text-secondary">
                URL + Token (Authorization: Bearer)
              </p>
              <pre className="overflow-x-auto rounded-2xl border border-border-default bg-surface p-3.5 font-mono text-xs text-text-primary">
{`curl -X POST "${origin}/api/hooks/${createdHookInfo.id}" \\
  -H "Authorization: Bearer ${createdHookInfo.token}" \\
  -H "Content-Type: application/json" \\
  -d '{"nome":"Lucas","valor":"R$ 49,90"}'`}
              </pre>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                leftIcon={<Copy className="h-4 w-4" />}
                onClick={() =>
                  void copyText(
                    "hook-curl",
                    `curl -X POST "${origin}/api/hooks/${createdHookInfo.id}" -H "Authorization: Bearer ${createdHookInfo.token}" -H "Content-Type: application/json" -d '{"nome":"Lucas"}'`
                  )
                }
              >
                Copiar curl
              </Button>
              <Button
                variant="primary"
                onClick={() => setCreatedHookInfo(null)}
              >
                Concluir
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal testar hook manualmente */}
      <Modal
        open={Boolean(testHookTarget)}
        onClose={() => setTestHookTarget(null)}
        title={`Testar "${testHookTarget?.name ?? ""}"`}
        description="Simule uma chamada JSON para testar o template e a ação."
      >
        <form onSubmit={handleRunHookTest} className="flex flex-col gap-4">
          <Textarea
            label="Payload JSON de teste"
            value={testHookJson}
            onChange={(e) => setTestHookJson(e.target.value)}
            className="font-mono text-xs"
          />
          <div className="flex justify-end gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setTestHookTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={runningHookTest}
            >
              Executar teste
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal visualizar payload */}
      <Modal
        open={Boolean(payloadPreview)}
        onClose={() => setPayloadPreview(null)}
        title="Payload do evento"
      >
        <pre className="max-h-96 overflow-auto rounded-2xl border border-border-default bg-surface p-4 font-mono text-xs text-text-primary">
          {JSON.stringify(payloadPreview, null, 2)}
        </pre>
      </Modal>
    </div>
  );
}
