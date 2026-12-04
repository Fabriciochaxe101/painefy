"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { ROUTES } from "@/lib/routes";

interface FlowSettingsData {
  dominios_permitidos: string[];
  aviso_privacidade_padrao: string;
  secret_prefix: string | null;
  updated_at: string | null;
}

export function FlowsSettingsClient({ canManage }: { canManage: boolean }) {
  const { toast: rawToast } = useToast();
  const toast = useCallback(
    (type: "success" | "error" | "info", title: string) =>
      rawToast({ type, title }),
    [rawToast]
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [domains, setDomains] = useState<string[]>([]);
  const [newDomain, setNewDomain] = useState("");
  const [privacyNotice, setPrivacyNotice] = useState("");
  const [secretPrefix, setSecretPrefix] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const load = useCallback(async (swr = false) => {
    const cacheKey = "settings_flows";
    if (swr) {
      const hit = readPanelCache<FlowSettingsData>(cacheKey, 60_000);
      if (hit) {
        setDomains(hit.data.dominios_permitidos ?? []);
        setPrivacyNotice(hit.data.aviso_privacidade_padrao ?? "");
        setSecretPrefix(hit.data.secret_prefix ?? null);
        setLoading(false);
        if (hit.isFresh) return;
      } else {
        setLoading(true);
      }
    } else {
      setLoading(true);
    }
    try {
      const res = await fetch("/api/flows/settings", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Erro ao carregar configurações de fluxos.");
        return;
      }
      const s: FlowSettingsData = data.settings;
      setDomains(s.dominios_permitidos ?? []);
      setPrivacyNotice(s.aviso_privacidade_padrao ?? "");
      setSecretPrefix(s.secret_prefix ?? null);
      writePanelCache(cacheKey, s);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load(true);
  }, [load]);

  const handleAddDomain = () => {
    const clean = newDomain
      .trim()
      .replace(/^https?:\/\//i, "")
      .split("/")[0]
      .toLowerCase();
    if (!clean || clean.length < 3 || !clean.includes(".")) {
      toast("error", "Informe um domínio válido (ex: api.seusite.com.br).");
      return;
    }
    if (!domains.includes(clean)) {
      setDomains((prev) => [...prev, clean]);
    }
    setNewDomain("");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/flows/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dominios_permitidos: domains,
          aviso_privacidade_padrao: privacyNotice,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Não foi possível salvar.");
        return;
      }
      setDomains(data.settings.dominios_permitidos ?? []);
      toast("success", "Configurações de fluxos salvas.");
    } finally {
      setSaving(false);
    }
  };

  const handleRotateSecret = async () => {
    setRotating(true);
    try {
      const res = await fetch("/api/flows/settings", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast("error", data.error ?? "Erro ao gerar segredo.");
        return;
      }
      setRevealedSecret(data.signingSecret);
      setSecretPrefix(data.secretPrefix);
      toast(
        "success",
        "Novo segredo HMAC-SHA256 gerado! Copie agora, pois ele não será exibido novamente."
      );
    } finally {
      setRotating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
          Configurações de Fluxos
        </h1>
        <p className="mt-1 text-sm text-text-secondary">
          Allowlist de domínios HTTPS para requisições externas, assinatura HMAC-SHA256 e aviso padrão de privacidade (LGPD).
        </p>
      </div>

      <SettingsNav />

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Allowlist de domínios */}
          <Card className="space-y-4 p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-text-primary">
                  <Globe className="h-4 w-4 text-accent" />
                  Domínios externos permitidos (HTTPS)
                </h2>
                <p className="mt-1 text-xs text-text-secondary">
                  Qualquer passo <code className="text-text-primary">requisição HTTP</code> só pode chamar domínios desta lista (além da proteção anti-SSRF contra IPs internos).
                </p>
              </div>
              <Link
                href="/docs/fluxos"
                className="shrink-0 text-xs font-medium text-accent hover:underline"
              >
                Ver docs
              </Link>
            </div>

            {canManage ? (
              <div className="flex gap-2">
                <Input
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value)}
                  placeholder="api.seusite.com.br"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddDomain();
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  leftIcon={<Plus className="h-4 w-4" />}
                  onClick={handleAddDomain}
                >
                  Adicionar
                </Button>
              </div>
            ) : null}

            {domains.length === 0 ? (
              <div className="rounded-xl border border-border-default bg-surface p-4 text-xs text-text-secondary">
                Nenhum domínio configurado ainda. Adicione o domínio do seu backend externo ou defina os domínios permitidos dentro do próprio fluxo.
              </div>
            ) : (
              <ul className="space-y-2">
                {domains.map((domain) => (
                  <li
                    key={domain}
                    className="flex items-center justify-between rounded-xl border border-border-default bg-surface px-3 py-2 text-xs"
                  >
                    <code className="font-medium text-text-primary">{domain}</code>
                    {canManage ? (
                      <button
                        type="button"
                        onClick={() =>
                          setDomains((prev) => prev.filter((d) => d !== domain))
                        }
                        className="rounded p-1 text-text-secondary hover:text-error"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Assinatura HMAC */}
          <Card className="space-y-4 p-6">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-text-primary">
                <KeyRound className="h-4 w-4 text-accent" />
                Assinatura X-Painefy-Signature
              </h2>
              <p className="mt-1 text-xs text-text-secondary">
                Todas as chamadas enviadas ao seu sistema externo incluem o cabeçalho{" "}
                <code className="text-text-primary">X-Painefy-Signature: sha256=...</code>{" "}
                para o seu servidor confirmar autenticidade.
              </p>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-border-default bg-surface px-4 py-3 text-xs">
              <div>
                <p className="font-medium text-text-primary">Estado do segredo</p>
                <p className="text-text-secondary">
                  {secretPrefix
                    ? `Ativo (${secretPrefix}...)`
                    : "Ainda não gerado para este workspace"}
                </p>
              </div>
              <Badge variant={secretPrefix ? "success" : "warning"}>
                {secretPrefix ? "Configurado" : "Pendente"}
              </Badge>
            </div>

            {revealedSecret ? (
              <div className="space-y-2 rounded-xl border border-success/40 bg-success-soft p-3 text-xs">
                <p className="font-semibold text-text-primary">
                  Copie seu segredo agora (exibido 1 única vez):
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 break-all rounded bg-primary px-2.5 py-1.5 text-[11px] text-text-primary">
                    {revealedSecret}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard.writeText(revealedSecret);
                      setCopiedSecret(true);
                      setTimeout(() => setCopiedSecret(false), 2000);
                    }}
                  >
                    {copiedSecret ? (
                      <Check className="h-3.5 w-3.5 text-success" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </div>
              </div>
            ) : null}

            {canManage ? (
              <Button
                type="button"
                variant="secondary"
                loading={rotating}
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={handleRotateSecret}
              >
                {secretPrefix ? "Rotacionar segredo HMAC" : "Gerar segredo HMAC"}
              </Button>
            ) : null}
          </Card>

          {/* Aviso de privacidade LGPD padrão */}
          <Card className="space-y-4 p-6 lg:col-span-2">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-text-primary">
                <ShieldCheck className="h-4 w-4 text-accent" />
                Aviso padrão de privacidade e retenção (LGPD)
              </h2>
              <p className="mt-1 text-xs text-text-secondary">
                Texto exibido antes da coleta de dados pessoais quando{" "}
                <code className="text-text-primary">consentimento_obrigatorio</code> estiver ativado.
              </p>
            </div>

            <textarea
              rows={3}
              disabled={!canManage}
              value={privacyNotice}
              onChange={(e) => setPrivacyNotice(e.target.value)}
              className="w-full rounded-input border border-border-default bg-surface px-3.5 py-2.5 text-sm text-text-primary focus:border-accent focus:outline-none disabled:opacity-60"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Link
                href={ROUTES.fluxos}
                className="text-xs font-medium text-accent hover:underline"
              >
                Voltar para Fluxos de conversa
              </Link>
              {canManage ? (
                <Button type="button" loading={saving} onClick={handleSave}>
                  Salvar configurações
                </Button>
              ) : null}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
