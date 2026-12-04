"use client";

import { useEffect, useState } from "react";
import { Download, FileText, Search } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Skeleton } from "@/components/ui/Skeleton";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";

interface AuditLogRow {
  id: string;
  actor_id: string | null;
  actor_type: "user" | "api_key" | "automation" | "mcp" | "system";
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  created_at: string;
}

export function AuditClient() {
  const [loading, setLoading] = useState(true);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [q, setQ] = useState("");
  const [actorType, setActorType] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function fetchLogs(searchValue = q, actor = actorType, swr = false) {
    const cacheKey = `audit:${actor}:${searchValue.trim().toLowerCase()}`;
    try {
      if (swr) {
        const hit = readPanelCache<AuditLogRow[]>(cacheKey, 45_000);
        if (hit) {
          setLogs(hit.data);
          setLoading(false);
          if (hit.isFresh) return;
        } else {
          setLoading(true);
        }
      } else {
        setLoading(true);
      }
      setErrorMsg(null);
      const params = new URLSearchParams();
      if (searchValue.trim()) params.set("q", searchValue.trim());
      if (actor) params.set("actorType", actor);

      const res = await fetch(`/api/audit-logs?${params.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        logs?: AuditLogRow[];
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error || "Sem permissão para ver logs.");
        return;
      }
      const rows = data.logs ?? [];
      setLogs(rows);
      writePanelCache(cacheKey, rows);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchLogs("", "", true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function exportCsv() {
    const params = new URLSearchParams({ format: "csv" });
    if (q.trim()) params.set("q", q.trim());
    if (actorType) params.set("actorType", actorType);
    window.location.href = `/api/audit-logs?${params.toString()}`;
  }

  return (
    <Card padding="lg" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-64">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Filtrar ação ou alvo..."
              onKeyDown={(e) => {
                if (e.key === "Enter") void fetchLogs(q, actorType);
              }}
            />
          </div>
          <select
            value={actorType}
            onChange={(e) => {
              setActorType(e.target.value);
              void fetchLogs(q, e.target.value);
            }}
            className="h-11 rounded-full border border-border-default bg-primary px-4 text-sm text-text-primary"
          >
            <option value="">Todos os atores</option>
            <option value="user">Usuário</option>
            <option value="api_key">Chave de API</option>
            <option value="automation">Automação</option>
            <option value="mcp">MCP</option>
          </select>
          <Button
            variant="secondary"
            leftIcon={<Search className="h-4 w-4" />}
            onClick={() => fetchLogs(q, actorType)}
          >
            Filtrar
          </Button>
        </div>

        <Button
          variant="primary"
          leftIcon={<Download className="h-4 w-4" />}
          onClick={exportCsv}
        >
          Exportar CSV
        </Button>
      </div>

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : errorMsg ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="Acesso restrito"
          description={errorMsg}
        />
      ) : logs.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="Nenhum registro encontrado"
          description="Moderações, alterações de equipe, webhooks, chaves de API e ações LGPD aparecem aqui."
        />
      ) : (
        <div className="divide-y divide-border-default">
          {logs.map((row) => (
            <div
              key={row.id}
              className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs first:pt-0 last:pb-0"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="neutral">{row.actor_type}</Badge>
                  <span className="font-mono font-semibold text-text-primary">
                    {row.action}
                  </span>
                  <span className="text-text-secondary">
                    • {row.target_type}
                    {row.target_id ? ` (${row.target_id.slice(0, 12)})` : ""}
                  </span>
                </div>
                {row.metadata && Object.keys(row.metadata).length > 0 && (
                  <p className="truncate font-mono text-[11px] text-text-secondary">
                    {JSON.stringify(row.metadata)}
                  </p>
                )}
              </div>

              <div className="shrink-0 text-right text-[11px] text-text-secondary">
                <div>{new Date(row.created_at).toLocaleString("pt-BR")}</div>
                {row.ip && <div className="font-mono">IP: {row.ip}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
