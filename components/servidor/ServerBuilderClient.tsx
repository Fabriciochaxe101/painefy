"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  FolderOpen,
  Layers,
  LayoutTemplate,
  Plug,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
  Wand2,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ROUTES } from "@/lib/routes";
import type { BlueprintV1 } from "@/lib/server-builder/schema";
import type { ValidationAndSimulationResult } from "@/lib/server-builder/engine";
import type { AiConnectionSummary } from "@/lib/server-builder/ai-generator";
import { AiConnectionModal } from "@/components/servidor/AiConnectionModal";
import { BlueprintTreePreview } from "@/components/servidor/BlueprintTreePreview";
import {
  Badge,
  DiscordIcon,
  TelegramIcon,
} from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Textarea } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";

interface CommunityOption {
  id: string;
  name: string;
  platform: "discord" | "telegram";
  external_id: string;
  bot_status: string;
}

interface BlueprintRow {
  id: string;
  community_id: string;
  titulo: string;
  origem: "painel_ia" | "mcp" | "importado" | "template";
  blueprint: BlueprintV1;
  hash: string;
  status: string;
  created_at: string;
}

interface BlueprintRunRow {
  id: string;
  blueprint_id: string;
  community_id: string;
  platform?: "discord" | "telegram";
  idempotency_key: string;
  status:
    | "pendente"
    | "aplicando"
    | "aplicado"
    | "falhou"
    | "desfazendo"
    | "desfeito";
  progresso: number;
  total_itens: number;
  concluidos: number;
  erro: string | null;
  created_at: string;
  finalizado_em: string | null;
}

interface BlueprintRunItemRow {
  id: string;
  seq: number;
  op: string;
  target_key: string;
  external_id: string | null;
  status: "pendente" | "concluido" | "ignorado" | "falhou" | "desfeito";
  erro: string | null;
}

interface QuotaInfo {
  used: number;
  limit: number;
  planName: string;
}

interface TemplateSummary {
  id: string;
  nome: string;
  categoria: string;
  descricao: string;
  platforms: Array<"discord" | "telegram">;
  highlights: string[];
  stats: {
    roles: number;
    categories: number;
    channels: number;
    telegramTopics: number;
  };
}

type BuilderMode = "ia" | "templates" | "importar" | "mcp";

const BLUEPRINT_STATUS_META: Record<
  string,
  {
    label: string;
    variant: "neutral" | "primary" | "success" | "warning" | "error";
  }
> = {
  rascunho: { label: "Rascunho", variant: "neutral" },
  validado: { label: "Validado", variant: "primary" },
  aguardando_aprovacao: { label: "Aguardando aprovação", variant: "warning" },
  aplicando: { label: "Aplicando", variant: "warning" },
  aplicado: { label: "Aplicado", variant: "success" },
  falhou: { label: "Falhou", variant: "error" },
  desfeito: { label: "Desfeito", variant: "neutral" },
};

const ORIGEM_LABEL: Record<BlueprintRow["origem"], string> = {
  painel_ia: "IA do painel",
  mcp: "IA externa (MCP/API)",
  importado: "Colado",
  template: "Modelo pronto",
};

const RUN_STATUS_META: Record<
  BlueprintRunRow["status"],
  {
    label: string;
    variant: "neutral" | "primary" | "success" | "warning" | "error";
  }
> = {
  pendente: { label: "Na fila", variant: "warning" },
  aplicando: { label: "Aplicando", variant: "primary" },
  aplicado: { label: "Aplicado", variant: "success" },
  falhou: { label: "Falhou", variant: "error" },
  desfazendo: { label: "Desfazendo", variant: "warning" },
  desfeito: { label: "Desfeito", variant: "neutral" },
};

const AI_QUICK_PROMPTS = [
  "Comunidade de criador com verificação por botão, cargos de notificação, bate-papo e lobby de voz temporário",
  "Servidor de suporte SaaS com anúncios, changelog, botão de abrir ticket e fórum de dúvidas",
  "Grupo de alunos com mural de cronograma, tópicos de dúvidas por módulo e boas-vindas automáticas",
];

export function ServerBuilderClient({
  workspaceId,
  canApply,
}: {
  workspaceId: string;
  canApply: boolean;
}) {
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [communities, setCommunities] = useState<CommunityOption[]>([]);
  const [blueprints, setBlueprints] = useState<BlueprintRow[]>([]);
  const [runs, setRuns] = useState<BlueprintRunRow[]>([]);
  const [quota, setQuota] = useState<QuotaInfo>({
    used: 0,
    limit: 2,
    planName: "Grátis",
  });
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [aiConnection, setAiConnection] =
    useState<AiConnectionSummary | null>(null);
  const [promptDiscord, setPromptDiscord] = useState("");
  const [promptTelegram, setPromptTelegram] = useState("");

  const [mode, setMode] = useState<BuilderMode>("ia");
  const [selectedCommId, setSelectedCommId] = useState("");
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);

  // IA do Painel (Etapa 2)
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [refineSelected, setRefineSelected] = useState(false);
  const [generatingAi, setGeneratingAi] = useState(false);

  // Modelos por nicho (Etapa 5)
  const [applyingTemplateId, setApplyingTemplateId] = useState<string | null>(
    null
  );

  // Importar plano (Colar JSON)
  const [importOpen, setImportOpen] = useState(false);
  const [importTitle, setImportTitle] = useState("");
  const [importRawJson, setImportRawJson] = useState("");
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);

  // Simulação selecionada
  const [selectedBp, setSelectedBp] = useState<BlueprintRow | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [validation, setValidation] =
    useState<ValidationAndSimulationResult | null>(null);
  const [confirmTeam, setConfirmTeam] = useState(false);
  const [confirmDestructive, setConfirmDestructive] = useState(false);
  const [approveKey, setApproveKey] = useState("");
  const [approving, setApproving] = useState(false);

  // Execução em foco
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runItems, setRunItems] = useState<BlueprintRunItemRow[]>([]);
  const [retryingRunId, setRetryingRunId] = useState<string | null>(null);

  // Desfazer
  const [undoTarget, setUndoTarget] = useState<BlueprintRunRow | null>(null);
  const [undoConfirmChecked, setUndoConfirmChecked] = useState(false);
  const [undoing, setUndoing] = useState(false);

  const selectedCommunity = useMemo(
    () => communities.find((c) => c.id === selectedCommId) ?? communities[0],
    [communities, selectedCommId]
  );

  const handleSelectBlueprint = useCallback(
    async (bp: BlueprintRow) => {
      setSelectedBp(bp);
      setSelectedCommId(bp.community_id);
      setConfirmTeam(false);
      setConfirmDestructive(false);
      setApproveKey(`bp_${bp.id}_${crypto.randomUUID()}`);
      setSimulating(true);
      setValidation(null);

      try {
        const res = await fetch(`/api/server-builder/${bp.id}/simulate`, {
          method: "POST",
        });
        const json = (await res.json()) as {
          validation?: ValidationAndSimulationResult;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || "Falha ao simular plano.");
        }
        if (json.validation) {
          setValidation(json.validation);
        }
      } catch (err) {
        toast({
          type: "error",
          title: "Erro na simulação",
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setSimulating(false);
      }
    },
    [toast]
  );

  const loadOverview = useCallback(async (swr = false) => {
    const cacheKey = "server_builder_overview";
    const applyOverview = (json: {
      communities?: CommunityOption[];
      blueprints?: BlueprintRow[];
      runs?: BlueprintRunRow[];
      quota?: QuotaInfo;
      universalPromptDiscord?: string;
      universalPromptTelegram?: string;
      universalPrompt?: string;
      aiConnection?: AiConnectionSummary;
      templates?: TemplateSummary[];
    }) => {
      const comms = json.communities ?? [];
      setCommunities(comms);
      if (comms[0] && !selectedCommId) {
        setSelectedCommId(comms[0].id);
      }
      const bps = json.blueprints ?? [];
      setBlueprints(bps);
      const rList = json.runs ?? [];
      setRuns(rList);
      if (json.quota) setQuota(json.quota);
      if (json.universalPromptDiscord) {
        setPromptDiscord(json.universalPromptDiscord);
      } else if (json.universalPrompt) {
        setPromptDiscord(json.universalPrompt);
      }
      if (json.universalPromptTelegram) {
        setPromptTelegram(json.universalPromptTelegram);
      }
      if (json.aiConnection) setAiConnection(json.aiConnection);
      if (json.templates) setTemplates(json.templates);

      if (rList[0] && !selectedRunId) {
        setSelectedRunId(rList[0].id);
      }

      if (typeof window !== "undefined") {
        const bpIdParam = new URLSearchParams(window.location.search).get(
          "blueprint"
        );
        if (bpIdParam) {
          const match = bps.find((b) => b.id === bpIdParam);
          if (match) {
            void handleSelectBlueprint(match);
          }
        }
      }
    };

    try {
      if (swr) {
        const hit = readPanelCache<Parameters<typeof applyOverview>[0]>(cacheKey, 45_000);
        if (hit) {
          applyOverview(hit.data);
          setLoading(false);
          if (hit.isFresh) return;
        } else {
          setLoading(true);
        }
      }
      const res = await fetch("/api/server-builder", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as Parameters<typeof applyOverview>[0];
      writePanelCache(cacheKey, json);
      applyOverview(json);
    } finally {
      setLoading(false);
    }
  }, [selectedCommId, selectedRunId, handleSelectBlueprint]);

  const loadRunDetail = useCallback(async (runId: string) => {
    const res = await fetch(`/api/server-builder/runs/${runId}`, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const json = (await res.json()) as {
      run?: BlueprintRunRow;
      items?: BlueprintRunItemRow[];
    };
    if (json.run) {
      setRuns((prev) =>
        prev.map((r) => (r.id === json.run!.id ? json.run! : r))
      );
    }
    if (json.items) {
      setRunItems(json.items);
    }
  }, []);

  useEffect(() => {
    void loadOverview(true);
  }, [loadOverview]);

  useEffect(() => {
    if (!selectedRunId) return;
    void loadRunDetail(selectedRunId);
  }, [selectedRunId, loadRunDetail]);

  // Realtime para blueprint_runs e blueprint_run_items
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`server-builder-runs-${workspaceId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "blueprint_runs",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        (payload) => {
          const row = payload.new as BlueprintRunRow | undefined;
          if (!row?.id) return;
          setRuns((prev) => {
            const exists = prev.some((r) => r.id === row.id);
            return exists
              ? prev.map((r) => (r.id === row.id ? { ...r, ...row } : r))
              : [row, ...prev];
          });
          if (
            row.status === "aplicado" ||
            row.status === "falhou" ||
            row.status === "desfeito"
          ) {
            void loadOverview();
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "blueprint_run_items",
        },
        (payload) => {
          const row = payload.new as
            | (BlueprintRunItemRow & { run_id?: string })
            | undefined;
          if (!row?.id || row.run_id !== selectedRunId) return;
          setRunItems((prev) =>
            prev.map((i) => (i.id === row.id ? { ...i, ...row } : i))
          );
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [workspaceId, selectedRunId, loadOverview]);

  // Fallback de polling enquanto houver execução em andamento
  const activeRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId]
  );

  useEffect(() => {
    if (
      !activeRun ||
      (activeRun.status !== "pendente" &&
        activeRun.status !== "aplicando" &&
        activeRun.status !== "desfazendo")
    ) {
      return;
    }

    const timer = setInterval(() => {
      void loadRunDetail(activeRun.id);
    }, 2000);
    return () => clearInterval(timer);
  }, [activeRun, loadRunDetail]);

  async function handleCopyUniversalPrompt() {
    const text =
      selectedCommunity?.platform === "telegram"
        ? promptTelegram || promptDiscord
        : promptDiscord;
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedPrompt(true);
    toast({
      type: "success",
      title: `Instruções para ${selectedCommunity?.platform === "telegram" ? "Telegram" : "Discord"} copiadas!`,
      description:
        "Cole no ChatGPT, Claude ou Gemini e traga o JSON de volta para importar.",
    });
    setTimeout(() => setCopiedPrompt(false), 2500);
  }

  async function handleCopyMcpSnippet() {
    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "https://SEU_DOMINIO";
    const snippet = JSON.stringify(
      {
        mcpServers: {
          painefy: {
            url: `${origin}/api/mcp`,
            headers: {
              Authorization: "Bearer pk_live_SUA_CHAVE",
            },
          },
        },
      },
      null,
      2
    );
    await navigator.clipboard.writeText(snippet);
    setCopiedMcp(true);
    toast({
      type: "success",
      title: "Configuração MCP copiada!",
      description:
        "Gere uma chave API em Desenvolvedores com o escopo serverbuilder:write.",
    });
    setTimeout(() => setCopiedMcp(false), 2500);
  }

  async function handleGenerateWithAi(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCommunity) {
      toast({ type: "error", title: "Selecione uma comunidade." });
      return;
    }
    if (!aiPrompt.trim()) {
      toast({ type: "error", title: "Descreva como deseja montar o servidor." });
      return;
    }

    try {
      setGeneratingAi(true);
      const res = await fetch("/api/server-builder/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          communityId: selectedCommunity.id,
          prompt: aiPrompt,
          baseBlueprintId:
            refineSelected && selectedBp ? selectedBp.id : undefined,
        }),
      });
      const json = (await res.json()) as {
        blueprintRow?: BlueprintRow;
        validation?: ValidationAndSimulationResult;
        provider?: string;
        model?: string;
        error?: string;
      };
      if (!res.ok || !json.blueprintRow || !json.validation) {
        throw new Error(json.error || "Não foi possível gerar o plano com IA.");
      }

      setBlueprints((prev) => [json.blueprintRow!, ...prev]);
      setSelectedBp(json.blueprintRow);
      setValidation(json.validation);
      setConfirmTeam(false);
      setConfirmDestructive(false);
      setApproveKey(`bp_${json.blueprintRow.id}_${crypto.randomUUID()}`);
      setRefineSelected(false);

      toast({
        type: "success",
        title: "Plano gerado e simulado!",
        description: `Modelo ${json.model ?? ""} pronto para revisão e aprovação.`,
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao gerar plano com IA",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setGeneratingAi(false);
    }
  }

  async function handleSelectTemplate(templateId: string) {
    if (!selectedCommunity) {
      toast({ type: "error", title: "Selecione uma comunidade." });
      return;
    }

    try {
      setApplyingTemplateId(templateId);
      const res = await fetch("/api/server-builder/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId,
          communityId: selectedCommunity.id,
        }),
      });
      const json = (await res.json()) as {
        blueprintRow?: BlueprintRow;
        validation?: ValidationAndSimulationResult;
        error?: string;
      };
      if (!res.ok || !json.blueprintRow || !json.validation) {
        throw new Error(json.error || "Falha ao carregar modelo.");
      }

      setBlueprints((prev) => [json.blueprintRow!, ...prev]);
      setSelectedBp(json.blueprintRow);
      setValidation(json.validation);
      setConfirmTeam(false);
      setConfirmDestructive(false);
      setApproveKey(`bp_${json.blueprintRow.id}_${crypto.randomUUID()}`);

      toast({
        type: "success",
        title: "Modelo carregado e simulado!",
        description: "Revise a árvore à direita antes de aprovar.",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao usar modelo",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setApplyingTemplateId(null);
    }
  }

  async function handleImportBlueprint(e: React.FormEvent) {
    e.preventDefault();
    setImportErrors([]);
    if (!selectedCommunity) {
      setImportErrors(["Selecione uma comunidade Discord ou Telegram."]);
      return;
    }

    try {
      setImporting(true);
      const res = await fetch("/api/server-builder/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          communityId: selectedCommunity.id,
          titulo: importTitle.trim() || undefined,
          rawJson: importRawJson,
        }),
      });
      const json = (await res.json()) as {
        blueprintRow?: BlueprintRow;
        validation?: ValidationAndSimulationResult;
        error?: string;
      };

      if (!res.ok || !json.blueprintRow || !json.validation) {
        const errs = json.validation?.errors?.length
          ? json.validation.errors
          : [json.error || "Falha ao validar plano."];
        setImportErrors(errs);
        return;
      }

      setImportOpen(false);
      setImportTitle("");
      setImportRawJson("");
      setBlueprints((prev) => [json.blueprintRow!, ...prev]);
      setSelectedBp(json.blueprintRow);
      setValidation(json.validation);
      setConfirmTeam(false);
      setConfirmDestructive(false);
      setApproveKey(`bp_${json.blueprintRow.id}_${crypto.randomUUID()}`);

      toast({
        type: "success",
        title: "Plano validado e simulado!",
        description: "Revise as alterações na prévia antes de aprovar.",
      });
    } finally {
      setImporting(false);
    }
  }

  async function handleApproveAndApply() {
    if (!selectedBp || !validation?.valid) return;
    try {
      setApproving(true);
      const res = await fetch(`/api/server-builder/${selectedBp.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: approveKey,
          confirmTeamRoles: confirmTeam,
          confirmDestructive,
        }),
      });
      const json = (await res.json()) as {
        run?: BlueprintRunRow;
        error?: string;
      };
      if (!res.ok || !json.run) {
        throw new Error(json.error || "Não foi possível iniciar a aplicação.");
      }

      setRuns((prev) => [json.run!, ...prev]);
      setSelectedRunId(json.run.id);
      await loadRunDetail(json.run.id);

      toast({
        type: "success",
        title: "Aplicação iniciada!",
        description:
          selectedCommunity?.platform === "telegram"
            ? "O executor do Telegram está configurando seu grupo em segundo plano."
            : "O worker Discord está aplicando as alterações passo a passo.",
      });
      await loadOverview();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao aprovar plano",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setApproving(false);
    }
  }

  async function handleDiscardBlueprint(bp: BlueprintRow) {
    try {
      const res = await fetch(`/api/server-builder/${bp.id}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Não foi possível descartar.");
      setBlueprints((prev) => prev.filter((item) => item.id !== bp.id));
      if (selectedBp?.id === bp.id) {
        setSelectedBp(null);
        setValidation(null);
      }
      toast({ type: "success", title: "Rascunho descartado" });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao descartar",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleRetryRun(runId: string) {
    try {
      setRetryingRunId(runId);
      const res = await fetch(`/api/server-builder/runs/${runId}/retry`, {
        method: "POST",
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Não foi possível retomar.");
      toast({
        type: "success",
        title: "Retomada solicitada",
        description: "Os itens pendentes serão executados agora.",
      });
      await loadRunDetail(runId);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao retomar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setRetryingRunId(null);
    }
  }

  async function handleConfirmUndo() {
    if (!undoTarget || !undoConfirmChecked) return;
    try {
      setUndoing(true);
      const res = await fetch(
        `/api/server-builder/runs/${undoTarget.id}/undo`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmUndo: true }),
        }
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Falha ao solicitar reversão.");
      toast({
        type: "success",
        title: "Reversão iniciada",
        description:
          "Os itens criados por esta execução estão sendo revertidos em segurança.",
      });
      const id = undoTarget.id;
      setUndoTarget(null);
      setUndoConfirmChecked(false);
      await loadRunDetail(id);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao desfazer",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setUndoing(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-80" />
        <div className="grid gap-6 lg:grid-cols-12">
          <Skeleton className="h-96 rounded-3xl lg:col-span-5" />
          <Skeleton className="h-96 rounded-3xl lg:col-span-7" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-4" data-tour="builder-header">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="heading-page text-text-primary">
              Montador de Servidor com IA
            </h1>
            <Badge variant="primary">
              {quota.used}/{quota.limit} aplicações/mês ({quota.planName})
            </Badge>
            {aiConnection && (
              <button
                type="button"
                onClick={() => setAiModalOpen(true)}
                className="cursor-pointer"
              >
                <Badge variant={aiConnection.configured ? "success" : "warning"}>
                  <Plug className="h-3 w-3" />
                  {aiConnection.configured
                    ? `IA: ${aiConnection.provider} (${aiConnection.model})`
                    : "Conectar IA do painel"}
                </Badge>
              </button>
            )}
          </div>
          <p className="mt-1 text-base text-text-secondary">
            Monte Discord e Telegram com IA do painel, modelos por nicho, IA externa via MCP ou JSON colado — sempre com simulação e aprovação humana.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <HelpButton tutorialId="server-builder-ai" label="Como montar?" />
          <Button
            variant="outline"
            leftIcon={<Plug className="h-4 w-4" />}
            onClick={() => setAiModalOpen(true)}
          >
            {aiConnection?.configured ? "Configurar IA" : "Conectar IA"}
          </Button>
          <Button
            variant="secondary"
            leftIcon={
              copiedPrompt ? (
                <Check className="h-4 w-4 text-success" />
              ) : (
                <ClipboardCopy className="h-4 w-4" />
              )
            }
            onClick={() => void handleCopyUniversalPrompt()}
          >
            {copiedPrompt ? "Prompt copiado!" : "Copiar instruções p/ IA"}
          </Button>
          <Button
            variant="primary"
            leftIcon={<Upload className="h-4 w-4" />}
            onClick={() => {
              setImportErrors([]);
              setImportOpen(true);
            }}
          >
            Colar JSON
          </Button>
        </div>
      </div>

      {communities.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<Bot className="h-6 w-6" />}
            title="Nenhuma comunidade conectada"
            description="Conecte um servidor Discord ou grupo Telegram primeiro para planejar e aplicar a estrutura."
            action={
              <Link href={ROUTES.comunidades}>
                <Button variant="primary">Ir para Comunidades</Button>
              </Link>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Coluna esquerda: Criação, Planos Salvos e Progresso */}
          <div className="space-y-6 lg:col-span-5">
            {/* Seleção da comunidade + Modos */}
            <Card padding="lg" className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-text-secondary">
                  Comunidade de destino
                </label>
                <div className="flex flex-wrap gap-2">
                  {communities.map((c) => {
                    const active = selectedCommunity?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCommId(c.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                          active
                            ? "border-accent bg-accent text-text-on-dark"
                            : "border-border-default bg-surface text-text-primary hover:border-border-strong"
                        }`}
                      >
                        {c.platform === "discord" ? (
                          <DiscordIcon className="h-3.5 w-3.5" />
                        ) : (
                          <TelegramIcon className="h-3.5 w-3.5" />
                        )}
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Abas de entrada */}
              <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-border-default bg-surface p-1 sm:grid-cols-4">
                {(
                  [
                    { id: "ia", label: "IA Painel", icon: Sparkles },
                    { id: "templates", label: "Modelos", icon: LayoutTemplate },
                    { id: "mcp", label: "MCP / API", icon: Plug },
                    { id: "importar", label: "Colar JSON", icon: Upload },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = mode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setMode(tab.id)}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-accent text-text-on-dark"
                          : "text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Modo 1: IA do Painel */}
              {mode === "ia" && (
                <form onSubmit={handleGenerateWithAi} className="space-y-3">
                  {!aiConnection?.configured && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-warning/40 bg-warning-soft/40 p-3 text-xs text-text-primary">
                      <span>
                        Conecte uma chave Anthropic, OpenAI ou Gemini para gerar direto no painel.
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setAiModalOpen(true)}
                      >
                        Conectar IA
                      </Button>
                    </div>
                  )}

                  <Textarea
                    label={`Descreva como montar ${selectedCommunity?.name ?? "sua comunidade"}`}
                    rows={4}
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder={
                      selectedCommunity?.platform === "telegram"
                        ? "Ex.: Grupo Telegram de clientes SaaS com tópicos para novidades e suporte, regras fixadas e captcha na entrada..."
                        : "Ex.: Servidor Discord de comunidade gamer com cargos por plataforma, verificação por botão, fórum LFG e voz temporária..."
                    }
                  />

                  <div className="flex flex-wrap gap-1.5">
                    {AI_QUICK_PROMPTS.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => setAiPrompt(sample)}
                        className="rounded-full border border-border-default bg-surface px-2.5 py-1 text-left text-[11px] text-text-secondary hover:border-accent hover:text-text-primary cursor-pointer"
                      >
                        {sample.slice(0, 56)}...
                      </button>
                    ))}
                  </div>

                  {selectedBp && (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-text-secondary">
                      <input
                        type="checkbox"
                        checked={refineSelected}
                        onChange={(e) => setRefineSelected(e.target.checked)}
                        className="h-4 w-4 accent-accent"
                      />
                      Ajustar o plano selecionado ({selectedBp.titulo}) em vez de começar do zero
                    </label>
                  )}

                  <Button
                    type="submit"
                    variant="primary"
                    loading={generatingAi}
                    leftIcon={<Wand2 className="h-4 w-4" />}
                    className="w-full"
                  >
                    Gerar e simular plano com IA
                  </Button>
                </form>
              )}

              {/* Modo 2: Modelos por Nicho */}
              {mode === "templates" && (
                <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {templates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="rounded-2xl border border-border-default bg-surface p-3.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="text-xs font-semibold text-text-primary">
                              {tpl.nome}
                            </p>
                            <Badge variant="neutral">{tpl.categoria}</Badge>
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-text-secondary">
                            {tpl.descricao}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] text-text-secondary">
                          {selectedCommunity?.platform === "telegram"
                            ? `${tpl.stats.telegramTopics} tópicos · regras + boas-vindas`
                            : `${tpl.stats.roles} cargos · ${tpl.stats.categories} cats · ${tpl.stats.channels} canais`}
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={applyingTemplateId === tpl.id}
                          onClick={() => void handleSelectTemplate(tpl.id)}
                        >
                          Carregar e simular
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Modo 3: Conectar IA externa via MCP / API */}
              {mode === "mcp" && (
                <div className="space-y-3 text-xs">
                  <p className="leading-relaxed text-text-secondary">
                    Conecte seu Claude Desktop, Cursor ou agente próprio via{" "}
                    <code className="rounded bg-secondary px-1.5 py-0.5 text-text-primary">
                      /api/mcp
                    </code>{" "}
                    ou{" "}
                    <code className="rounded bg-secondary px-1.5 py-0.5 text-text-primary">
                      POST /api/v1/server-builder/blueprints
                    </code>
                    . Planos propostos por IAs externas nunca são aplicados sozinhos: eles aparecem na lista abaixo aguardando sua aprovação humana.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      leftIcon={
                        copiedMcp ? (
                          <Check className="h-3.5 w-3.5 text-success" />
                        ) : (
                          <ClipboardCopy className="h-3.5 w-3.5" />
                        )
                      }
                      onClick={() => void handleCopyMcpSnippet()}
                    >
                      {copiedMcp ? "Snippet MCP copiado" : "Copiar JSON MCP"}
                    </Button>
                    <Link href={ROUTES.configuracoesDesenvolvedores}>
                      <Button
                        size="sm"
                        variant="outline"
                        rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
                      >
                        Criar chave (escopo serverbuilder:write)
                      </Button>
                    </Link>
                  </div>
                </div>
              )}

              {/* Modo 4: Colar JSON */}
              {mode === "importar" && (
                <div className="space-y-3 text-xs text-text-secondary">
                  <p className="leading-relaxed">
                    Use <strong>Copiar instruções p/ IA</strong>, cole o prompt no ChatGPT, Claude ou Gemini de sua preferência e importe o JSON retornado aqui.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      leftIcon={<ClipboardCopy className="h-3.5 w-3.5" />}
                      onClick={() => void handleCopyUniversalPrompt()}
                    >
                      Copiar instruções
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      leftIcon={<Upload className="h-3.5 w-3.5" />}
                      onClick={() => {
                        setImportErrors([]);
                        setImportOpen(true);
                      }}
                    >
                      Abrir editor de importação
                    </Button>
                  </div>
                </div>
              )}
            </Card>

            {/* Planos importados/gerados */}
            <Card padding="lg" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="heading-section flex items-center gap-2 text-text-primary">
                  <Layers className="h-5 w-5 text-accent" />
                  Planos do workspace
                </h2>
                <span className="text-xs text-text-secondary">
                  {blueprints.length} salvo(s)
                </span>
              </div>

              {blueprints.length === 0 ? (
                <p className="text-sm text-text-secondary">
                  Gere um plano com IA acima, escolha um modelo pronto ou cole um JSON para visualizar a simulação.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                  {blueprints.map((bp) => {
                    const comm = communities.find((c) => c.id === bp.community_id);
                    const meta = BLUEPRINT_STATUS_META[bp.status] ?? {
                      label: bp.status,
                      variant: "neutral" as const,
                    };
                    const isSelected = selectedBp?.id === bp.id;
                    return (
                      <button
                        key={bp.id}
                        type="button"
                        onClick={() => void handleSelectBlueprint(bp)}
                        className={`w-full rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                          isSelected
                            ? "border-accent bg-accent-soft/40"
                            : "border-border-default bg-surface hover:border-border-strong"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-text-primary">
                              {bp.titulo}
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-text-secondary">
                              {comm?.platform === "telegram" ? (
                                <TelegramIcon className="h-3.5 w-3.5" />
                              ) : (
                                <DiscordIcon className="h-3.5 w-3.5" />
                              )}
                              <span>{comm?.name ?? "Comunidade"}</span>
                              <span>·</span>
                              <span>{ORIGEM_LABEL[bp.origem]}</span>
                            </p>
                          </div>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* Progresso e Histórico de Execuções */}
            <Card padding="lg" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="heading-section text-text-primary">
                  Execuções e Reversão
                </h2>
                {runs.length > 0 && (
                  <select
                    value={activeRun?.id ?? ""}
                    onChange={(e) => setSelectedRunId(e.target.value)}
                    className="rounded-xl border border-border-default bg-surface px-2.5 py-1 text-xs text-text-primary"
                  >
                    {runs.map((r) => (
                      <option key={r.id} value={r.id}>
                        {new Date(r.created_at).toLocaleString("pt-BR")} (
                        {RUN_STATUS_META[r.status]?.label ?? r.status})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {!activeRun ? (
                <p className="text-sm text-text-secondary">
                  Nenhuma aplicação iniciada ainda.
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-border-default bg-surface p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            RUN_STATUS_META[activeRun.status]?.variant ?? "neutral"
                          }
                        >
                          {RUN_STATUS_META[activeRun.status]?.label ??
                            activeRun.status}
                        </Badge>
                        {activeRun.platform && (
                          <Badge variant="neutral">{activeRun.platform}</Badge>
                        )}
                      </div>
                      <span className="text-xs font-medium text-text-secondary">
                        {activeRun.concluidos}/{activeRun.total_itens} itens (
                        {activeRun.progresso}%)
                      </span>
                    </div>

                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className="h-full rounded-full bg-accent transition-all duration-300"
                        style={{
                          width: `${Math.min(100, Math.max(0, activeRun.progresso))}%`,
                        }}
                      />
                    </div>

                    {activeRun.erro && (
                      <p className="rounded-xl bg-error-soft px-3 py-2 text-xs text-error">
                        {activeRun.erro}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {canApply && activeRun.status === "falhou" && (
                        <Button
                          size="sm"
                          variant="secondary"
                          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                          loading={retryingRunId === activeRun.id}
                          onClick={() => void handleRetryRun(activeRun.id)}
                        >
                          Retomar
                        </Button>
                      )}
                      {canApply &&
                        (activeRun.status === "aplicado" ||
                          activeRun.status === "falhou") && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-error hover:bg-error-soft"
                            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                            onClick={() => {
                              setUndoConfirmChecked(false);
                              setUndoTarget(activeRun);
                            }}
                          >
                            Desfazer
                          </Button>
                        )}
                    </div>
                  </div>

                  <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                    {runItems.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border-default bg-primary px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-medium text-text-primary">
                            {item.op}
                          </span>
                          <span className="ml-1.5 text-text-secondary">
                            ({item.target_key})
                          </span>
                          {item.erro && (
                            <p className="mt-0.5 text-[11px] text-error">
                              {item.erro}
                            </p>
                          )}
                        </div>
                        <Badge
                          variant={
                            item.status === "concluido"
                              ? "success"
                              : item.status === "falhou"
                                ? "error"
                                : item.status === "ignorado" ||
                                    item.status === "desfeito"
                                  ? "neutral"
                                  : "warning"
                          }
                          className="shrink-0"
                        >
                          {item.status}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          </div>

          {/* Coluna direita: Simulação em ÁRVORE e Aprovação */}
          <div className="lg:col-span-7">
            <Card padding="lg" className="space-y-6">
              {!selectedBp ? (
                <EmptyState
                  icon={<FolderOpen className="h-6 w-6" />}
                  title="Selecione ou crie um plano"
                  description="Gere com a IA do painel, escolha um modelo pronto por nicho, conecte uma IA via MCP ou cole o JSON para visualizar a simulação completa."
                  action={
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button
                        variant="primary"
                        leftIcon={<Sparkles className="h-4 w-4" />}
                        onClick={() => setMode("ia")}
                      >
                        Usar IA do painel
                      </Button>
                      <Button
                        variant="secondary"
                        leftIcon={<LayoutTemplate className="h-4 w-4" />}
                        onClick={() => setMode("templates")}
                      >
                        Ver modelos
                      </Button>
                    </div>
                  }
                />
              ) : simulating ? (
                <div className="space-y-4">
                  <Skeleton className="h-7 w-56" />
                  <Skeleton className="h-32 w-full rounded-2xl" />
                  <Skeleton className="h-48 w-full rounded-2xl" />
                </div>
              ) : validation && validation.simulation ? (
                <BlueprintTreePreview
                  platform={
                    communities.find((c) => c.id === selectedBp.community_id)
                      ?.platform ?? "discord"
                  }
                  blueprint={validation.blueprint ?? selectedBp.blueprint}
                  simulation={validation.simulation}
                  errors={validation.errors}
                  warnings={validation.warnings}
                  requiresTeamConfirmation={validation.requiresTeamConfirmation}
                  requiresDestructiveConfirmation={
                    validation.requiresDestructiveConfirmation
                  }
                  confirmTeam={confirmTeam}
                  onChangeConfirmTeam={setConfirmTeam}
                  confirmDestructive={confirmDestructive}
                  onChangeConfirmDestructive={setConfirmDestructive}
                  canApply={canApply && validation.valid}
                  approving={approving}
                  onApprove={handleApproveAndApply}
                  onResimulate={() => void handleSelectBlueprint(selectedBp)}
                  onRefineWithAi={() => {
                    setMode("ia");
                    setRefineSelected(true);
                  }}
                  onDiscard={
                    selectedBp.status !== "aplicando"
                      ? () => void handleDiscardBlueprint(selectedBp)
                      : undefined
                  }
                />
              ) : (
                <EmptyState
                  icon={<AlertTriangle className="h-6 w-6 text-error" />}
                  title="Não foi possível simular este plano"
                  description="Clique para consultar o servidor/grupo novamente e gerar o diff."
                  action={
                    <Button
                      variant="secondary"
                      onClick={() => void handleSelectBlueprint(selectedBp)}
                    >
                      Revalidar plano
                    </Button>
                  }
                />
              )}
            </Card>
          </div>
        </div>
      )}

      {/* Modal Conectar IA */}
      <AiConnectionModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        connection={aiConnection}
        canEdit={canApply}
        onUpdated={(next) => setAiConnection(next)}
      />

      {/* Modal Importar Plano JSON */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Importar plano (Colar JSON)"
        description="Cole o JSON (ou bloco ```json) gerado por qualquer IA para Discord ou Telegram."
        size="lg"
      >
        <form onSubmit={handleImportBlueprint} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-text-primary">
                Comunidade de destino
              </label>
              <select
                value={selectedCommunity?.id ?? ""}
                onChange={(e) => setSelectedCommId(e.target.value)}
                className="w-full rounded-2xl border border-border-default bg-surface px-3.5 py-2.5 text-sm text-text-primary"
                required
              >
                {communities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.platform === "telegram" ? "Telegram" : "Discord"})
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Título do plano (opcional)"
              value={importTitle}
              onChange={(e) => setImportTitle(e.target.value)}
              placeholder="Ex.: Estrutura v1 da comunidade"
            />
          </div>

          <Textarea
            label="JSON do plano (Blueprint v1)"
            rows={10}
            value={importRawJson}
            onChange={(e) => setImportRawJson(e.target.value)}
            placeholder='{"version":"1","titulo":"...","discord":{...}}'
            required
          />

          {importErrors.length > 0 && (
            <div className="space-y-1 rounded-2xl border border-error/40 bg-error-soft p-3.5 text-xs text-error">
              <p className="font-semibold">Erros encontrados:</p>
              <ul className="list-disc space-y-0.5 pl-4">
                {importErrors.map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setImportOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" loading={importing}>
              Validar e simular
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Confirmar Desfazer */}
      <Modal
        open={Boolean(undoTarget)}
        onClose={() => setUndoTarget(null)}
        title="Desfazer alterações aplicadas"
        description="Esta ação remove em ordem reversa os itens criados por esta execução e restaura metadados do snapshot anterior."
      >
        <div className="space-y-4">
          <div className="rounded-2xl border border-warning/40 bg-warning-soft/40 p-4 text-xs leading-relaxed text-text-primary">
            <p className="font-semibold">Atenção:</p>
            <p className="mt-1">
              Canais, tópicos ou cargos que já existiam antes desta execução NÃO serão removidos. Somente os recursos criados ou ajustados por este plano serão revertidos.
            </p>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-text-primary">
            <input
              type="checkbox"
              checked={undoConfirmChecked}
              onChange={(e) => setUndoConfirmChecked(e.target.checked)}
              className="mt-1 h-4 w-4 accent-error"
            />
            <span>
              Confirmo que desejo desfazer esta execução do Montador de Servidor.
            </span>
          </label>

          <div className="flex justify-end gap-3 pt-2">
            <Button
              variant="secondary"
              onClick={() => setUndoTarget(null)}
              disabled={undoing}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              disabled={!undoConfirmChecked}
              loading={undoing}
              leftIcon={<CheckCircle2 className="h-4 w-4" />}
              onClick={() => void handleConfirmUndo()}
            >
              Confirmar e desfazer
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
