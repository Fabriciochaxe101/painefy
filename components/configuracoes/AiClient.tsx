"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { Button, IconButton } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Textarea } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { ROUTES } from "@/lib/routes";
import {
  AI_PROVIDER_CATALOG,
  AI_PROVIDER_IDS,
  type AiProviderId,
} from "@/lib/ai/logic";
import type { WorkspaceAiConnectionSummary } from "@/lib/ai/provider";
import { HelpButton } from "@/components/help/HelpButton";
import { ConfigTestButton } from "@/components/help/ConfigTestButton";

interface AiSettingsRow {
  summary_enabled: boolean;
  spam_check_enabled: boolean;
  reply_suggest_enabled: boolean;
  faq_enabled: boolean;
  translate_enabled: boolean;
  faq_channel_id: string | null;
  monthly_limit_calls: number;
}

interface AiUsageRow {
  month_key: string;
  calls_count: number;
  input_tokens: number;
  output_tokens: number;
}

interface KnowledgeDocRow {
  id: string;
  title: string;
  content: string;
  enabled: boolean;
  updated_at: string;
}

interface ChannelOption {
  id: string;
  name: string;
  community_id: string;
}

interface CommunityOption {
  id: string;
  name: string;
  platform: string;
  ai_enabled: boolean;
}

export function AiClient() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [connection, setConnection] =
    useState<WorkspaceAiConnectionSummary | null>(null);
  const [canManageKey, setCanManageKey] = useState(false);
  const [settings, setSettings] = useState<AiSettingsRow | null>(null);
  const [usage, setUsage] = useState<AiUsageRow | null>(null);
  const [communities, setCommunities] = useState<CommunityOption[]>([]);
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [docs, setDocs] = useState<KnowledgeDocRow[]>([]);
  const [savingSettings, setSavingSettings] = useState(false);

  // Formulário da chave BYOK
  const [provider, setProvider] = useState<AiProviderId>("anthropic");
  const [model, setModel] = useState<string>(
    AI_PROVIDER_CATALOG.anthropic.defaultModel
  );
  const [customModelMode, setCustomModelMode] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [testingKey, setTestingKey] = useState(false);

  // Modal Novo Documento FAQ
  const [docModalOpen, setDocModalOpen] = useState(false);
  const [docTitle, setDocTitle] = useState("");
  const [docContent, setDocContent] = useState("");
  const [savingDoc, setSavingDoc] = useState(false);

  const loadAll = useCallback(async (swr = false) => {
    const cacheKey = "settings_ai";
    const applyAiPayload = (sData: Record<string, unknown>, dData: Record<string, unknown>) => {
      const conn = sData.connection as WorkspaceAiConnectionSummary;
      setConnection(conn);
      setCanManageKey(Boolean(sData.canManageKey));
      setSettings(sData.settings as AiSettingsRow);
      setUsage(sData.usage as AiUsageRow);
      setCommunities((sData.communities as CommunityOption[]) ?? []);
      setChannels((sData.channels as ChannelOption[]) ?? []);
      setDocs((dData.docs as KnowledgeDocRow[]) ?? []);

      if (conn) {
        setProvider(conn.provider);
        const suggested = AI_PROVIDER_CATALOG[conn.provider].suggestedModels;
        const resolvedModel =
          conn.model || AI_PROVIDER_CATALOG[conn.provider].defaultModel;
        setModel(resolvedModel);
        setCustomModelMode(!suggested.includes(resolvedModel));
      }
    };

    try {
      if (swr) {
        const hit = readPanelCache<{
          sData: Record<string, unknown>;
          dData: Record<string, unknown>;
        }>(cacheKey, 60_000);
        if (hit) {
          applyAiPayload(hit.data.sData, hit.data.dData);
          setLoading(false);
          if (hit.isFresh) return;
        }
      }
      const [settingsRes, docsRes] = await Promise.all([
        fetch("/api/ai/settings", { cache: "no-store" }),
        fetch("/api/ai/docs", { cache: "no-store" }),
      ]);
      const sData = await settingsRes.json();
      const dData = await docsRes.json();
      if (!settingsRes.ok) throw new Error(sData.error || "Falha ao carregar IA.");
      writePanelCache(cacheKey, { sData, dData });
      applyAiPayload(sData, dData);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao carregar configurações de IA",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  function handleProviderChange(nextProvider: AiProviderId) {
    setProvider(nextProvider);
    setModel(AI_PROVIDER_CATALOG[nextProvider].defaultModel);
    setCustomModelMode(false);
  }

  async function handleSaveKey(e: FormEvent) {
    e.preventDefault();
    if (!canManageKey) return;
    setSavingKey(true);
    try {
      const res = await fetch("/api/server-builder/ai-connection", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          model: model.trim() || AI_PROVIDER_CATALOG[provider].defaultModel,
          apiKey: apiKeyInput.trim() || undefined,
          enabled: true,
          testBeforeSave: Boolean(apiKeyInput.trim()),
        }),
      });
      const json = (await res.json()) as {
        connection?: WorkspaceAiConnectionSummary;
        error?: string;
      };
      if (!res.ok || !json.connection) {
        throw new Error(json.error || "Não foi possível salvar a chave de IA.");
      }
      setConnection(json.connection);
      setApiKeyInput("");
      toast({
        type: "success",
        title: "Chave de IA conectada!",
        description: `Provedor ${AI_PROVIDER_CATALOG[provider].label} validado e salvo.`,
      });
      await loadAll();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao salvar chave de IA",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingKey(false);
    }
  }

  async function handleTestKey() {
    if (!canManageKey) return;
    setTestingKey(true);
    try {
      const payload = apiKeyInput.trim()
        ? {
            provider,
            model: model.trim() || AI_PROVIDER_CATALOG[provider].defaultModel,
            apiKey: apiKeyInput.trim(),
          }
        : {};
      const res = await fetch("/api/server-builder/ai-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        connection?: WorkspaceAiConnectionSummary;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "A chave informada falhou no teste.");
      }
      if (json.connection) setConnection(json.connection);
      toast({
        type: "success",
        title: "Chave verificada com sucesso!",
        description: "Conexão autenticada diretamente no seu provedor.",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao testar chave",
        description: err instanceof Error ? err.message : undefined,
      });
      await loadAll();
    } finally {
      setTestingKey(false);
    }
  }

  async function handleRemoveKey() {
    if (!canManageKey) return;
    setSavingKey(true);
    try {
      const res = await fetch("/api/server-builder/ai-connection", {
        method: "DELETE",
      });
      const json = (await res.json()) as {
        connection?: WorkspaceAiConnectionSummary;
        error?: string;
      };
      if (!res.ok || !json.connection) {
        throw new Error(json.error || "Falha ao remover chave.");
      }
      setConnection(json.connection);
      setApiKeyInput("");
      toast({
        type: "success",
        title: "Chave removida",
        description: "Todos os recursos de IA foram desativados.",
      });
      await loadAll();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao remover chave",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingKey(false);
    }
  }

  async function savePatch(patch: Partial<AiSettingsRow>) {
    if (!settings) return;
    setSavingSettings(true);
    const prev = settings;
    setSettings({ ...settings, ...patch });
    try {
      const res = await fetch("/api/ai/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao salvar.");
      setSettings(data.settings);
      toast({ type: "success", title: "Preferência salva" });
    } catch (err) {
      setSettings(prev);
      toast({
        type: "error",
        title: "Não foi possível atualizar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleAddDoc(e: FormEvent) {
    e.preventDefault();
    setSavingDoc(true);
    try {
      const res = await fetch("/api/ai/docs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: docTitle,
          content: docContent,
          enabled: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao salvar documento.");
      toast({ type: "success", title: "Documento adicionado ao FAQ!" });
      setDocModalOpen(false);
      setDocTitle("");
      setDocContent("");
      await loadAll();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao salvar documento",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingDoc(false);
    }
  }

  async function toggleDoc(doc: KnowledgeDocRow) {
    try {
      const res = await fetch("/api/ai/docs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: doc.id, enabled: !doc.enabled }),
      });
      if (!res.ok) throw new Error("Falha ao atualizar documento.");
      setDocs((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, enabled: !doc.enabled } : d))
      );
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao atualizar documento",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function deleteDoc(id: string) {
    try {
      const res = await fetch(`/api/ai/docs?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Falha ao remover documento.");
      setDocs((prev) => prev.filter((d) => d.id !== id));
      toast({ type: "success", title: "Documento removido" });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao remover",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  if (loading || !settings) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-80 rounded-2xl" />
        <Skeleton className="h-44 rounded-3xl" />
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    );
  }

  const keyReady = Boolean(
    connection?.configured && connection.status === "conectada"
  );
  const providerMeta = AI_PROVIDER_CATALOG[provider];
  const pct = Math.min(
    100,
    Math.round(
      ((usage?.calls_count ?? 0) / Math.max(1, settings.monthly_limit_calls)) *
        100
    )
  );
  const activeCommunityCount = communities.filter((c) => c.ai_enabled).length;

  return (
    <div className="space-y-8">
      <div
        className="flex flex-wrap items-end justify-between gap-4"
        data-tour="ai-settings-header"
      >
        <div>
          <h1 className="heading-page text-text-primary">Inteligência Artificial</h1>
          <p className="mt-1 text-base text-text-secondary">
            IA com a sua própria chave (Anthropic, OpenAI ou Gemini). Você escolhe o provedor, define seu limite de segurança mensal e paga diretamente ao provedor escolhido.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <HelpButton tutorialId="integrations-byok-ai" label="Como configurar?" />
          <ConfigTestButton
            targetType="ai"
            allowRealTest={false}
            getPayload={() => ({
              ai: {
                configured: Boolean(connection?.configured),
                provider: connection?.provider ?? null,
                status: connection?.status ?? null,
                monthlyLimitCalls: settings.monthly_limit_calls,
                callsCount: usage?.calls_count ?? 0,
              },
            })}
          />
        </div>
      </div>

      <SettingsNav />

      {/* Cartão BYOK: Boas-vindas + Conexão da Chave */}
      <Card className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <KeyRound className="h-5 w-5 text-accent" />
              <h2 className="text-lg font-semibold text-text-primary">
                Sua chave de API de IA (BYOK)
              </h2>
              {connection?.status === "conectada" ? (
                <Badge variant="success">
                  Conectada ({AI_PROVIDER_CATALOG[connection.provider].label} ·{" "}
                  {connection.keyLast4 ?? "chave conectada"})
                </Badge>
              ) : connection?.status === "invalida" ? (
                <Badge variant="error">Chave inválida</Badge>
              ) : (
                <Badge variant="neutral">Não conectada</Badge>
              )}
            </div>
            <p className="text-xs leading-relaxed text-text-secondary">
              A plataforma não fornece IA própria nem intermedia cobranças de tokens: o uso é faturado diretamente na sua conta da Anthropic, OpenAI ou Google Gemini. Sua chave fica criptografada em AES-256-GCM no banco e nunca é enviada ao navegador.
            </p>
          </div>

          {connection?.lastTestedAt ? (
            <span className="text-[11px] text-text-secondary">
              Última verificação:{" "}
              {new Date(connection.lastTestedAt).toLocaleString("pt-BR")}
            </span>
          ) : null}
        </div>

        {connection?.status === "invalida" && connection.lastError ? (
          <div className="flex items-start gap-2.5 rounded-2xl border border-error/30 bg-error-soft p-3.5 text-xs text-text-primary">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" />
            <div>
              <p className="font-semibold text-error">
                Sua chave falhou na verificação e os recursos de IA foram pausados:
              </p>
              <p className="mt-0.5 text-text-secondary">{connection.lastError}</p>
            </div>
          </div>
        ) : null}

        {!keyReady && connection?.status !== "invalida" ? (
          <div className="rounded-2xl border border-border-default bg-surface p-4 text-xs leading-relaxed text-text-secondary">
            <p className="font-semibold text-text-primary">
              Bem-vindo à IA sob seu controle
            </p>
            <p className="mt-1">
              Conecte abaixo uma chave de API da Anthropic, OpenAI ou Google Gemini para liberar resumos, sugestões no Inbox, tradução, FAQ inteligente, sinalizador de golpes, Montador IA e criação de fluxos por descrição.
            </p>
          </div>
        ) : null}

        <form onSubmit={handleSaveKey} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {AI_PROVIDER_IDS.map((id) => {
              const meta = AI_PROVIDER_CATALOG[id];
              const selected = provider === id;
              return (
                <div
                  key={id}
                  className={`rounded-2xl border p-3.5 transition ${
                    selected
                      ? "border-accent bg-accent-soft/35"
                      : "border-border-default bg-surface"
                  }`}
                >
                  <button
                    type="button"
                    disabled={!canManageKey}
                    onClick={() => handleProviderChange(id)}
                    className="w-full cursor-pointer text-left disabled:cursor-not-allowed"
                  >
                    <p className="text-sm font-semibold text-text-primary">
                      {meta.label}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-text-secondary">
                      {meta.createGuide}
                    </p>
                  </button>
                  <a
                    href={meta.consoleUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                  >
                    Criar chave no console <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-text-secondary">
                Modelo ({providerMeta.label})
              </label>
              <select
                disabled={!canManageKey}
                value={customModelMode ? "__custom__" : model}
                onChange={(e) => {
                  if (e.target.value === "__custom__") {
                    setCustomModelMode(true);
                  } else {
                    setCustomModelMode(false);
                    setModel(e.target.value);
                  }
                }}
                className="h-11 w-full rounded-2xl border border-border-default bg-primary px-4 text-sm text-text-primary outline-none focus:border-accent"
              >
                {providerMeta.suggestedModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                <option value="__custom__">Outro modelo personalizado...</option>
              </select>
              {customModelMode ? (
                <Input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Digite o ID exato do modelo"
                  disabled={!canManageKey}
                />
              ) : null}
            </div>

            <Input
              label={
                connection?.keyLast4
                  ? `Chave de API (atual: ${connection.keyLast4})`
                  : connection?.configured
                    ? "Chave de API (chave conectada)"
                    : "Chave de API"
              }
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                connection?.keyLast4 || connection?.configured
                  ? "Cole uma nova chave para substituir..."
                  : providerMeta.keyPlaceholder
              }
              disabled={!canManageKey}
              leftIcon={<KeyRound className="h-4 w-4" />}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-default pt-4">
            <div className="flex flex-wrap items-center gap-2">
              {canManageKey ? (
                <>
                  <Button type="submit" size="sm" loading={savingKey}>
                    Salvar e conectar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={testingKey}
                    disabled={!apiKeyInput.trim() && !connection?.configured}
                    leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                    onClick={() => void handleTestKey()}
                  >
                    Testar chave
                  </Button>
                  {connection?.configured ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-error hover:bg-error-soft"
                      loading={savingKey}
                      leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => void handleRemoveKey()}
                    >
                      Remover chave
                    </Button>
                  ) : null}
                </>
              ) : (
                <span className="text-xs text-text-secondary">
                  Apenas proprietários e administradores podem conectar, testar ou remover a chave de IA.
                </span>
              )}
            </div>

            <span className="text-[11px] text-text-secondary">
              Somente os 4 últimos caracteres são exibidos após salvar.
            </span>
          </div>
        </form>
      </Card>

      {/* Consumo mensal e Limite de segurança */}
      <div className="grid gap-5 md:grid-cols-3">
        <Card>
          <p className="text-xs font-medium text-text-secondary">
            Chamadas no mês ({usage?.month_key ?? "atual"})
          </p>
          <p className="mt-3 font-display text-3xl font-normal text-text-primary">
            {(usage?.calls_count ?? 0).toLocaleString("pt-BR")}{" "}
            <span className="text-sm text-text-secondary">
              / {settings.monthly_limit_calls.toLocaleString("pt-BR")}
            </span>
          </p>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className={`h-full rounded-full transition-all ${
                pct >= 100
                  ? "bg-error"
                  : pct >= 80
                    ? "bg-warning"
                    : "bg-accent"
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="mt-2 text-[11px] text-text-secondary">
            Aviso aos 80% e parada automática aos 100% (sino e e-mail).
          </p>
        </Card>

        <Card>
          <p className="text-xs font-medium text-text-secondary">
            Tokens processados na sua conta (mês)
          </p>
          <p className="mt-3 font-display text-3xl font-normal text-text-primary">
            {(
              (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0)
            ).toLocaleString("pt-BR")}
          </p>
          <p className="mt-2 text-xs text-text-secondary">
            Entrada: {(usage?.input_tokens ?? 0).toLocaleString("pt-BR")} · Saída:{" "}
            {(usage?.output_tokens ?? 0).toLocaleString("pt-BR")}
          </p>
        </Card>

        <Card>
          <p className="text-xs font-medium text-text-secondary">
            Limite de segurança mensal de chamadas
          </p>
          <div className="mt-3 flex items-center gap-2">
            <Input
              type="number"
              min={10}
              max={100000}
              disabled={!canManageKey}
              value={settings.monthly_limit_calls}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  monthly_limit_calls: Number(e.target.value) || 500,
                })
              }
            />
            <Button
              size="sm"
              loading={savingSettings}
              disabled={!canManageKey}
              onClick={() =>
                void savePatch({
                  monthly_limit_calls: settings.monthly_limit_calls,
                })
              }
            >
              Salvar
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-text-secondary">
            Trava resumos agendados, spam/FAQ e chamadas manuais ao atingir o teto.
          </p>
        </Card>
      </div>

      {/* Toggles de recursos */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-accent" />
            <h2 className="text-lg font-medium text-text-primary">
              Recursos habilitados
            </h2>
          </div>

          {!keyReady ? (
            <Badge variant="warning">Conecte sua chave de IA</Badge>
          ) : (
            <Badge variant="success">
              {activeCommunityCount}/{communities.length} comunidade(s) com IA ativa
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border-default bg-surface px-4 py-3 text-xs text-text-secondary">
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-accent" />
            Todos os recursos iniciam desligados. Ao ativar cada item,{" "}
            <strong className="text-text-primary">
              mensagens selecionadas serão enviadas ao provedor que você configurou
            </strong>
            .
          </span>
          <Link
            href={ROUTES.configuracoesPrivacidade}
            className="font-semibold text-accent hover:underline"
          >
            Ativar por comunidade →
          </Link>
        </div>

        <div className="divide-y divide-border-default">
          {[
            {
              key: "summary_enabled" as const,
              title: "Resumos diários e semanais na Home",
              desc: "Analisa tópicos quentes, dúvidas recorrentes e sentimento da comunidade.",
            },
            {
              key: "reply_suggest_enabled" as const,
              title: "Sugestão de resposta no Inbox",
              desc: "Mostra até 3 opções curtas em PT-BR para editar antes de enviar.",
            },
            {
              key: "translate_enabled" as const,
              title: "Tradução instantânea no Inbox",
              desc: "Botão Traduzir nas mensagens recebidas de outros idiomas.",
            },
            {
              key: "spam_check_enabled" as const,
              title: "Sinalizador de spam e golpes",
              desc: "Envia links suspeitos para fila de Aprovações (nunca bane nem apaga sozinho).",
            },
            {
              key: "faq_enabled" as const,
              title: "Bot de FAQ baseado nos documentos abaixo",
              desc: "Responde perguntas apenas quando a resposta existir na base de conhecimento.",
            },
          ].map((item) => {
            const enabled = settings[item.key];
            const disabledToggle = !canManageKey || (!enabled && !keyReady);
            return (
              <div
                key={item.key}
                className="flex flex-wrap items-center justify-between gap-4 py-3.5"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm font-medium text-text-primary">
                    {item.title}
                  </p>
                  <p className="text-xs text-text-secondary">{item.desc}</p>
                  <p className="text-[11px] text-text-secondary/80">
                    Mensagens selecionadas serão enviadas ao provedor que você configurou.
                  </p>
                </div>
                <div
                  title={!keyReady ? "Conecte sua chave de IA" : undefined}
                  className="flex flex-col items-end gap-1"
                >
                  <Button
                    size="sm"
                    variant={enabled ? "primary" : "secondary"}
                    disabled={disabledToggle}
                    onClick={() => void savePatch({ [item.key]: !enabled })}
                  >
                    {enabled ? "Ativado" : "Desativado"}
                  </Button>
                  {!keyReady ? (
                    <span className="text-[10px] text-warning">
                      Conecte sua chave de IA
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        {settings.faq_enabled && (
          <div className="border-t border-border-default pt-4">
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Canal exclusivo para o bot de FAQ responder (opcional)
            </label>
            <select
              disabled={!canManageKey}
              value={settings.faq_channel_id ?? ""}
              onChange={(e) =>
                void savePatch({ faq_channel_id: e.target.value || null })
              }
              className="h-11 w-full max-w-md rounded-2xl border border-border-default bg-primary px-4 text-sm text-text-primary outline-none focus:border-accent"
            >
              <option value="">Qualquer canal com perguntas</option>
              {channels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  #{ch.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </Card>

      {/* Base de conhecimento FAQ */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-accent" />
            <div>
              <h2 className="text-lg font-medium text-text-primary">
                Base de conhecimento (FAQ)
              </h2>
              <p className="text-xs text-text-secondary">
                Regras, horários de live, links oficiais e informações da comunidade usadas pela IA.
              </p>
            </div>
          </div>
          {canManageKey ? (
            <Button
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => setDocModalOpen(true)}
            >
              Novo documento
            </Button>
          ) : null}
        </div>

        {docs.length === 0 ? (
          <EmptyState
            icon={<Bot className="h-6 w-6" />}
            title="Nenhum documento cadastrado"
            description="Adicione as regras e perguntas frequentes da sua comunidade para que o FAQ e as sugestões de resposta fiquem precisos."
            action={
              canManageKey ? (
                <Button onClick={() => setDocModalOpen(true)}>
                  Adicionar primeiro documento
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-3">
            {docs.map((doc) => (
              <Card
                key={doc.id}
                className="flex flex-wrap items-start justify-between gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-base font-medium text-text-primary">
                      {doc.title}
                    </span>
                    <Badge variant={doc.enabled ? "success" : "neutral"}>
                      {doc.enabled ? "Ativo" : "Inativo"}
                    </Badge>
                  </div>
                  <p className="line-clamp-2 text-xs text-text-secondary">
                    {doc.content}
                  </p>
                </div>
                {canManageKey ? (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void toggleDoc(doc)}
                    >
                      {doc.enabled ? "Desativar" : "Ativar"}
                    </Button>
                    <IconButton
                      size="sm"
                      label="Excluir documento"
                      onClick={() => void deleteDoc(doc.id)}
                    >
                      <Trash2 className="h-4 w-4 text-error" />
                    </IconButton>
                  </div>
                ) : null}
              </Card>
            ))}
          </div>
        )}
      </section>

      <Modal
        open={docModalOpen}
        onClose={() => setDocModalOpen(false)}
        title="Adicionar documento ao FAQ"
      >
        <form onSubmit={handleAddDoc} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Título
            </label>
            <Input
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              placeholder="Ex.: Horários de live e regras gerais"
              required
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Conteúdo
            </label>
            <Textarea
              rows={6}
              value={docContent}
              onChange={(e) => setDocContent(e.target.value)}
              placeholder="Descreva os detalhes exatamente como a IA deve informar aos membros..."
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDocModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" loading={savingDoc}>
              Salvar documento
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
