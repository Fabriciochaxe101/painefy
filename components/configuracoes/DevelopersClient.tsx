"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { API_KEY_SCOPES, type ApiKeyScope } from "@/lib/events/constants";
import { ROUTES } from "@/lib/routes";
import { Button, IconButton } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { HelpButton } from "@/components/help/HelpButton";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  trusted: boolean;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
  canCopy?: boolean;
}

interface McpAuditRow {
  id: string;
  tool_name: string;
  status: string;
  result_summary: string;
  created_at: string;
}

const SCOPE_LABELS: Record<ApiKeyScope, string> = {
  "messages:read": "Ler mensagens",
  "messages:write": "Enviar/apagar mensagens",
  "members:read": "Listar membros",
  "members:moderate": "Moderar membros",
  "commands:write": "Gerenciar comandos",
  "stats:read": "Ler estatísticas",
  "events:read": "Ler eventos",
  "serverbuilder:write": "Propor planos no Montador IA",
  "flows:write": "Propor fluxos de conversa",
};

export function DevelopersClient() {
  const { toast } = useToast();

  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<McpAuditRow[]>([]);
  const [mcpEnabled, setMcpEnabled] = useState(false);
  const [planName, setPlanName] = useState("Grátis");
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [trusted, setTrusted] = useState(false);
  const [selectedScopes, setSelectedScopes] = useState<ApiKeyScope[]>([
    "messages:read",
    "members:read",
    "events:read",
  ]);
  const [creating, setCreating] = useState(false);

  const [createdFullKey, setCreatedFullKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyingRowId, setCopyingRowId] = useState<string | null>(null);
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);

  const [revokeTarget, setRevokeTarget] = useState<ApiKeyRow | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadKeys = useCallback(async (swr = false) => {
    const cacheKey = "settings_developers_keys";
    if (swr) {
      const hit = readPanelCache<{
        keys?: ApiKeyRow[];
        auditLogs?: McpAuditRow[];
        mcpEnabled?: boolean;
        planName?: string;
      }>(cacheKey, 60_000);
      if (hit) {
        setKeys(hit.data.keys ?? []);
        setAuditLogs(hit.data.auditLogs ?? []);
        setMcpEnabled(Boolean(hit.data.mcpEnabled));
        if (hit.data.planName) setPlanName(hit.data.planName);
        setLoading(false);
        if (hit.isFresh) return;
      } else {
        setLoading(true);
      }
    }
    try {
      const res = await fetch("/api/developers/keys", { cache: "no-store" });
      const data = (await res.json()) as {
        keys?: ApiKeyRow[];
        auditLogs?: McpAuditRow[];
        mcpEnabled?: boolean;
        planName?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro ao carregar chaves.");
      setKeys(data.keys ?? []);
      setAuditLogs(data.auditLogs ?? []);
      setMcpEnabled(Boolean(data.mcpEnabled));
      if (data.planName) setPlanName(data.planName);
      writePanelCache(cacheKey, data);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao carregar chaves de API",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadKeys(true);
  }, [loadKeys]);

  function toggleScope(scope: ApiKeyScope) {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (selectedScopes.length === 0) {
      toast({
        type: "error",
        title: "Selecione ao menos um escopo",
      });
      return;
    }

    try {
      setCreating(true);
      const res = await fetch("/api/developers/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          scopes: selectedScopes,
          trusted: mcpEnabled ? trusted : false,
        }),
      });
      const data = (await res.json()) as {
        key?: ApiKeyRow;
        fullKey?: string;
        error?: string;
      };
      if (!res.ok || !data.fullKey) {
        throw new Error(data.error || "Não foi possível criar a chave.");
      }

      setCreateOpen(false);
      setName("");
      setTrusted(false);
      setCreatedFullKey(data.fullKey);
      setCopied(false);
      await loadKeys();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao criar chave",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleCopyKey() {
    if (!createdFullKey) return;
    await navigator.clipboard.writeText(createdFullKey);
    setCopied(true);
    toast({ type: "success", title: "Chave copiada" });
  }

  async function handleCopyExistingKey(row: ApiKeyRow) {
    if (copyingRowId === row.id) return;
    setCopyingRowId(row.id);
    try {
      const res = await fetch(
        `/api/developers/keys/${encodeURIComponent(row.id)}/copy`,
        { method: "POST" }
      );
      const data = (await res.json()) as {
        fullKey?: string;
        error?: string;
      };
      if (!res.ok || !data.fullKey) {
        throw new Error(data.error || "Não foi possível copiar a chave.");
      }

      await navigator.clipboard.writeText(data.fullKey);
      setCopiedRowId(row.id);
      toast({
        type: "success",
        title: "Chave de API copiada",
        description: `A chave "${row.name}" foi copiada sem ser exibida na tela.`,
      });
      window.setTimeout(() => {
        setCopiedRowId((cur) => (cur === row.id ? null : cur));
      }, 2000);
    } catch (err) {
      toast({
        type: "error",
        title: "Não foi possível copiar a chave",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCopyingRowId(null);
    }
  }

  async function handleRevoke() {
    if (!revokeTarget) return;
    try {
      setRevoking(true);
      const res = await fetch("/api/developers/keys", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: revokeTarget.id }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao revogar.");

      toast({ type: "success", title: "Chave revogada com sucesso" });
      setRevokeTarget(null);
      await loadKeys();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao revogar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="heading-page text-text-primary">Desenvolvedores</h1>
          <p className="mt-2 text-base text-text-secondary">
            Gere chaves de API com escopos mínimos para integrar sistemas e
            clientes MCP ao seu workspace.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <HelpButton tutorialId="integrations-webhooks" label="Como usar API & MCP?" />
          <Button
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => setCreateOpen(true)}
          >
            Nova chave de API
          </Button>
        </div>
      </div>

      <SettingsNav />

      {loading ? (
        <Card padding="lg" className="space-y-3">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </Card>
      ) : keys.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<KeyRound className="h-6 w-6" />}
            title="Nenhuma chave de API criada"
            description="Crie uma chave no formato pk_live_... para autenticar requisições em /api/v1/* e no servidor MCP."
            action={
              <Button
                variant="primary"
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={() => setCreateOpen(true)}
              >
                Criar primeira chave
              </Button>
            }
          />
        </Card>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="h-[52px] border-b border-border-default bg-surface text-xs font-medium uppercase tracking-wider text-text-secondary">
                  <th className="px-6">Nome e Prefixo</th>
                  <th className="px-6">Escopos</th>
                  <th className="px-6">Último uso</th>
                  <th className="px-6">Status</th>
                  <th className="px-6 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {keys.map((k) => {
                  const isRevoked = Boolean(k.revoked_at);
                  return (
                    <tr key={k.id} className="h-[60px]">
                      <td className="px-6 py-3">
                        <p className="font-medium text-text-primary">
                          {k.name}
                        </p>
                        <code className="text-xs font-mono text-text-secondary">
                          {k.prefix}••••••••
                        </code>
                      </td>
                      <td className="px-6 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {k.scopes.map((sc) => (
                            <Badge key={sc} variant="neutral">
                              {sc}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="px-6 py-3 text-sm text-text-secondary">
                        {k.last_used_at
                          ? new Date(k.last_used_at).toLocaleString("pt-BR")
                          : "Nunca usada"}
                      </td>
                      <td className="px-6 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={isRevoked ? "error" : "success"}>
                            {isRevoked ? "Revogada" : "Ativa"}
                          </Badge>
                          {k.trusted && !isRevoked && (
                            <Badge variant="primary">Trusted (MCP)</Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-3 text-right">
                        {!isRevoked && (
                          <div className="inline-flex items-center justify-end gap-1">
                            <IconButton
                              size="sm"
                              variant="ghost"
                              label={`Copiar chave ${k.name}`}
                              disabled={copyingRowId === k.id}
                              onClick={() => void handleCopyExistingKey(k)}
                              title={
                                k.canCopy === false
                                  ? "Chave antiga (apenas hash salvo — crie uma nova após a migration 0036)"
                                  : "Copiar chave completa sem exibir na tela"
                              }
                            >
                              {copyingRowId === k.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : copiedRowId === k.id ? (
                                <Check className="h-4 w-4 text-success" />
                              ) : (
                                <Copy className="h-4 w-4" />
                              )}
                            </IconButton>

                            <IconButton
                              size="sm"
                              variant="ghost"
                              label="Revogar chave"
                              onClick={() => setRevokeTarget(k)}
                              className="hover:bg-error-soft hover:text-error"
                            >
                              <Trash2 className="h-4 w-4" />
                            </IconButton>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Guia de conexão MCP */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-medium text-text-primary">
                Conectar via MCP (Claude Desktop / Cursor)
              </h2>
              {!mcpEnabled && (
                <Badge variant="warning">Criador ou Pro</Badge>
              )}
            </div>
            <p className="mt-1 text-sm text-text-secondary">
              O servidor Streamable HTTP em{" "}
              <code className="rounded bg-secondary px-1.5 py-0.5 text-xs">
                /api/mcp
              </code>{" "}
              disponibiliza 28 ferramentas de leitura, diagnóstico de permissões, comandos (<code>!</code> e <code>/</code> nativos ricos), resumo, moderação protegida, Fluxos (com simulação e diagnóstico) e Montador de Servidor (planos e fluxos propostos via MCP passam por aprovação humana antes de aplicar).
            </p>
            <p className="mt-1.5 text-xs text-text-secondary">
              Para editar categorias/canais ou configurações do servidor via MCP no Discord, o bot precisa das permissões{" "}
              <strong className="text-text-primary">Gerenciar canais</strong>,{" "}
              <strong className="text-text-primary">Gerenciar cargos</strong> e{" "}
              <strong className="text-text-primary">Gerenciar servidor</strong>. Consulte{" "}
              <Link href="/docs/ia#permissoes" className="font-medium text-accent hover:underline">
                permissões do bot e status (<code>connecting</code>) na documentação
              </Link>
              .
            </p>
          </div>
        </div>

        {!mcpEnabled ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-warning/30 bg-warning-soft p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
              <div className="space-y-1 text-sm">
                <p className="font-medium text-text-primary">
                  Esta funcionalidade só está liberada nos planos Criador ou Pro
                </p>
                <p className="text-xs text-text-secondary">
                  Seu plano atual é <strong>{planName}</strong>. Suas chaves de API funcionam normalmente na API REST (<code>/api/v1/*</code>), mas conexões no servidor MCP (<code>/api/mcp</code>) exigem upgrade de plano.
                </p>
              </div>
            </div>
            <Link href={ROUTES.configuracoesPlano} className="shrink-0">
              <Button variant="primary" size="sm">
                Ver planos e fazer upgrade
              </Button>
            </Link>
          </div>
        ) : (
          <>
            <pre className="overflow-x-auto rounded-2xl border border-border-default bg-surface p-4 text-xs text-text-primary">
{`{
  "mcpServers": {
    "painefy": {
      "url": "https://SEU_DOMINIO/api/mcp",
      "headers": {
        "Authorization": "Bearer pk_live_SUA_CHAVE"
      }
    }
  }
}`}
            </pre>

            <div className="grid gap-2 text-xs text-text-secondary sm:grid-cols-3">
              <div className="rounded-2xl border border-border-default bg-surface p-3">
                “Resuma o que rolou hoje no Discord e veja se há reclamações.”
              </div>
              <div className="rounded-2xl border border-border-default bg-surface p-3">
                “Crie um comando !regras informando os links principais do servidor.”
              </div>
              <div className="rounded-2xl border border-border-default bg-surface p-3">
                “Busque mensagens sobre suporte e me liste quem pediu ajuda.”
              </div>
            </div>
          </>
        )}
      </Card>

      {auditLogs.length > 0 && (
        <Card padding="none" className="overflow-hidden">
          <div className="border-b border-border-default bg-surface px-6 py-3.5 text-sm font-medium text-text-primary">
            Auditoria recente do MCP
          </div>
          <div className="divide-y divide-border-default">
            {auditLogs.slice(0, 15).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 text-xs"
              >
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      log.status === "success"
                        ? "success"
                        : log.status === "pending_approval"
                          ? "warning"
                          : "error"
                    }
                  >
                    {log.tool_name}
                  </Badge>
                  <span className="text-text-secondary">
                    {log.result_summary || log.status}
                  </span>
                </div>
                <span className="text-text-secondary">
                  {new Date(log.created_at).toLocaleString("pt-BR")}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Modal criar chave */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nova chave de API"
        description="O valor completo será exibido uma única vez após a criação."
      >
        <form onSubmit={handleCreate} className="flex flex-col gap-5">
          <Input
            label="Nome da integração"
            placeholder="Ex.: N8N da Live, Bot de Suporte"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />

          <div className="space-y-2.5">
            <p className="text-sm font-medium text-text-primary">
              Escopos permitidos
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {API_KEY_SCOPES.map((scope) => (
                <label
                  key={scope}
                  className="flex items-center gap-2.5 rounded-2xl border border-border-default bg-surface px-3.5 py-2.5 text-sm text-text-primary cursor-pointer hover:border-border-strong"
                >
                  <input
                    type="checkbox"
                    checked={selectedScopes.includes(scope)}
                    onChange={() => toggleScope(scope)}
                    className="h-4 w-4 accent-accent"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-mono font-medium">{scope}</p>
                    <p className="text-xs text-text-secondary">
                      {SCOPE_LABELS[scope]}
                    </p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <label
            className={
              mcpEnabled
                ? "flex items-start gap-2.5 rounded-2xl border border-border-default bg-surface px-4 py-3 text-xs text-text-primary cursor-pointer"
                : "flex items-start gap-2.5 rounded-2xl border border-border-default bg-surface/60 px-4 py-3 text-xs text-text-secondary opacity-75 cursor-not-allowed"
            }
          >
            <input
              type="checkbox"
              checked={mcpEnabled ? trusted : false}
              disabled={!mcpEnabled}
              onChange={(e) => setTrusted(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <span>
              <strong className="font-medium text-text-primary">
                Chave confiável (MCP)
              </strong>
              {!mcpEnabled && (
                <span className="ml-1.5 font-medium text-warning">
                  (Disponível apenas nos planos Criador ou Pro)
                </span>
              )}
              : permite executar <code>send_message</code> e{" "}
              <code>mute_member</code> sem esperar aprovação em{" "}
              <code>/aprovacoes</code>. Banimento e exclusão sempre exigem
              confirmação humana.
            </span>
          </label>

          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={creating}>
              Gerar chave
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal exibir chave criada UMA vez */}
      <Modal
        open={Boolean(createdFullKey)}
        onClose={() => setCreatedFullKey(null)}
        title="Guarde sua chave agora"
        description="Por segurança, não exibiremos este segredo novamente."
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-2xl border border-warning/30 bg-warning-soft p-4 text-sm text-text-primary">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
            <span>
              Copie e salve em um cofre ou variável de ambiente no servidor.
              Nunca coloque esta chave no navegador.
            </span>
          </div>

          <div className="flex items-center gap-2 rounded-2xl border border-border-default bg-surface p-3.5">
            <code className="flex-1 break-all font-mono text-xs text-text-primary">
              {createdFullKey}
            </code>
            <IconButton
              size="sm"
              variant="secondary"
              label="Copiar chave"
              onClick={() => void handleCopyKey()}
            >
              {copied ? (
                <Check className="h-4 w-4 text-success" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </IconButton>
          </div>

          <div className="flex justify-end">
            <Button
              variant="primary"
              onClick={() => setCreatedFullKey(null)}
            >
              Já copiei a chave
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal confirmar revogação */}
      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title="Revogar chave de API"
        description={`A chave "${revokeTarget?.name}" deixará de funcionar imediatamente.`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRevokeTarget(null)}>
              Cancelar
            </Button>
            <Button variant="danger" loading={revoking} onClick={handleRevoke}>
              Revogar chave
            </Button>
          </>
        }
      >
        <p className="text-sm text-text-secondary">
          Qualquer sistema usando o prefixo <code>{revokeTarget?.prefix}</code>{" "}
          receberá erro 401 a partir de agora.
        </p>
      </Modal>
    </div>
  );
}
