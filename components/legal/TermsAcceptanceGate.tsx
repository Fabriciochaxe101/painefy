"use client";

import { useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import { ROUTES } from "@/lib/routes";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

export function TermsAcceptanceGate({
  requiresAcceptance,
}: {
  requiresAcceptance: boolean;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(requiresAcceptance);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  async function handleAccept() {
    try {
      setSaving(true);
      const res = await fetch("/api/legal/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document: "bundle" }),
      });
      if (!res.ok) throw new Error("Não foi possível registrar o aceite.");
      setOpen(false);
      toast({
        type: "success",
        title: "Aceite registrado",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {}}
      title="Atualização dos Termos e Privacidade"
      description={`Versão vigente: ${LEGAL_CONFIG.termsVersion}. Para continuar usando o painel, confirme a leitura dos documentos atualizados.`}
      size="sm"
      footer={
        <Button
          variant="primary"
          fullWidth
          disabled={!checked}
          loading={saving}
          leftIcon={<ShieldCheck className="h-4 w-4" />}
          onClick={handleAccept}
        >
          Confirmar e continuar
        </Button>
      }
    >
      <div className="space-y-4 text-sm text-text-secondary">
        <p>
          Leia os{" "}
          <Link
            href={ROUTES.termos}
            target="_blank"
            className="font-medium text-accent hover:underline"
          >
            Termos de Uso
          </Link>{" "}
          e a{" "}
          <Link
            href={ROUTES.privacidade}
            target="_blank"
            className="font-medium text-accent hover:underline"
          >
            Política de Privacidade (LGPD)
          </Link>
          .
        </p>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border-default bg-surface p-3 text-xs text-text-primary">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-accent"
          />
          <span>
            Li e aceito os Termos de Uso e a Política de Privacidade.
          </span>
        </label>
      </div>
    </Modal>
  );
}
