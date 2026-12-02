"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

export function InviteAcceptClient({
  token,
  workspaceName,
  roleLabel,
  inviteEmail,
  currentEmail,
}: {
  token: string;
  workspaceName: string;
  roleLabel: string;
  inviteEmail: string;
  currentEmail: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [accepting, setAccepting] = useState(false);

  const emailMismatch =
    Boolean(currentEmail) &&
    Boolean(inviteEmail) &&
    currentEmail.toLowerCase() !== inviteEmail.toLowerCase();

  async function handleAccept() {
    try {
      setAccepting(true);
      const res = await fetch(`/api/invitations/${token}/accept`, {
        method: "POST",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao aceitar convite.");

      toast({
        type: "success",
        title: "Convite aceito",
        description: `Você agora faz parte de ${workspaceName}.`,
      });
      router.push(ROUTES.painel);
      router.refresh();
    } catch (err) {
      toast({
        type: "error",
        title: "Não foi possível aceitar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setAccepting(false);
    }
  }

  return (
    <div className="mt-6 space-y-5">
      <div>
        <h1 className="text-2xl font-light text-text-primary">
          Convite para {workspaceName}
        </h1>
        <p className="mt-2 text-sm text-text-secondary">
          Você foi convidado para atuar com o papel de{" "}
          <strong className="text-text-primary">{roleLabel}</strong>.
        </p>
      </div>

      {emailMismatch && (
        <div className="rounded-2xl border border-warning/30 bg-warning-soft p-3 text-xs text-text-primary">
          Este convite foi emitido para <strong>{inviteEmail}</strong>, mas você
          está autenticado como <strong>{currentEmail}</strong>.
        </div>
      )}

      <Button
        variant="primary"
        fullWidth
        loading={accepting}
        disabled={emailMismatch}
        leftIcon={<Check className="h-4 w-4" />}
        onClick={handleAccept}
      >
        Aceitar e entrar no workspace
      </Button>
    </div>
  );
}
