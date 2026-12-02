"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";

export function DataRequestsPortalClient() {
  const { toast } = useToast();

  const [platform, setPlatform] = useState<"discord" | "telegram">("discord");
  const [memberIdentifier, setMemberIdentifier] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [requestType, setRequestType] = useState<
    "access" | "correction" | "deletion" | "opposition"
  >("access");
  const [details, setDetails] = useState("");

  // Desafio simples anti-spam no cliente + validado no servidor
  const [challengeA] = useState(() => 4);
  const [challengeB] = useState(() => 3);
  const [challengeAnswer, setChallengeAnswer] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [dueAt, setDueAt] = useState<string | null>(null);

  const [verifyCode, setVerifyCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      setSubmitting(true);
      const res = await fetch("/api/privacy/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform,
          memberIdentifier,
          contactEmail,
          requestType,
          details,
          challengeAnswer: challengeAnswer.trim(),
          challengeExpected: String(challengeA + challengeB),
        }),
      });
      const data = (await res.json()) as {
        requestId?: string;
        dueAt?: string;
        error?: string;
      };
      if (!res.ok || !data.requestId) {
        throw new Error(data.error || "Erro ao registrar pedido.");
      }

      setRequestId(data.requestId);
      setDueAt(data.dueAt ?? null);
      toast({
        type: "success",
        title: "Pedido registrado",
        description: "Enviamos um código de confirmação para seu e-mail.",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Não foi possível enviar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    if (!requestId) return;
    try {
      setVerifying(true);
      const res = await fetch("/api/privacy/requests/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, code: verifyCode.trim() }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Código incorreto.");
      setVerified(true);
      toast({
        type: "success",
        title: "Identidade verificada",
        description: "Sua solicitação foi encaminhada aos administradores.",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro na verificação",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setVerifying(false);
    }
  }

  if (verified) {
    return (
      <div className="rounded-3xl border border-success/30 bg-success-soft p-6 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-success" />
        <h2 className="mt-3 text-xl font-medium text-text-primary">
          Solicitação confirmada
        </h2>
        <p className="mt-2 text-sm text-text-secondary">
          Protocolo <code className="font-mono">{requestId}</code> validado. O
          administrador da comunidade responderá até{" "}
          <strong>
            {dueAt ? new Date(dueAt).toLocaleDateString("pt-BR") : "15 dias"}
          </strong>
          .
        </p>
      </div>
    );
  }

  if (requestId) {
    return (
      <form onSubmit={handleVerify} className="space-y-4">
        <div className="rounded-2xl border border-border-default bg-surface p-4 text-sm text-text-secondary">
          Enviamos um código de 6 dígitos para <strong>{contactEmail}</strong>{" "}
          (validade de 15 minutos, máximo de 5 tentativas). Informe-o abaixo
          para confirmar sua titularidade antes da entrega ou exclusão dos dados.
        </div>

        <Input
          label="Código de verificação"
          placeholder="Ex.: 482910"
          value={verifyCode}
          onChange={(e) => setVerifyCode(e.target.value)}
          required
        />

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="primary"
            loading={verifying}
            leftIcon={<ShieldCheck className="h-4 w-4" />}
          >
            Confirmar identidade
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setRequestId(null);
              setVerifyCode("");
            }}
          >
            Solicitar novo código
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-text-primary">
            Plataforma
          </label>
          <select
            value={platform}
            onChange={(e) =>
              setPlatform(e.target.value as "discord" | "telegram")
            }
            className="h-11 w-full rounded-full border border-border-default bg-primary px-4 text-sm text-text-primary"
          >
            <option value="discord">Discord</option>
            <option value="telegram">Telegram</option>
          </select>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-text-primary">
            Tipo de solicitação (Art. 18 LGPD)
          </label>
          <select
            value={requestType}
            onChange={(e) =>
              setRequestType(
                e.target.value as
                  | "access"
                  | "correction"
                  | "deletion"
                  | "opposition"
              )
            }
            className="h-11 w-full rounded-full border border-border-default bg-primary px-4 text-sm text-text-primary"
          >
            <option value="access">Acesso e cópia dos dados</option>
            <option value="correction">Correção de dados</option>
            <option value="deletion">Exclusão / anonimização</option>
            <option value="opposition">Oposição ao tratamento</option>
          </select>
        </div>
      </div>

      <Input
        label="Seu ID numérico ou @usuário na plataforma"
        placeholder="Ex.: @seuusuario ou 123456789012345678"
        value={memberIdentifier}
        onChange={(e) => setMemberIdentifier(e.target.value)}
        required
      />

      <Input
        label="E-mail de contato para retorno"
        type="email"
        placeholder="voce@email.com"
        value={contactEmail}
        onChange={(e) => setContactEmail(e.target.value)}
        required
      />

      <Textarea
        label="Detalhes adicionais (opcional)"
        placeholder="Informe o nome da comunidade ou observações sobre o pedido..."
        value={details}
        onChange={(e) => setDetails(e.target.value)}
      />

      <Input
        label={`Verificação anti-spam: quanto é ${challengeA} + ${challengeB}?`}
        placeholder="Digite o resultado"
        value={challengeAnswer}
        onChange={(e) => setChallengeAnswer(e.target.value)}
        required
      />

      <Button
        type="submit"
        variant="primary"
        loading={submitting}
        leftIcon={<Send className="h-4 w-4" />}
      >
        Enviar solicitação (prazo 15 dias)
      </Button>
    </form>
  );
}
