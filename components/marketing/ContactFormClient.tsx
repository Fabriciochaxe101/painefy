"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";

export function ContactFormClient({
  initialKind = "contact",
}: {
  initialKind?: "contact" | "enterprise_quote";
}) {
  const { toast } = useToast();
  const [kind, setKind] = useState<"contact" | "enterprise_quote">(initialKind);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [estimatedMembers, setEstimatedMembers] = useState("100000");
  const [estimatedCommunities, setEstimatedCommunities] = useState("25");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      setSending(true);
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          name,
          email,
          message,
          ...(kind === "enterprise_quote"
            ? {
                company: company.trim() || undefined,
                estimatedMembers: estimatedMembers
                  ? Math.max(1, Number(estimatedMembers))
                  : undefined,
                estimatedCommunities: estimatedCommunities
                  ? Math.max(1, Number(estimatedCommunities))
                  : undefined,
              }
            : {}),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao enviar.");
      setSent(true);
      toast({
        type: "success",
        title:
          kind === "enterprise_quote"
            ? "Solicitação Enterprise registrada"
            : "Mensagem enviada",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao enviar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <div className="rounded-2xl border border-success/30 bg-success-soft p-6 text-center">
        <CheckCircle2 className="mx-auto h-8 w-8 text-success" />
        <p className="mt-2 font-medium text-text-primary">
          {kind === "enterprise_quote"
            ? "Proposta Enterprise solicitada!"
            : "Recebemos seu contato!"}
        </p>
        <p className="mt-1 text-xs text-text-secondary">
          Retornaremos no e-mail informado assim que possível.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-text-secondary">Assunto</label>
        <select
          value={kind}
          onChange={(e) =>
            setKind(e.target.value as "contact" | "enterprise_quote")
          }
          className="h-11 w-full rounded-2xl border border-border-default bg-surface px-4 text-sm text-text-primary"
        >
          <option value="contact">Suporte / Dúvida geral</option>
          <option value="enterprise_quote">
            Proposta Enterprise (a partir de R$ 899/mês)
          </option>
        </select>
      </div>

      <Input
        label="Nome"
        placeholder="Seu nome"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
      />
      <Input
        label="E-mail"
        type="email"
        placeholder="voce@empresa.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
      />

      {kind === "enterprise_quote" && (
        <>
          <Input
            label="Empresa ou Comunidade"
            placeholder="Nome da organização"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Membros estimados"
              type="number"
              min={1000}
              value={estimatedMembers}
              onChange={(e) => setEstimatedMembers(e.target.value)}
            />
            <Input
              label="Comunidades estimadas"
              type="number"
              min={1}
              value={estimatedCommunities}
              onChange={(e) => setEstimatedCommunities(e.target.value)}
            />
          </div>
        </>
      )}

      <Textarea
        label="Mensagem"
        placeholder={
          kind === "enterprise_quote"
            ? "Conte sobre seus requisitos de comunidades, retenção, SLA ou múltiplos workspaces..."
            : "Como podemos ajudar?"
        }
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        required
      />
      <Button
        type="submit"
        variant="primary"
        loading={sending}
        leftIcon={<Send className="h-4 w-4" />}
      >
        {kind === "enterprise_quote"
          ? "Solicitar proposta Enterprise"
          : "Enviar mensagem"}
      </Button>
    </form>
  );
}
