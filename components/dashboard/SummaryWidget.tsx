"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";

interface SummaryRow {
  id: string;
  period: "daily" | "weekly";
  content: string;
  messages_count: number;
  created_at: string;
}

export function SummaryWidget() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [period, setPeriod] = useState<"daily" | "weekly">("daily");
  const [summaries, setSummaries] = useState<SummaryRow[]>([]);

  const loadSummaries = useCallback(async (swr = false) => {
    const cacheKey = "dashboard_summaries";
    if (swr) {
      const hit = readPanelCache<SummaryRow[]>(cacheKey, 60_000);
      if (hit) {
        setSummaries(hit.data);
        setLoading(false);
        if (hit.isFresh) return;
      }
    }
    try {
      const res = await fetch("/api/ai/summaries", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const rows = data.summaries ?? [];
      setSummaries(rows);
      writePanelCache(cacheKey, rows);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummaries(true);
  }, [loadSummaries]);

  async function handleGenerate() {
    setGenerating(true);
    try {
      const res = await fetch("/api/ai/summaries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ period }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Não foi possível gerar resumo.");
      setSummaries((prev) => [data.summary, ...prev]);
      toast({ type: "success", title: "Resumo gerado com sucesso!" });
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao gerar resumo",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setGenerating(false);
    }
  }

  const latest = summaries.find((s) => s.period === period) ?? summaries[0];

  return (
    <Card padding="lg" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent-soft text-accent-soft-text">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-medium text-text-primary">
              Resumo inteligente da comunidade
            </h2>
            <p className="text-xs text-text-secondary">
              Tópicos mais quentes, dúvidas recorrentes e sentimento geral.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-border-default bg-surface p-1">
            <button
              type="button"
              onClick={() => setPeriod("daily")}
              className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                period === "daily"
                  ? "bg-accent text-text-on-dark"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              24h
            </button>
            <button
              type="button"
              onClick={() => setPeriod("weekly")}
              className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                period === "weekly"
                  ? "bg-accent text-text-on-dark"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              7 dias
            </button>
          </div>

          <Button
            size="sm"
            variant="secondary"
            loading={generating}
            onClick={() => void handleGenerate()}
          >
            Gerar agora
          </Button>
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-20 rounded-2xl" />
      ) : latest ? (
        <div className="space-y-2 rounded-2xl border border-border-default bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
            <div className="flex items-center gap-2">
              <Badge variant="primary">
                {latest.period === "weekly" ? "Semanal" : "Diário"}
              </Badge>
              <span>{latest.messages_count} mensagens analisadas</span>
            </div>
            <span>{new Date(latest.created_at).toLocaleString("pt-BR")}</span>
          </div>
          <div className="whitespace-pre-wrap text-sm leading-relaxed text-text-primary">
            {latest.content}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-border-default bg-surface p-4 text-xs text-text-secondary">
          <span>
            Nenhum resumo gerado ainda. Clique em “Gerar agora” para analisar as conversas recentes ou ajuste a IA nas configurações.
          </span>
          <Link
            href={ROUTES.configuracoesIa}
            className="font-medium text-accent hover:underline"
          >
            Configurar IA →
          </Link>
        </div>
      )}
    </Card>
  );
}
