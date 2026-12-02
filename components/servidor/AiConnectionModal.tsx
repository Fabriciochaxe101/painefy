"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { CheckCircle2, KeyRound, Plug, Trash2 } from "lucide-react";
import type { AiConnectionSummary, AiProviderId } from "@/lib/server-builder/ai-generator";
import { AI_PROVIDER_CATALOG } from "@/lib/ai/logic";
import { ROUTES } from "@/lib/routes";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

export function AiConnectionModal({
  open,
  onClose,
  connection,
  canEdit,
  onUpdated,
}: {
  open: boolean;
  onClose: () => void;
  connection: AiConnectionSummary | null;
  canEdit: boolean;
  onUpdated: (next: AiConnectionSummary) => void;
}) {
  const { toast } = useToast();
  const [provider, setProvider] = useState<AiProviderId>(
    connection?.provider ?? "anthropic"
  );
  const [model, setModel] = useState(
    connection?.model ?? AI_PROVIDER_CATALOG.anthropic.defaultModel
  );
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!open || !connection) return;
    setProvider(connection.provider);
    setModel(connection.model || AI_PROVIDER_CATALOG[connection.provider].defaultModel);
    setApiKey("");
  }, [open, connection]);

  function handleChangeProvider(next: AiProviderId) {
    setProvider(next);
    setModel(AI_PROVIDER_CATALOG[next].defaultModel);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    try {
      setSaving(true);
      const res = await fetch("/api/server-builder/ai-connection", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          model: model.trim() || AI_PROVIDER_CATALOG[provider].defaultModel,
          apiKey: apiKey.trim() || undefined,
          enabled: true,
          testBeforeSave: Boolean(apiKey.trim()),
        }),
      });
      const json = (await res.json()) as {
        connection?: AiConnectionSummary;
        error?: string;
      };
      if (!res.ok || !json.connection) {
        throw new Error(json.error || "Falha ao salvar conexão de IA.");
      }
      onUpdated(json.connection);
      setApiKey("");
      toast({
        type: "success",
        title: "Conexão de IA salva",
        description: `Provedor ${AI_PROVIDER_CATALOG[provider].label} conectado com sua chave.`,
      });
      onClose();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao configurar IA",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestActive() {
    try {
      setTesting(true);
      const res = await fetch("/api/server-builder/ai-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          apiKey.trim()
            ? {
                provider,
                model: model.trim() || AI_PROVIDER_CATALOG[provider].defaultModel,
                apiKey: apiKey.trim(),
              }
            : {}
        ),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        connection?: AiConnectionSummary;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Falha ao testar conexão.");
      }
      if (json.connection) onUpdated(json.connection);
      toast({ type: "success", title: "Chave verificada com sucesso!" });
    } catch (err) {
      toast({
        type: "error",
        title: "Teste de IA falhou",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleRemoveCustomKey() {
    try {
      setSaving(true);
      const res = await fetch("/api/server-builder/ai-connection", {
        method: "DELETE",
      });
      const json = (await res.json()) as {
        connection?: AiConnectionSummary;
        error?: string;
      };
      if (!res.ok || !json.connection) {
        throw new Error(json.error || "Falha ao remover chave.");
      }
      onUpdated(json.connection);
      toast({
        type: "success",
        title: "Chave removida",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao remover chave",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Conectar sua chave de IA (BYOK)"
      description="Escolha o provedor e cadastre sua própria chave de API. Você paga diretamente ao provedor e controla os limites em Configurações → IA."
      size="lg"
    >
      <form onSubmit={handleSave} className="space-y-5">
        {connection && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border-default bg-surface px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Plug className="h-4 w-4 text-accent" />
              <span className="font-medium text-text-primary">
                Status:{" "}
                {connection.status === "conectada"
                  ? `${AI_PROVIDER_CATALOG[connection.provider].label} (${connection.model})`
                  : connection.status === "invalida"
                    ? "Inválida"
                    : "Não conectada"}
              </span>
              {connection.configured && (
                <Badge variant="primary">
                  {connection.keyLast4
                    ? `Chave (${connection.keyLast4})`
                    : "Chave conectada"}
                </Badge>
              )}
            </div>
            {(connection.configured || apiKey.trim()) && canEdit && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={testing}
                leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                onClick={() => void handleTestActive()}
              >
                Testar chave
              </Button>
            )}
          </div>
        )}

        <div className="space-y-2">
          <label className="block text-sm font-medium text-text-primary">
            Provedor de IA
          </label>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.keys(AI_PROVIDER_CATALOG) as AiProviderId[]).map((id) => {
              const active = provider === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleChangeProvider(id)}
                  className={`cursor-pointer rounded-2xl border p-3 text-left transition ${
                    active
                      ? "border-accent bg-accent-soft/40"
                      : "border-border-default bg-surface hover:border-border-strong"
                  }`}
                >
                  <p className="text-xs font-semibold text-text-primary">
                    {AI_PROVIDER_CATALOG[id].label}
                  </p>
                  <p className="mt-1 text-[11px] text-text-secondary">
                    Chave própria ({AI_PROVIDER_CATALOG[id].keyPlaceholder})
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Modelo"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={AI_PROVIDER_CATALOG[provider].defaultModel}
            disabled={!canEdit}
          />
          <Input
            label="Chave de API"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={
              connection?.keyLast4
                ? `Substituir chave atual (${connection.keyLast4})`
                : connection?.configured
                  ? "Substituir chave conectada"
                  : AI_PROVIDER_CATALOG[provider].keyPlaceholder
            }
            disabled={!canEdit}
            leftIcon={<KeyRound className="h-4 w-4" />}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-default pt-4">
          {canEdit && connection?.configured ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-error hover:bg-error-soft"
              leftIcon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={() => void handleRemoveCustomKey()}
            >
              Remover chave
            </Button>
          ) : (
            <Link
              href={ROUTES.configuracoesIa}
              onClick={onClose}
              className="text-xs font-medium text-accent hover:underline"
            >
              Configurar limites e recursos em Configurações → IA
            </Link>
          )}

          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Fechar
            </Button>
            {canEdit && (
              <Button type="submit" loading={saving}>
                Salvar e validar
              </Button>
            )}
          </div>
        </div>
      </form>
    </Modal>
  );
}
