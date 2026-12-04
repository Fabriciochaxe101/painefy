"use client";

import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Send, ShieldCheck, Webhook } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import type { FlowDefinition, FlowStep } from "@/lib/flows/shared";

interface ChatMessage {
  id: string;
  role: "bot" | "user" | "system";
  text: string;
  buttons?: Array<{ label: string; action: string }>;
  pixCode?: string;
  checkoutUrl?: string;
}

function interpolateClient(
  template: string,
  vars: Record<string, unknown>
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_, key: string) => {
    const val = vars[key];
    return val === undefined || val === null ? "" : String(val);
  });
}

function validateAnswer(
  step: Extract<FlowStep, { tipo: "perguntar" }>,
  raw: string
): { ok: true; value: string | number | boolean } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed && step.obrigatorio !== false) {
    return { ok: false, error: "Este campo é obrigatório." };
  }
  switch (step.subtipo) {
    case "inteiro": {
      if (!/^-?\d+$/.test(trimmed)) {
        return { ok: false, error: "Informe um número inteiro válido." };
      }
      const n = Number(trimmed);
      if (step.min !== undefined && n < step.min) {
        return { ok: false, error: `Valor mínimo permitido: ${step.min}.` };
      }
      if (step.max !== undefined && n > step.max) {
        return { ok: false, error: `Valor máximo permitido: ${step.max}.` };
      }
      return { ok: true, value: n };
    }
    case "numero": {
      const n = Number(trimmed.replace(",", "."));
      if (!Number.isFinite(n)) {
        return { ok: false, error: "Informe um número válido." };
      }
      return { ok: true, value: n };
    }
    case "email": {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
        return { ok: false, error: "Informe um e-mail válido." };
      }
      return { ok: true, value: trimmed.toLowerCase() };
    }
    case "telefone_br": {
      const digits = trimmed.replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 13) {
        return { ok: false, error: "Informe um telefone brasileiro com DDD." };
      }
      return { ok: true, value: digits };
    }
    case "sim_nao": {
      const low = trimmed.toLowerCase();
      if (["sim", "s", "yes", "1", "true"].includes(low)) {
        return { ok: true, value: true };
      }
      if (["nao", "não", "n", "no", "0", "false"].includes(low)) {
        return { ok: true, value: false };
      }
      return { ok: false, error: "Responda Sim ou Não." };
    }
    case "url": {
      try {
        const u = new URL(trimmed);
        if (u.protocol !== "https:" && u.protocol !== "http:") {
          return { ok: false, error: "Informe uma URL https:// ou http:// válida." };
        }
        return { ok: true, value: u.toString() };
      } catch {
        return { ok: false, error: "Informe uma URL https:// ou http:// válida." };
      }
    }
    default:
      return { ok: true, value: trimmed };
  }
}

export function FlowChatSimulator({
  definition,
}: {
  definition: FlowDefinition;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [vars, setVars] = useState<Record<string, unknown>>({
    "member.username": "visitante_teste",
    "member.external_id": "123456789",
    "community.name": "Comunidade Exemplo",
  });
  const [currentStepId, setCurrentStepId] = useState<string | null>(null);
  const [phase, setPhase] = useState<
    "consent" | "running" | "waiting_event" | "finished"
  >("consent");
  const [inputValue, setInputValue] = useState("");

  const findNextId = useCallback(
    (step: FlowStep): string | null => {
      if (
        step.tipo !== "condicao" &&
        step.tipo !== "fim" &&
        step.next_passo
      ) {
        return step.next_passo;
      }
      const idx = definition.passos.findIndex((s) => s.id === step.id);
      return idx >= 0 && idx + 1 < definition.passos.length
        ? definition.passos[idx + 1].id
        : null;
    },
    [definition.passos]
  );

  const runFromStep = useCallback(
    (
      startId: string | null,
      currentVars: Record<string, unknown>,
      currentMsgs: ChatMessage[]
    ) => {
      let stepId = startId;
      const nextMsgs = [...currentMsgs];
      const nextVars = { ...currentVars };
      let guard = 0;

      while (stepId && guard < 30) {
        guard += 1;
        const step = definition.passos.find((s) => s.id === stepId);
        if (!step) {
          stepId = null;
          break;
        }

        if (step.tipo === "mensagem") {
          const btns = (step.botoes ?? []).map((b, i) => ({
            label: b.label,
            action: `msg_btn:${b.next_passo ?? findNextId(step) ?? "__end__"}:${i}`,
          }));
          nextMsgs.push({
            id: `${step.id}-${guard}`,
            role: "bot",
            text: interpolateClient(step.texto, nextVars),
            buttons: btns.length > 0 ? btns : undefined,
          });
          if (btns.length > 0) {
            setMessages(nextMsgs);
            setVars(nextVars);
            setCurrentStepId(step.id);
            setPhase("running");
            return;
          }
          stepId = findNextId(step);
          continue;
        }

        if (step.tipo === "perguntar") {
          const btns =
            step.subtipo === "escolha" || step.subtipo === "multi_escolha"
              ? (step.opcoes ?? []).map((o) => ({
                  label: o.label,
                  action: `answer:${o.valor}`,
                }))
              : step.subtipo === "sim_nao"
                ? [
                    { label: "Sim", action: "answer:sim" },
                    { label: "Não", action: "answer:nao" },
                  ]
                : undefined;

          nextMsgs.push({
            id: `${step.id}-${guard}`,
            role: "bot",
            text: interpolateClient(step.rotulo, nextVars),
            buttons: btns,
          });
          setMessages(nextMsgs);
          setVars(nextVars);
          setCurrentStepId(step.id);
          setPhase("running");
          return;
        }

        if (step.tipo === "condicao") {
          const left = nextVars[step.var];
          const right = step.valor ?? "";
          let matched = false;
          switch (step.operador) {
            case "igual":
              matched = String(left ?? "").toLowerCase() === String(right).toLowerCase();
              break;
            case "diferente":
              matched = String(left ?? "").toLowerCase() !== String(right).toLowerCase();
              break;
            case "contem":
              matched = String(left ?? "").toLowerCase().includes(String(right).toLowerCase());
              break;
            case "maior":
              matched = Number(left) > Number(right);
              break;
            case "menor":
              matched = Number(left) < Number(right);
              break;
            case "existe":
              matched = left !== undefined && left !== null && String(left).trim() !== "";
              break;
          }
          nextMsgs.push({
            id: `${step.id}-${guard}`,
            role: "system",
            text: `Condição [${step.var} ${step.operador} ${String(right)}]: ${
              matched ? "VERDADEIRO" : "FALSO"
            }`,
          });
          stepId = matched ? step.then_passo : step.else_passo;
          continue;
        }

        if (step.tipo === "requisicao_http") {
          const simRef = `SIM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
          nextVars[step.output_map?.reference ?? "reference"] = simRef;
          nextVars[step.output_map?.pix_code ?? "pix_code"] =
            `00020126580014BR.GOV.BCB.PIX0114+55119999999995204000053039865802BR5912PAINEFY_SIM6009SAO_PAULO62070503${simRef.slice(0, 6)}6304ABCD`;
          nextVars[step.output_map?.checkout_url ?? "checkout_url"] =
            `https://checkout-externo.exemplo/pedido/${simRef}`;
          nextVars[step.output_map?.expires_at ?? "expires_at"] = new Date(
            Date.now() + 15 * 60_000
          ).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
          nextMsgs.push({
            id: `${step.id}-${guard}`,
            role: "system",
            text: `Simulação HTTP POST ${step.url} -> retornou ref ${simRef}`,
          });
          stepId = findNextId(step);
          continue;
        }

        if (step.tipo === "mostrar_cobranca_externa") {
          const pixCode = String(nextVars[step.pix_code_var ?? "pix_code"] ?? "");
          const checkoutUrl = String(
            nextVars[step.checkout_url_var ?? "checkout_url"] ?? ""
          );
          nextMsgs.push({
            id: `${step.id}-${guard}`,
            role: "bot",
            text: `${step.titulo ?? "Pagamento externo"}\n${interpolateClient(
              step.texto ?? "Use o código Pix copia e cola ou abra o link externo.",
              nextVars
            )}`,
            pixCode: pixCode || undefined,
            checkoutUrl: checkoutUrl || undefined,
            buttons: step.mostrar_botao_ja_paguei
              ? [
                  {
                    label: "Já paguei",
                    action: `paid:${step.ja_paguei_passo ?? findNextId(step) ?? "__end__"}`,
                  },
                ]
              : undefined,
          });
          if (step.mostrar_botao_ja_paguei) {
            setMessages(nextMsgs);
            setVars(nextVars);
            setCurrentStepId(step.id);
            setPhase("running");
            return;
          }
          stepId = findNextId(step);
          continue;
        }

        if (step.tipo === "aguardar_evento") {
          nextMsgs.push({
            id: `${step.id}-${guard}`,
            role: "system",
            text: `Aguardando webhook externo "${step.evento}" para referência ${String(
              nextVars[step.referencia_var ?? "reference"] ?? "-"
            )} (timeout ${step.timeout_minutos ?? 15}m).`,
          });
          setMessages(nextMsgs);
          setVars(nextVars);
          setCurrentStepId(step.id);
          setPhase("waiting_event");
          return;
        }

        if (step.tipo === "acoes") {
          nextMsgs.push({
            id: `${step.id}-${guard}`,
            role: "system",
            text: `Ações executadas: ${step.acoes.map((a) => a.type).join(", ")}`,
          });
          stepId = findNextId(step);
          continue;
        }

        if (step.tipo === "fim") {
          if (step.texto) {
            nextMsgs.push({
              id: `${step.id}-${guard}`,
              role: "bot",
              text: interpolateClient(step.texto, nextVars),
            });
          }
          nextMsgs.push({
            id: `end-${guard}`,
            role: "system",
            text: "Sessão concluída (dados temporários agendados para limpeza).",
          });
          setMessages(nextMsgs);
          setVars(nextVars);
          setCurrentStepId(null);
          setPhase("finished");
          return;
        }
      }

      nextMsgs.push({
        id: `done-${Date.now()}`,
        role: "system",
        text: "Fluxo finalizado.",
      });
      setMessages(nextMsgs);
      setVars(nextVars);
      setCurrentStepId(null);
      setPhase("finished");
    },
    [definition.passos, findNextId]
  );

  const reset = useCallback(() => {
    const initialVars: Record<string, unknown> = {
      "member.username": "visitante_teste",
      "member.external_id": "123456789",
      "community.name": "Comunidade Exemplo",
    };
    const needConsent = definition.config?.consentimento_obrigatorio !== false;
    if (needConsent) {
      setVars(initialVars);
      setPhase("consent");
      setCurrentStepId(definition.passos[0]?.id ?? null);
      setMessages([
        {
          id: "privacy-notice",
          role: "bot",
          text:
            definition.config?.aviso_privacidade ??
            "Seus dados informados neste fluxo serão utilizados apenas para esta solicitação.",
          buttons: [
            { label: "Aceitar e continuar", action: "consent:accept" },
            { label: "Cancelar", action: "consent:decline" },
          ],
        },
      ]);
    } else {
      const firstId = definition.passos[0]?.id ?? null;
      runFromStep(firstId, initialVars, []);
    }
  }, [definition.config, definition.passos, runFromStep]);

  useEffect(() => {
    reset();
  }, [reset]);

  const handleAction = (action: string) => {
    if (action === "consent:accept") {
      const nextMsgs: ChatMessage[] = [
        ...messages,
        { id: `u-${Date.now()}`, role: "user", text: "Aceitar e continuar" },
      ];
      runFromStep(definition.passos[0]?.id ?? null, vars, nextMsgs);
      return;
    }

    if (action === "consent:decline") {
      setMessages((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, role: "user", text: "Cancelar" },
        { id: `s-${Date.now()}`, role: "system", text: "Sessão cancelada pelo usuário." },
      ]);
      setPhase("finished");
      return;
    }

    if (action.startsWith("msg_btn:") || action.startsWith("paid:")) {
      const target = action.split(":")[1];
      const nextMsgs: ChatMessage[] = [
        ...messages,
        {
          id: `u-${Date.now()}`,
          role: "user",
          text: action.startsWith("paid:") ? "Já paguei" : "Botão clicado",
        },
      ];
      runFromStep(target === "__end__" ? null : target, vars, nextMsgs);
      return;
    }

    if (action.startsWith("answer:") && currentStepId) {
      submitAnswer(action.slice("answer:".length));
    }
  };

  const submitAnswer = (raw: string) => {
    const step = definition.passos.find((s) => s.id === currentStepId);
    if (!step || step.tipo !== "perguntar") return;
    const check = validateAnswer(step, raw);
    const nextMsgs: ChatMessage[] = [
      ...messages,
      { id: `u-${Date.now()}`, role: "user", text: raw },
    ];
    if (!check.ok) {
      nextMsgs.push({
        id: `err-${Date.now()}`,
        role: "bot",
        text: step.mensagem_erro || check.error,
      });
      setMessages(nextMsgs);
      return;
    }
    const nextVars = { ...vars, [step.chave]: check.value };
    runFromStep(findNextId(step), nextVars, nextMsgs);
  };

  const simulateExternalEvent = () => {
    const step = definition.passos.find((s) => s.id === currentStepId);
    if (!step || step.tipo !== "aguardar_evento") return;
    const nextMsgs: ChatMessage[] = [
      ...messages,
      {
        id: `ev-${Date.now()}`,
        role: "system",
        text: `Webhook externo "${step.evento}" recebido (status=aprovado)!`,
      },
    ];
    runFromStep(findNextId(step), vars, nextMsgs);
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_0.8fr]">
      {/* Janela de chat simulada */}
      <div className="flex h-[520px] flex-col overflow-hidden rounded-card border border-border-default bg-primary">
        <div className="flex items-center justify-between border-b border-border-default bg-surface px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-accent" />
            <span className="text-xs font-semibold text-text-primary">
              Simulador local (modo ensaio — sem chamadas externas reais)
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={reset}
          >
            Reiniciar
          </Button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {messages.map((m) => (
            <div
              key={m.id}
              className={
                m.role === "user"
                  ? "ml-auto max-w-[82%] rounded-2xl bg-accent px-3.5 py-2.5 text-xs text-text-on-dark"
                  : m.role === "system"
                    ? "rounded-xl border border-border-default bg-surface px-3 py-2 text-[11px] text-text-secondary"
                    : "max-w-[88%] space-y-2 rounded-2xl border border-border-default bg-surface px-3.5 py-2.5 text-xs text-text-primary"
              }
            >
              <p className="whitespace-pre-wrap leading-relaxed">{m.text}</p>
              {m.pixCode ? (
                <div className="rounded-xl border border-border-default bg-primary p-2.5">
                  <p className="text-[10px] font-medium text-text-secondary">
                    QR Code + Pix copia e cola simulado:
                  </p>
                  <code className="mt-1 block break-all text-[10px] text-accent">
                    {m.pixCode}
                  </code>
                </div>
              ) : null}
              {m.checkoutUrl ? (
                <p className="text-[11px] text-accent underline">
                  Link externo: {m.checkoutUrl}
                </p>
              ) : null}
              {m.buttons && m.buttons.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {m.buttons.map((b) => (
                    <button
                      key={b.action}
                      type="button"
                      onClick={() => handleAction(b.action)}
                      className="rounded-full border border-border-default bg-primary px-3 py-1 text-[11px] font-medium text-text-primary transition hover:border-accent hover:text-accent"
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>

        <div className="border-t border-border-default bg-surface p-3">
          {phase === "waiting_event" ? (
            <Button
              type="button"
              fullWidth
              variant="primary"
              leftIcon={<Webhook className="h-4 w-4" />}
              onClick={simulateExternalEvent}
            >
              Simular confirmação do site externo
            </Button>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!inputValue.trim()) return;
                submitAnswer(inputValue);
                setInputValue("");
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={inputValue}
                disabled={phase !== "running"}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={
                  phase === "consent"
                    ? "Clique em Aceitar e continuar acima"
                    : phase === "finished"
                      ? "Simulação encerrada — clique em Reiniciar"
                      : "Digite uma resposta simulada..."
                }
                className="flex-1 rounded-input border border-border-default bg-primary px-3 py-2 text-xs text-text-primary disabled:opacity-50"
              />
              <Button
                type="submit"
                size="sm"
                disabled={phase !== "running" || !inputValue.trim()}
              >
                <Send className="h-3.5 w-3.5" />
              </Button>
            </form>
          )}
        </div>
      </div>

      {/* Inspetor de variáveis */}
      <div className="rounded-card border border-border-default bg-primary p-4">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            Estado da sessão simulada
          </h4>
          <Badge variant="neutral" className="px-2 py-0.5 text-[10px]">
            {phase}
          </Badge>
        </div>
        <div className="mt-3 space-y-2">
          {Object.entries(vars).map(([key, val]) => (
            <div
              key={key}
              className="flex items-start justify-between gap-2 rounded-xl bg-surface px-3 py-2 text-xs"
            >
              <code className="font-medium text-accent">{`{{${key}}}`}</code>
              <span className="truncate text-text-secondary">{String(val)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
