"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Save, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";

interface CommunityAiItem {
  id: string;
  name: string;
  platform: "discord" | "telegram";
  ai_enabled: boolean;
}

interface DataRequestRow {
  id: string;
  platform: "discord" | "telegram";
  member_identifier: string;
  contact_email: string;
  request_type: "access" | "correction" | "deletion" | "opposition";
  status: string;
  verified_at: string | null;
  due_at: string;
  created_at: string;
}

const RETENTION_OPTIONS = [
  { value: 30, label: "30 dias" },
  { value: 90, label: "90 dias" },
  { value: 365, label: "365 dias (padrão)" },
  { value: 0, label: "Sem limite automático" },
] as const;

const RULES_NOTICE_TEMPLATE = `Aviso de Privacidade da Comunidade:
Esta comunidade utiliza o painel Painefy para organizar atendimento, comandos, moderação e acesso de membros. IDs públicos, nome/@usuário, mensagens enviadas nos canais integrados e histórico de entrada/saída podem ser processados para suporte, segurança anti-spam e controle de assinatura. Recursos de IA permanecem desligados por padrão e só analisam o mínimo necessário quando habilitados pela moderação. Para exercer direitos previstos na LGPD (acesso, correção ou exclusão), acesse o Portal do Titular em nosso link de privacidade.`;

export function PrivacySettingsClient() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);

  const [retentionDays, setRetentionDays] = useState<number>(365);
  const [communities, setCommunities] = useState<CommunityAiItem[]>([]);
  const [requests, setRequests] = useState<DataRequestRow[]>([]);
  const [canEdit, setCanEdit] = useState(false);

  async function loadAll(swr = false) {
    const cacheKey = "settings_privacy";
    try {
      if (swr) {
        const hit = readPanelCache<{
          retentionDays?: number;
          communities?: CommunityAiItem[];
          dataRequests?: DataRequestRow[];
          canEdit?: boolean;
        }>(cacheKey, 60_000);
        if (hit) {
          setRetentionDays(hit.data.retentionDays ?? 365);
          setCommunities(hit.data.communities ?? []);
          setRequests(hit.data.dataRequests ?? []);
          setCanEdit(Boolean(hit.data.canEdit));
          setLoading(false);
          if (hit.isFresh) return;
        } else {
          setLoading(true);
        }
      } else {
        setLoading(true);
      }
      const res = await fetch("/api/privacy/settings", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        retentionDays?: number;
        communities?: CommunityAiItem[];
        dataRequests?: DataRequestRow[];
        canEdit?: boolean;
      };
      setRetentionDays(data.retentionDays ?? 365);
      setCommunities(data.communities ?? []);
      setRequests(data.dataRequests ?? []);
      setCanEdit(Boolean(data.canEdit));
      writePanelCache(cacheKey, data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(true);
  }, []);

  async function handleSave() {
    try {
      setSaving(true);
      const res = await fetch("/api/privacy/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          retention_days: retentionDays,
          communityAiStates: communities.map((c) => ({
            communityId: c.id,
            aiEnabled: c.ai_enabled,
          })),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao salvar.");
      toast({ type: "success", title: "Configurações de privacidade salvas" });
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao salvar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  async function updateRequestStatus(
    id: string,
    status: "in_progress" | "completed" | "rejected"
  ) {
    try {
      const res = await fetch("/api/privacy/requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status }),
      });
      if (!res.ok) throw new Error("Falha ao atualizar solicitação.");
      toast({ type: "success", title: "Solicitação atualizada" });
      await loadAll();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  function handleCopyNotice() {
    void navigator.clipboard.writeText(RULES_NOTICE_TEMPLATE);
    setCopiedNotice(true);
    toast({ type: "success", title: "Texto copiado para #regras" });
    setTimeout(() => setCopiedNotice(false), 2500);
  }

  if (loading) {
    return (
      <Card padding="lg" className="space-y-4">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-24 w-full" />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Retenção de dados */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-text-primary">
              Retenção automática de mensagens
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              O worker executa diariamente uma limpeza removendo mensagens e mídias vencidas do Storage e registra em auditoria.
            </p>
          </div>
          {canEdit && (
            <Button
              variant="primary"
              loading={saving}
              leftIcon={<Save className="h-4 w-4" />}
              onClick={handleSave}
            >
              Salvar configurações
            </Button>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          {RETENTION_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={!canEdit}
              onClick={() => setRetentionDays(opt.value)}
              className={`rounded-2xl border p-3.5 text-left text-sm transition-colors cursor-pointer ${
                retentionDays === opt.value
                  ? "border-accent bg-accent-soft/40 font-semibold text-text-primary"
                  : "border-border-default bg-surface text-text-secondary hover:text-text-primary"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </Card>

      {/* IA e privacidade por comunidade */}
      <Card padding="lg" className="space-y-4">
        <div className="flex items-start gap-3">
          <Sparkles className="mt-1 h-5 w-5 text-accent" />
          <div>
            <h2 className="text-lg font-semibold text-text-primary">
              IA por comunidade (desligada por padrão)
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Em conformidade com LGPD, Developer Policy do Discord e Termos do Telegram, a plataforma não utiliza IA própria. Apenas quando você conecta sua própria chave (Anthropic, OpenAI ou Gemini) e habilita a comunidade abaixo, o conteúdo selecionado é enviado diretamente ao provedor configurado por você.
            </p>
          </div>
        </div>

        <div className="divide-y divide-border-default">
          {communities.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div>
                <p className="text-sm font-medium text-text-primary">{c.name}</p>
                <p className="text-xs uppercase text-text-secondary">{c.platform}</p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={c.ai_enabled}
                  onChange={(e) =>
                    setCommunities((prev) =>
                      prev.map((item) =>
                        item.id === c.id
                          ? { ...item, ai_enabled: e.target.checked }
                          : item
                      )
                    )
                  }
                  className="h-4 w-4 accent-accent"
                />
                <span>{c.ai_enabled ? "IA habilitada" : "IA desligada"}</span>
              </label>
            </div>
          ))}
        </div>
      </Card>

      {/* Aviso ao controlador e texto para #regras */}
      <Card padding="lg" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-success" />
            <h2 className="text-lg font-semibold text-text-primary">
              Texto pronto para fixar em #regras
            </h2>
          </div>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={
              copiedNotice ? (
                <Check className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )
            }
            onClick={handleCopyNotice}
          >
            {copiedNotice ? "Copiado" : "Copiar texto"}
          </Button>
        </div>
        <p className="text-xs text-text-secondary">
          Como dono da comunidade, você atua como Controlador dos dados dos membros e o Painefy como Operador. Informe sua comunidade fixando este aviso:
        </p>
        <pre className="whitespace-pre-wrap rounded-2xl border border-border-default bg-surface p-4 text-xs leading-relaxed text-text-primary">
          {RULES_NOTICE_TEMPLATE}
        </pre>
      </Card>

      {/* Solicitações de titulares (LGPD) */}
      <Card padding="lg" className="space-y-4">
        <h2 className="text-lg font-semibold text-text-primary">
          Solicitações de titulares ({requests.length})
        </h2>

        {requests.length === 0 ? (
          <EmptyState
            title="Nenhuma solicitação LGPD recebida"
            description="Pedidos enviados pelo Portal do Titular (/privacidade/solicitacoes) aparecem aqui com prazo legal de 15 dias."
          />
        ) : (
          <div className="divide-y divide-border-default">
            {requests.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs first:pt-0 last:pb-0"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="neutral">{r.platform}</Badge>
                    <span className="font-semibold text-text-primary">
                      {r.member_identifier}
                    </span>
                    <span className="text-text-secondary">• {r.request_type}</span>
                    <Badge variant={r.verified_at ? "success" : "warning"}>
                      {r.verified_at ? "E-mail verificado" : "Aguardando verificação"}
                    </Badge>
                  </div>
                  <p className="text-text-secondary">
                    Contato: {r.contact_email} • Prazo:{" "}
                    {new Date(r.due_at).toLocaleDateString("pt-BR")} • Status:{" "}
                    <strong>{r.status}</strong>
                  </p>
                </div>

                {canEdit && r.status !== "completed" && r.status !== "rejected" && (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => updateRequestStatus(r.id, "completed")}
                    >
                      Concluir
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => updateRequestStatus(r.id, "rejected")}
                    >
                      Recusar
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
