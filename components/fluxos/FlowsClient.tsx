"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Code2,
  Eye,
  FlaskConical,
  GitBranch,
  Layers,
  Pause,
  Play,
  Plus,
  Rocket,
  Save,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import {
  FLOW_LIMITS,
  type FlowConfig,
  type FlowDefinition,
  type FlowStep,
} from "@/lib/flows/shared";
import { FlowStepEditorCard } from "@/components/fluxos/FlowStepEditorCard";
import { FlowChatSimulator } from "@/components/fluxos/FlowChatSimulator";
import { FlowCanvasView } from "@/components/fluxos/FlowCanvasView";
import { HelpButton } from "@/components/help/HelpButton";
import { ConfigTestButton } from "@/components/help/ConfigTestButton";

interface FlowRow {
  id: string;
  workspace_id: string;
  community_id: string | null;
  nome: string;
  descricao: string;
  status: "rascunho" | "ativo" | "pausado";
  gatilho: FlowDefinition["gatilho"];
  passos: FlowStep[];
  config: FlowConfig;
  versao: number;
  updated_at: string;
}

interface CommunityOption {
  id: string;
  name: string;
  platform: "discord" | "telegram";
  external_id: string;
  bot_status: string;
}

interface ChannelOption {
  id: string;
  community_id: string;
  name: string;
  type: string;
}

interface FlowMetric {
  starts: number;
  completed: number;
  expired: number;
  active: number;
  avgDurationSec: number;
  abandonByStep: Record<string, number>;
}

interface TemplateSummary {
  id: string;
  nome: string;
  categoria: string;
  descricao: string;
  stepsCount: number;
}

interface QuotaInfo {
  activeFlows: number;
  maxActiveFlows: number;
  sessionsMonth: number;
  maxSessionsMonth: number;
  planName: string;
}

function createDefaultStep(
  tipo: FlowStep["tipo"],
  index: number
): FlowStep {
  const id = `${tipo}_${index + 1}`;
  switch (tipo) {
    case "mensagem":
      return {
        id,
        tipo: "mensagem",
        texto: "Olá {{member.username}}! Como posso ajudar?",
        botoes: [],
      };
    case "perguntar":
      return {
        id,
        tipo: "perguntar",
        chave: `campo_${index + 1}`,
        rotulo: "Informe sua resposta:",
        subtipo: "texto",
        obrigatorio: true,
        opcoes: [],
        max_tentativas: 3,
      };
    case "condicao":
      return {
        id,
        tipo: "condicao",
        var: "campo_1",
        operador: "existe",
        then_passo: "fim_1",
        else_passo: "fim_1",
      };
    case "requisicao_http":
      return {
        id,
        tipo: "requisicao_http",
        url: "https://api.seusite.com/painefy/criar-cobranca",
        body_template: {
          member_id: "{{member.external_id}}",
          username: "{{member.username}}",
        },
        output_map: {
          reference: "reference",
          pix_code: "pix_code",
          checkout_url: "checkout_url",
          expires_at: "expires_at",
          message: "message",
        },
      };
    case "mostrar_cobranca_externa":
      return {
        id,
        tipo: "mostrar_cobranca_externa",
        titulo: "Pagamento externo",
        texto: "Finalize pelo código Pix copia e cola ou pelo link abaixo.",
        pix_code_var: "pix_code",
        checkout_url_var: "checkout_url",
        expires_at_var: "expires_at",
        mostrar_botao_ja_paguei: true,
      };
    case "aguardar_evento":
      return {
        id,
        tipo: "aguardar_evento",
        evento: "payment_confirmed",
        referencia_var: "reference",
        timeout_minutos: 15,
      };
    case "acoes":
      return {
        id,
        tipo: "acoes",
        acoes: [{ type: "emit_event", event_type: "flow.completed" }],
      };
    case "fim":
      return {
        id,
        tipo: "fim",
        texto: "Tudo certo! Atendimento concluído.",
      };
  }
}

export function FlowsClient({
  canManage,
  canTest,
}: {
  canManage: boolean;
  canTest: boolean;
}) {
  const { toast: rawToast } = useToast();
  const toast = useCallback(
    (type: "success" | "error" | "info", title: string) =>
      rawToast({ type, title }),
    [rawToast]
  );
  const [loading, setLoading] = useState(true);
  const [flows, setFlows] = useState<FlowRow[]>([]);
  const [communities, setCommunities] = useState<CommunityOption[]>([]);
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [metricsByFlow, setMetricsByFlow] = useState<Record<string, FlowMetric>>({});
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [quota, setQuota] = useState<QuotaInfo | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<FlowRow | null>(null);
  const [activeTab, setActiveTab] = useState<
    "builder" | "canvas" | "simulator" | "privacy" | "json"
  >("builder");
  const [jsonText, setJsonText] = useState("");
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Modais
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [templateCommunityId, setTemplateCommunityId] = useState<string>("");

  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiCommunityId, setAiCommunityId] = useState<string>("");

  const [postModalOpen, setPostModalOpen] = useState(false);
  const [postCommunityId, setPostCommunityId] = useState("");
  const [postChannelId, setPostChannelId] = useState("");
  const [postMessage, setPostMessage] = useState(
    "Clique no botão abaixo para iniciar o atendimento automático:"
  );
  const [postLabel, setPostLabel] = useState("");
  const [lastTelegramStartUrl, setLastTelegramStartUrl] = useState<string | null>(null);

  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testCommunityId, setTestCommunityId] = useState("");
  const [testExternalUserId, setTestExternalUserId] = useState("");
  const [testResultUrl, setTestResultUrl] = useState<string | null>(null);

  const loadFlows = useCallback(
    async (preferSelectId?: string, swr = false) => {
      const cacheKey = "flows";
      const applyPayload = (data: {
        flows?: FlowRow[];
        communities?: CommunityOption[];
        channels?: ChannelOption[];
        metricsByFlow?: Record<string, FlowMetric>;
        templates?: TemplateSummary[];
        quota?: QuotaInfo | null;
      }) => {
        const rows: FlowRow[] = data.flows ?? [];
        setFlows(rows);
        setCommunities(data.communities ?? []);
        setChannels(data.channels ?? []);
        setMetricsByFlow(data.metricsByFlow ?? {});
        setTemplates(data.templates ?? []);
        setQuota(data.quota ?? null);

        const nextSelected =
          (preferSelectId && rows.find((r) => r.id === preferSelectId)) ||
          (selectedId && rows.find((r) => r.id === selectedId)) ||
          rows[0] ||
          null;

        if (nextSelected) {
          setSelectedId(nextSelected.id);
          setDraft(structuredClone(nextSelected));
          setJsonText(
            JSON.stringify(
              {
                nome: nextSelected.nome,
                descricao: nextSelected.descricao,
                gatilho: nextSelected.gatilho,
                passos: nextSelected.passos,
                config: nextSelected.config,
              },
              null,
              2
            )
          );
        } else {
          setSelectedId(null);
          setDraft(null);
        }
      };

      if (swr) {
        const hit = readPanelCache<{
          flows?: FlowRow[];
          communities?: CommunityOption[];
          channels?: ChannelOption[];
          metricsByFlow?: Record<string, FlowMetric>;
          templates?: TemplateSummary[];
          quota?: QuotaInfo | null;
        }>(cacheKey);
        if (hit) {
          applyPayload(hit.data);
          setLoading(false);
          if (hit.isFresh) return;
        } else {
          setLoading(true);
        }
      }

      try {
        const res = await fetch("/api/flows", { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) {
          toast("error", data.error ?? "Erro ao carregar fluxos.");
          return;
        }
        writePanelCache(cacheKey, data);
        applyPayload(data);
      } finally {
        setLoading(false);
      }
    },
    [selectedId, toast]
  );

  useEffect(() => {
    void loadFlows(undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectFlow = (flow: FlowRow) => {
    setSelectedId(flow.id);
    setDraft(structuredClone(flow));
    setJsonText(
      JSON.stringify(
        {
          nome: flow.nome,
          descricao: flow.descricao,
          gatilho: flow.gatilho,
          passos: flow.passos,
          config: flow.config,
        },
        null,
        2
      )
    );
  };

  const availableVars = useMemo(() => {
    const vars = new Set<string>([
      "member.username",
      "member.external_id",
      "community.name",
    ]);
    if (draft) {
      for (const step of draft.passos) {
        if (step.tipo === "perguntar" && step.chave) {
          vars.add(step.chave);
        }
        if (step.tipo === "requisicao_http" && step.output_map) {
          Object.values(step.output_map).forEach((v) => {
            if (v) vars.add(v);
          });
        }
      }
    }
    return Array.from(vars);
  }, [draft]);

  const draftDefinition: FlowDefinition | null = useMemo(() => {
    if (!draft) return null;
    return {
      nome: draft.nome,
      descricao: draft.descricao,
      gatilho: draft.gatilho,
      passos: draft.passos,
      config: draft.config,
    };
  }, [draft]);

  const handleCreateBlank = async () => {
    setBusyAction("create");
    try {
      const res = await fetch("/api/flows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nome: `Novo fluxo ${flows.length + 1}`,
          descricao: "Fluxo de atendimento em etapas.",
          gatilho: { tipo: "botao", label_botao: "Iniciar atendimento" },
          passos: [
            createDefaultStep("mensagem", 0),
            createDefaultStep("perguntar", 1),
            createDefaultStep("fim", 2),
          ],
          config: {
            timeout_minutos: FLOW_LIMITS.defaultTimeoutMinutes,
            max_inicios_por_usuario_hora: FLOW_LIMITS.defaultMaxStartsPerHour,
            consentimento_obrigatorio: true,
            retencao_horas: FLOW_LIMITS.defaultRetentionHours,
            dominios_permitidos: [],
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Erro ao criar fluxo.");
        return;
      }
      toast("success", "Novo fluxo criado em rascunho.");
      await loadFlows(data.flow.id);
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstantiateTemplate = async (templateId: string) => {
    setBusyAction(`tpl:${templateId}`);
    try {
      const res = await fetch("/api/flows/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId,
          communityId: templateCommunityId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Erro ao criar a partir do modelo.");
        return;
      }
      setTemplatesModalOpen(false);
      toast("success", "Modelo importado como rascunho!");
      await loadFlows(data.flow.id);
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateWithAi = async () => {
    if (aiPrompt.trim().length < 10) {
      toast("error", "Descreva o fluxo com pelo menos 10 caracteres.");
      return;
    }
    setBusyAction("ai_generate");
    try {
      const res = await fetch("/api/flows/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: aiPrompt,
          communityId: aiCommunityId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Falha ao gerar fluxo com IA.");
        return;
      }
      setAiModalOpen(false);
      setAiPrompt("");
      toast(
        "success",
        "Rascunho gerado pela IA! Revise os passos e clique em Publicar e Ativar."
      );
      await loadFlows(data.flow.id);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSave = async (): Promise<boolean> => {
    if (!draft) return false;
    setBusyAction("save");
    try {
      const res = await fetch(`/api/flows/${draft.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          communityId: draft.community_id,
          nome: draft.nome,
          descricao: draft.descricao,
          gatilho: draft.gatilho,
          passos: draft.passos,
          config: draft.config,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Erro ao salvar alterações.");
        return false;
      }
      setFlows((prev) =>
        prev.map((f) => (f.id === data.flow.id ? data.flow : f))
      );
      setDraft(structuredClone(data.flow));
      toast("success", "Alterações salvas.");
      return true;
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublish = async () => {
    if (!draft) return;
    const saved = await handleSave();
    if (!saved) return;
    setBusyAction("publish");
    try {
      const res = await fetch(`/api/flows/${draft.id}/publish`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Erro ao publicar versão.");
        return;
      }
      toast("success", `Versão v${data.version.versao} publicada!`);
      await loadFlows(draft.id);
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleStatus = async () => {
    if (!draft) return;
    const targetStatus = draft.status === "ativo" ? "pausado" : "ativo";
    if (targetStatus === "ativo") {
      const saved = await handleSave();
      if (!saved) return;
    }
    setBusyAction("status");
    try {
      const res = await fetch(`/api/flows/${draft.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: targetStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Não foi possível alterar o status.");
        return;
      }
      toast(
        "success",
        targetStatus === "ativo" ? "Fluxo ativado!" : "Fluxo pausado."
      );
      await loadFlows(draft.id);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async (flowId: string) => {
    setBusyAction("delete");
    try {
      const res = await fetch(`/api/flows/${flowId}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Erro ao excluir fluxo.");
        return;
      }
      toast("success", "Fluxo removido.");
      await loadFlows();
    } finally {
      setBusyAction(null);
    }
  };

  const handlePostTrigger = async () => {
    if (!draft || !postCommunityId || !postChannelId) {
      toast("error", "Selecione a comunidade e o canal.");
      return;
    }
    setBusyAction("post_trigger");
    try {
      const res = await fetch(`/api/flows/${draft.id}/post-trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          communityId: postCommunityId,
          channelId: postChannelId,
          mensagem: postMessage,
          labelBotao: postLabel || draft.gatilho?.label_botao || "Iniciar",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Erro ao postar botão no canal.");
        return;
      }
      setLastTelegramStartUrl(data.telegramStartUrl ?? null);
      toast("success", "Botão enviado para o canal selecionado!");
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestAsMe = async () => {
    if (!draft || !testCommunityId) {
      toast("error", "Selecione uma comunidade para testar.");
      return;
    }
    setBusyAction("test");
    try {
      const res = await fetch(`/api/flows/${draft.id}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          communityId: testCommunityId,
          externalUserId: testExternalUserId.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Não foi possível iniciar o teste.");
        return;
      }
      setTestResultUrl(data.telegramStartUrl ?? null);
      toast("success", data.message ?? "Teste iniciado!");
    } finally {
      setBusyAction(null);
    }
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    if (!draft) return;
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= draft.passos.length) return;
    const next = [...draft.passos];
    const [item] = next.splice(index, 1);
    next.splice(nextIdx, 0, item);
    setDraft({ ...draft, passos: next });
  };

  const handleDropStep = (targetIndex: number) => {
    if (!draft || dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      return;
    }
    const next = [...draft.passos];
    const [moved] = next.splice(dragIndex, 1);
    next.splice(targetIndex, 0, moved);
    setDraft({ ...draft, passos: next });
    setDragIndex(null);
  };

  const applyJsonChanges = () => {
    if (!draft) return;
    try {
      const parsed = JSON.parse(jsonText);
      setDraft({
        ...draft,
        nome: parsed.nome ?? draft.nome,
        descricao: parsed.descricao ?? draft.descricao,
        gatilho: parsed.gatilho ?? draft.gatilho,
        passos: Array.isArray(parsed.passos) ? parsed.passos : draft.passos,
        config: parsed.config ?? draft.config,
      });
      toast("success", "JSON aplicado ao rascunho. Clique em Salvar para gravar.");
    } catch {
      toast("error", "JSON inválido. Corrija a sintaxe antes de aplicar.");
    }
  };

  const selectedMetrics = draft ? metricsByFlow[draft.id] : undefined;
  const topAbandon = useMemo(() => {
    if (!selectedMetrics) return null;
    const entries = Object.entries(selectedMetrics.abandonByStep);
    if (entries.length === 0) return null;
    entries.sort((a, b) => b[1] - a[1]);
    return entries[0];
  }, [selectedMetrics]);

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="heading-page text-text-primary">
              Fluxos de Conversa
            </h1>
            {quota ? (
              <Badge variant="primary" className="px-2.5 py-0.5 text-xs">
                {quota.activeFlows}/{quota.maxActiveFlows} ativos ·{" "}
                {quota.sessionsMonth}/{quota.maxSessionsMonth} sessões/mês (
                {quota.planName})
              </Badge>
            ) : null}
          </div>
          <p className="max-w-3xl text-sm leading-relaxed text-text-secondary sm:text-base">
            Atendimento em etapas no Discord e Telegram com coleta validada, integração HTTP segura (SSRF + allowlist) e limpeza automática pela LGPD.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <HelpButton tutorialId="flows-visual-setup" label="Como funciona?" />
          <ConfigTestButton
            targetType="flow"
            communityId={draft?.community_id ?? null}
            getPayload={() => ({
              flow: draft
                ? {
                    nome: draft.nome,
                    gatilho: draft.gatilho,
                    passos: draft.passos,
                  }
                : { nome: "Fluxo", passos: [] },
            })}
          />
          <Link href={ROUTES.configuracoesFluxos}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<Settings className="h-4 w-4" />}
            >
              Domínios &amp; HMAC
            </Button>
          </Link>
          <Link href="/docs/fluxos">
            <Button type="button" variant="secondary" size="sm">
              Documentação
            </Button>
          </Link>
          {canManage ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<Layers className="h-4 w-4" />}
                onClick={() => setTemplatesModalOpen(true)}
              >
                Modelos prontos
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<Sparkles className="h-4 w-4 text-accent" />}
                onClick={() => setAiModalOpen(true)}
              >
                Descrever com IA
              </Button>
              <Button
                type="button"
                size="sm"
                data-tour="flows-new-btn"
                loading={busyAction === "create"}
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={handleCreateBlank}
              >
                Novo fluxo
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
          <Skeleton className="h-[420px] w-full" />
          <Skeleton className="h-[420px] w-full" />
        </div>
      ) : flows.length === 0 ? (
        <EmptyState
          icon={<GitBranch className="h-7 w-7" />}
          title="Nenhum fluxo criado ainda"
          description="Crie um atendimento em etapas usando um modelo pronto, descrevendo para a IA ou começando do zero."
          action={
            canManage ? (
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => setTemplatesModalOpen(true)}>
                  Explorar modelos prontos
                </Button>
                <Button variant="secondary" onClick={() => setAiModalOpen(true)}>
                  Descrever com IA
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[310px_minmax(0,1fr)]">
          {/* Lista lateral */}
          <div className="space-y-3">
            {flows.map((flow) => {
              const m = metricsByFlow[flow.id];
              const rate =
                m && m.starts > 0
                  ? Math.round((m.completed / m.starts) * 100)
                  : 0;
              const isSelected = draft?.id === flow.id;
              return (
                <button
                  key={flow.id}
                  type="button"
                  onClick={() => selectFlow(flow)}
                  className={cn(
                    "w-full rounded-card border p-4 text-left transition",
                    isSelected
                      ? "border-accent bg-accent-soft/30"
                      : "border-border-default bg-primary hover:border-border-strong"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate text-sm font-semibold text-text-primary">
                      {flow.nome}
                    </p>
                    <Badge
                      variant={
                        flow.status === "ativo"
                          ? "success"
                          : flow.status === "pausado"
                            ? "warning"
                            : "neutral"
                      }
                      className="shrink-0 px-2 py-0.5 text-[10px]"
                    >
                      {flow.status}
                    </Badge>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-text-secondary">
                    {flow.descricao || "Sem descrição"}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-text-secondary">
                    <span>v{flow.versao}</span>
                    <span>·</span>
                    <span>{flow.passos.length} passos</span>
                    {m ? (
                      <>
                        <span>·</span>
                        <span>
                          {m.starts} inícios ({rate}%)
                        </span>
                      </>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Área principal do editor */}
          {draft ? (
            <div className="min-w-0 space-y-5">
              {/* Barra de ações e métricas */}
              <Card className="space-y-4 p-5">
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <input
                        type="text"
                        disabled={!canManage}
                        value={draft.nome}
                        onChange={(e) =>
                          setDraft({ ...draft, nome: e.target.value })
                        }
                        className="min-w-0 flex-1 rounded-input border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-text-primary focus:border-border-default focus:bg-surface focus:outline-none"
                      />
                      <Badge
                        variant={
                          draft.status === "ativo"
                            ? "success"
                            : draft.status === "pausado"
                              ? "warning"
                              : "neutral"
                        }
                        className="shrink-0 whitespace-nowrap"
                      >
                        {draft.status} · v{draft.versao}
                      </Badge>
                    </div>
                    <input
                      type="text"
                      disabled={!canManage}
                      value={draft.descricao ?? ""}
                      onChange={(e) =>
                        setDraft({ ...draft, descricao: e.target.value })
                      }
                      placeholder="Descrição curta do objetivo deste fluxo..."
                      className="w-full min-w-0 rounded-input border border-transparent bg-transparent px-2 py-1 text-xs text-text-secondary focus:border-border-default focus:bg-surface focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {canTest ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          leftIcon={<FlaskConical className="h-3.5 w-3.5" />}
                          onClick={() => {
                            setTestCommunityId(
                              draft.community_id ?? communities[0]?.id ?? ""
                            );
                            setTestResultUrl(null);
                            setTestModalOpen(true);
                          }}
                        >
                          Testar como eu
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          leftIcon={<Send className="h-3.5 w-3.5" />}
                          onClick={() => {
                            const commId =
                              draft.community_id ?? communities[0]?.id ?? "";
                            setPostCommunityId(commId);
                            const firstCh = channels.find(
                              (c) => c.community_id === commId
                            );
                            setPostChannelId(firstCh?.id ?? "");
                            setPostLabel(draft.gatilho?.label_botao ?? "Iniciar");
                            setLastTelegramStartUrl(null);
                            setPostModalOpen(true);
                          }}
                        >
                          Postar botão
                        </Button>
                      </>
                    ) : null}

                    {canManage ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={busyAction === "save"}
                          leftIcon={<Save className="h-3.5 w-3.5" />}
                          onClick={() => void handleSave()}
                        >
                          Salvar
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={busyAction === "publish"}
                          leftIcon={<Rocket className="h-3.5 w-3.5" />}
                          onClick={() => void handlePublish()}
                        >
                          Publicar
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          loading={busyAction === "status"}
                          leftIcon={
                            draft.status === "ativo" ? (
                              <Pause className="h-3.5 w-3.5" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )
                          }
                          onClick={() => void handleToggleStatus()}
                        >
                          {draft.status === "ativo" ? "Pausar" : "Ativar"}
                        </Button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(draft.id)}
                          className="rounded-lg p-2 text-text-secondary hover:bg-error-soft hover:text-error"
                          title="Excluir fluxo"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>

                {/* Funil agregado (zero PII) */}
                {selectedMetrics ? (
                  <div className="grid grid-cols-2 gap-2.5 border-t border-border-default pt-4 sm:grid-cols-4">
                    <div className="rounded-xl bg-surface px-3 py-2">
                      <p className="text-[11px] text-text-secondary">Inícios</p>
                      <p className="text-base font-semibold text-text-primary">
                        {selectedMetrics.starts}
                      </p>
                    </div>
                    <div className="rounded-xl bg-surface px-3 py-2">
                      <p className="text-[11px] text-text-secondary">
                        Concluídos
                      </p>
                      <p className="text-base font-semibold text-success">
                        {selectedMetrics.completed}{" "}
                        <span className="text-xs font-normal text-text-secondary">
                          (
                          {selectedMetrics.starts > 0
                            ? Math.round(
                                (selectedMetrics.completed /
                                  selectedMetrics.starts) *
                                  100
                              )
                            : 0}
                          %)
                        </span>
                      </p>
                    </div>
                    <div className="rounded-xl bg-surface px-3 py-2">
                      <p className="text-[11px] text-text-secondary">
                        Tempo médio
                      </p>
                      <p className="text-base font-semibold text-text-primary">
                        {selectedMetrics.avgDurationSec > 0
                          ? `${selectedMetrics.avgDurationSec}s`
                          : "—"}
                      </p>
                    </div>
                    <div className="rounded-xl bg-surface px-3 py-2">
                      <p className="text-[11px] text-text-secondary">
                        Maior abandono
                      </p>
                      <p className="truncate text-sm font-semibold text-warning">
                        {topAbandon
                          ? `${topAbandon[0]} (${topAbandon[1]})`
                          : "Nenhum"}
                      </p>
                    </div>
                  </div>
                ) : null}

                {/* Abas internas */}
                <div className="flex flex-wrap gap-2 border-t border-border-default pt-3">
                  {[
                    { id: "builder", label: "Construtor visual", icon: GitBranch },
                    { id: "canvas", label: "Canvas (Mapa)", icon: Layers },
                    { id: "simulator", label: "Simulador ao vivo", icon: Eye },
                    {
                      id: "privacy",
                      label: "Privacidade e limites",
                      icon: ShieldCheck,
                    },
                    { id: "json", label: "JSON do fluxo", icon: Code2 },
                  ].map((tab) => {
                    const TabIcon = tab.icon;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          if (tab.id === "json") {
                            setJsonText(
                              JSON.stringify(
                                {
                                  nome: draft.nome,
                                  descricao: draft.descricao,
                                  gatilho: draft.gatilho,
                                  passos: draft.passos,
                                  config: draft.config,
                                },
                                null,
                                2
                              )
                            );
                          }
                          setActiveTab(tab.id as typeof activeTab);
                        }}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition",
                          activeTab === tab.id
                            ? "bg-accent text-text-on-dark"
                            : "bg-surface text-text-secondary hover:text-text-primary"
                        )}
                      >
                        <TabIcon className="h-3.5 w-3.5" />
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </Card>

              {/* Conteúdo da aba */}
              {activeTab === "builder" ? (
                <div className="space-y-4">
                  {/* Gatilho e comunidade */}
                  <Card className="space-y-3 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                      1. Gatilho e comunidade alvo
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="space-y-1">
                        <span className="text-xs text-text-secondary">
                          Comunidade
                        </span>
                        <select
                          disabled={!canManage}
                          value={draft.community_id ?? ""}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              community_id: e.target.value || null,
                            })
                          }
                          className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                        >
                          <option value="">Todas do workspace</option>
                          {communities.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.platform})
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-xs text-text-secondary">
                          Como inicia
                        </span>
                        <select
                          disabled={!canManage}
                          value={draft.gatilho?.tipo ?? "botao"}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              gatilho: {
                                ...draft.gatilho,
                                tipo: e.target.value as
                                  | "botao"
                                  | "comando"
                                  | "palavra_chave",
                              },
                            })
                          }
                          className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                        >
                          <option value="botao">Botão em canal</option>
                          <option value="comando">Comando /barra</option>
                          <option value="palavra_chave">Palavra-chave no chat</option>
                        </select>
                      </label>

                      {draft.gatilho?.tipo === "comando" ? (
                        <label className="space-y-1">
                          <span className="text-xs text-text-secondary">
                            Comando (sem barra)
                          </span>
                          <input
                            type="text"
                            disabled={!canManage}
                            value={draft.gatilho?.comando ?? ""}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                gatilho: {
                                  ...draft.gatilho,
                                  comando: e.target.value
                                    .toLowerCase()
                                    .replace(/[^a-z0-9_-]/g, ""),
                                },
                              })
                            }
                            placeholder="ex: pedido"
                            className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                          />
                        </label>
                      ) : draft.gatilho?.tipo === "palavra_chave" ? (
                        <label className="space-y-1">
                          <span className="text-xs text-text-secondary">
                            Palavra-chave
                          </span>
                          <input
                            type="text"
                            disabled={!canManage}
                            value={draft.gatilho?.palavra_chave ?? ""}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                gatilho: {
                                  ...draft.gatilho,
                                  palavra_chave: e.target.value,
                                },
                              })
                            }
                            placeholder="ex: !suporte"
                            className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                          />
                        </label>
                      ) : (
                        <label className="space-y-1">
                          <span className="text-xs text-text-secondary">
                            Texto padrão do botão
                          </span>
                          <input
                            type="text"
                            disabled={!canManage}
                            value={draft.gatilho?.label_botao ?? "Iniciar"}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                gatilho: {
                                  ...draft.gatilho,
                                  label_botao: e.target.value,
                                },
                              })
                            }
                            className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                          />
                        </label>
                      )}
                    </div>
                  </Card>

                  {/* Cartões dos passos */}
                  <div className="space-y-3">
                    {draft.passos.map((step, idx) => (
                      <FlowStepEditorCard
                        key={`${step.id}-${idx}`}
                        step={step}
                        index={idx}
                        total={draft.passos.length}
                        allStepIds={draft.passos.map((s) => s.id)}
                        availableVars={availableVars}
                        channels={channels}
                        isDragging={dragIndex === idx}
                        onDragStart={() => setDragIndex(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => handleDropStep(idx)}
                        onMove={(dir) => moveStep(idx, dir)}
                        onDuplicate={() => {
                          if (draft.passos.length >= FLOW_LIMITS.maxSteps) return;
                          const copy = structuredClone(step);
                          copy.id = `${step.id}_copia_${draft.passos.length + 1}`;
                          const next = [...draft.passos];
                          next.splice(idx + 1, 0, copy);
                          setDraft({ ...draft, passos: next });
                        }}
                        onDelete={() => {
                          if (draft.passos.length <= 1) {
                            toast("error", "O fluxo precisa de pelo menos 1 passo.");
                            return;
                          }
                          setDraft({
                            ...draft,
                            passos: draft.passos.filter((_, i) => i !== idx),
                          });
                        }}
                        onChange={(updated) => {
                          const next = [...draft.passos];
                          next[idx] = updated;
                          setDraft({ ...draft, passos: next });
                        }}
                      />
                    ))}
                  </div>

                  {/* Barra Adicionar Passo */}
                  {canManage ? (
                    <Card className="p-4">
                      <p className="mb-2.5 text-xs font-semibold text-text-secondary">
                        Adicionar passo ({draft.passos.length}/
                        {FLOW_LIMITS.maxSteps})
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {(
                          [
                            ["mensagem", "Mensagem"],
                            ["perguntar", "Perguntar"],
                            ["condicao", "Condição"],
                            ["requisicao_http", "Requisição HTTP"],
                            ["mostrar_cobranca_externa", "Cobrança externa"],
                            ["aguardar_evento", "Aguardar evento"],
                            ["acoes", "Executar ações"],
                            ["fim", "Fim"],
                          ] as Array<[FlowStep["tipo"], string]>
                        ).map(([tipo, label]) => (
                          <Button
                            key={tipo}
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={draft.passos.length >= FLOW_LIMITS.maxSteps}
                            leftIcon={<Plus className="h-3.5 w-3.5" />}
                            onClick={() =>
                              setDraft({
                                ...draft,
                                passos: [
                                  ...draft.passos,
                                  createDefaultStep(tipo, draft.passos.length),
                                ],
                              })
                            }
                          >
                            {label}
                          </Button>
                        ))}
                      </div>
                    </Card>
                  ) : null}
                </div>
              ) : null}

              {activeTab === "canvas" ? (
                <FlowCanvasView
                  flowName={draft.nome}
                  gatilho={draft.gatilho}
                  passos={draft.passos}
                  onEditInBuilder={() => setActiveTab("builder")}
                />
              ) : null}

              {activeTab === "simulator" && draftDefinition ? (
                <FlowChatSimulator definition={draftDefinition} />
              ) : null}

              {activeTab === "privacy" ? (
                <Card className="space-y-4 p-5">
                  <div className="rounded-xl border border-accent/20 bg-accent-soft/40 p-3 text-xs text-text-secondary">
                    <strong className="text-text-primary">LGPD e Segurança:</strong>{" "}
                    Respostas de sessões privadas nunca vão para a caixa de entrada geral e são removidas automaticamente após a conclusão ou quando o prazo de retenção expira.
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <label className="space-y-1">
                      <span className="text-xs font-medium text-text-secondary">
                        Timeout de inatividade (min)
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        disabled={!canManage}
                        value={draft.config?.timeout_minutos ?? 15}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            config: {
                              ...draft.config,
                              timeout_minutos: Number(e.target.value) || 15,
                            },
                          })
                        }
                        className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs font-medium text-text-secondary">
                        Máx. inícios/usuário por hora
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        disabled={!canManage}
                        value={draft.config?.max_inicios_por_usuario_hora ?? 3}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            config: {
                              ...draft.config,
                              max_inicios_por_usuario_hora:
                                Number(e.target.value) || 3,
                            },
                          })
                        }
                        className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs font-medium text-text-secondary">
                        Retenção temporária (horas)
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={720}
                        disabled={!canManage}
                        value={draft.config?.retencao_horas ?? 24}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            config: {
                              ...draft.config,
                              retencao_horas: Number(e.target.value) || 24,
                            },
                          })
                        }
                        className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                      />
                    </label>
                  </div>

                  <label className="flex items-center gap-2.5 text-xs font-medium text-text-primary">
                    <input
                      type="checkbox"
                      disabled={!canManage}
                      checked={draft.config?.consentimento_obrigatorio !== false}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          config: {
                            ...draft.config,
                            consentimento_obrigatorio: e.target.checked,
                          },
                        })
                      }
                      className="h-4 w-4 rounded border-border-default text-accent"
                    />
                    Exigir aceite explícito do aviso de privacidade antes do primeiro passo
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-text-secondary">
                      Aviso de privacidade deste fluxo
                    </span>
                    <textarea
                      rows={3}
                      disabled={!canManage}
                      value={draft.config?.aviso_privacidade ?? ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          config: {
                            ...draft.config,
                            aviso_privacidade: e.target.value,
                          },
                        })
                      }
                      className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-text-secondary">
                      Domínios extras permitidos neste fluxo (separados por vírgula)
                    </span>
                    <input
                      type="text"
                      disabled={!canManage}
                      value={(draft.config?.dominios_permitidos ?? []).join(", ")}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          config: {
                            ...draft.config,
                            dominios_permitidos: e.target.value
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean),
                          },
                        })
                      }
                      placeholder="api.seusite.com.br"
                      className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
                    />
                  </label>
                </Card>
              ) : null}

              {activeTab === "json" ? (
                <Card className="space-y-3 p-5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-text-secondary">
                      Edite ou cole um JSON compatível com o esquema oficial do fluxo.
                    </p>
                    {canManage ? (
                      <Button type="button" size="sm" onClick={applyJsonChanges}>
                        Aplicar JSON no editor
                      </Button>
                    ) : null}
                  </div>
                  <textarea
                    rows={18}
                    disabled={!canManage}
                    value={jsonText}
                    onChange={(e) => setJsonText(e.target.value)}
                    className="w-full rounded-input border border-border-default bg-surface p-3 font-mono text-xs text-text-primary"
                  />
                </Card>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {/* Modal: Modelos prontos */}
      <Modal
        open={templatesModalOpen}
        onClose={() => setTemplatesModalOpen(false)}
        title="Modelos prontos de fluxos"
        description="Escolha um ponto de partida validado. Ele será criado como rascunho para você personalizar."
        size="lg"
      >
        <div className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Vincular a uma comunidade (opcional)
            </span>
            <select
              value={templateCommunityId}
              onChange={(e) => setTemplateCommunityId(e.target.value)}
              className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
            >
              <option value="">Todas as comunidades do workspace</option>
              {communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.platform})
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-2.5">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-default bg-surface p-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-text-primary">
                      {tpl.nome}
                    </p>
                    <Badge variant="neutral" className="px-2 py-0.5 text-[10px]">
                      {tpl.categoria} · {tpl.stepsCount} passos
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-text-secondary">
                    {tpl.descricao}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  loading={busyAction === `tpl:${tpl.id}`}
                  onClick={() => void handleInstantiateTemplate(tpl.id)}
                >
                  Usar modelo
                </Button>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      {/* Modal: Descrever fluxo com IA */}
      <Modal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        title="Descrever o fluxo para a IA"
        description="A IA monta um rascunho estruturado usando a sua própria chave configurada em Configurações → IA. Você revisa e publica quando quiser."
        size="md"
      >
        <div className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Comunidade (opcional)
            </span>
            <select
              value={aiCommunityId}
              onChange={(e) => setAiCommunityId(e.target.value)}
              className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
            >
              <option value="">Qualquer comunidade</option>
              {communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.platform})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              O que o fluxo deve fazer?
            </span>
            <textarea
              rows={5}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="Ex: Fluxo para inscrição em torneio no Discord: perguntar nick do jogo, elo atual e e-mail, abrir um ticket de confirmação e dar uma mensagem final."
              className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
            />
          </label>

          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAiModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              loading={busyAction === "ai_generate"}
              leftIcon={<Bot className="h-4 w-4" />}
              onClick={() => void handleGenerateWithAi()}
            >
              Gerar rascunho
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal: Postar botão no canal */}
      <Modal
        open={postModalOpen}
        onClose={() => setPostModalOpen(false)}
        title="Postar botão de início no canal"
        description="Envia uma mensagem com botão interativo no canal selecionado (no Discord inicia resposta efêmera; no Telegram envia botão para o bot privado)."
        size="md"
      >
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Comunidade
            </span>
            <select
              value={postCommunityId}
              onChange={(e) => {
                setPostCommunityId(e.target.value);
                const first = channels.find(
                  (c) => c.community_id === e.target.value
                );
                setPostChannelId(first?.id ?? "");
              }}
              className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
            >
              {communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.platform})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Canal
            </span>
            <select
              value={postChannelId}
              onChange={(e) => setPostChannelId(e.target.value)}
              className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
            >
              {channels
                .filter((c) => c.community_id === postCommunityId)
                .map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    #{ch.name}
                  </option>
                ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Texto do botão
            </span>
            <input
              type="text"
              value={postLabel}
              onChange={(e) => setPostLabel(e.target.value)}
              className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Mensagem acima do botão
            </span>
            <textarea
              rows={3}
              value={postMessage}
              onChange={(e) => setPostMessage(e.target.value)}
              className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
            />
          </label>

          {lastTelegramStartUrl ? (
            <div className="rounded-xl border border-success/40 bg-success-soft p-3 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-text-primary">
                <CheckCircle2 className="h-4 w-4 text-success" /> Postado com sucesso!
              </p>
              <p className="mt-1 break-all text-text-secondary">
                Link direto Telegram: {lastTelegramStartUrl}
              </p>
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPostModalOpen(false)}
            >
              Fechar
            </Button>
            <Button
              type="button"
              loading={busyAction === "post_trigger"}
              onClick={() => void handlePostTrigger()}
            >
              Postar botão agora
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal: Testar como eu */}
      <Modal
        open={testModalOpen}
        onClose={() => setTestModalOpen(false)}
        title="Testar fluxo como eu (DM / privado)"
        description="Inicia uma sessão de teste real sem precisar ativar o fluxo publicamente para todos os membros."
        size="md"
      >
        <div className="space-y-3">
          <div className="rounded-xl border border-warning/30 bg-warning-soft p-3 text-xs text-text-primary">
            <p className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 text-warning" />
              Para receber DM no Discord ou link privado no Telegram, informe seu ID de usuário na plataforma.
            </p>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Comunidade
            </span>
            <select
              value={testCommunityId}
              onChange={(e) => setTestCommunityId(e.target.value)}
              className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
            >
              {communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.platform})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Seu ID externo no Discord/Telegram (opcional se usar link Telegram)
            </span>
            <input
              type="text"
              value={testExternalUserId}
              onChange={(e) => setTestExternalUserId(e.target.value)}
              placeholder="ex: 123456789012345678"
              className="w-full rounded-input border border-border-default bg-surface px-3 py-2 text-xs"
            />
          </label>

          {testResultUrl ? (
            <div className="rounded-xl border border-success/40 bg-success-soft p-3 text-xs">
              <p className="font-semibold text-text-primary">
                Link privado do Telegram gerado:
              </p>
              <a
                href={testResultUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-1 block break-all text-accent underline"
              >
                {testResultUrl}
              </a>
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setTestModalOpen(false)}
            >
              Fechar
            </Button>
            <Button
              type="button"
              loading={busyAction === "test"}
              onClick={() => void handleTestAsMe()}
            >
              Iniciar teste
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
