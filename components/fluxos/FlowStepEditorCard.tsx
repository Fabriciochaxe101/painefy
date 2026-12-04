"use client";

import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Flag,
  GitBranch,
  Globe,
  GripVertical,
  HelpCircle,
  MessageSquare,
  Plus,
  QrCode,
  Trash2,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/utils";
import {
  ALLOWED_FLOW_STEP_ACTIONS,
  PERGUNTAR_SUBTYPES,
  isForbiddenCardField,
  type FlowActionItem,
  type FlowStep,
  type PerguntarSubtype,
} from "@/lib/flows/shared";

const STEP_META: Record<
  FlowStep["tipo"],
  { label: string; badge: string; icon: typeof MessageSquare }
> = {
  mensagem: {
    label: "Mensagem",
    badge: "neutral",
    icon: MessageSquare,
  },
  perguntar: {
    label: "Perguntar",
    badge: "primary",
    icon: HelpCircle,
  },
  condicao: {
    label: "Condição",
    badge: "warning",
    icon: GitBranch,
  },
  requisicao_http: {
    label: "Requisição HTTP",
    badge: "primary",
    icon: Globe,
  },
  mostrar_cobranca_externa: {
    label: "Cobrança externa",
    badge: "success",
    icon: QrCode,
  },
  aguardar_evento: {
    label: "Aguardar evento",
    badge: "warning",
    icon: Clock,
  },
  acoes: {
    label: "Executar ações",
    badge: "primary",
    icon: Zap,
  },
  fim: {
    label: "Fim",
    badge: "neutral",
    icon: Flag,
  },
};

const SUBTYPE_LABELS: Record<PerguntarSubtype, string> = {
  texto: "Texto livre",
  numero: "Número decimal",
  inteiro: "Número inteiro",
  escolha: "Múltipla escolha (botões)",
  multi_escolha: "Seleção múltipla (várias opções)",
  telefone_br: "Telefone (BR)",
  email: "E-mail",
  url: "Link / URL (https://)",
  sim_nao: "Sim ou Não",
};

const ACTION_LABELS: Record<(typeof ALLOWED_FLOW_STEP_ACTIONS)[number], string> = {
  add_role: "Adicionar cargo (Discord)",
  remove_role: "Remover cargo (Discord)",
  send_dm: "Enviar mensagem privada (DM)",
  create_invite_link: "Gerar link de convite",
  emit_event: "Emitir evento interno / Webhook",
  call_webhook: "Chamar webhook HTTP (HTTPS)",
  create_ticket: "Abrir ticket no painel",
};

interface ChannelOption {
  id: string;
  community_id: string;
  name: string;
  type: string;
}

interface FlowStepEditorCardProps {
  step: FlowStep;
  index: number;
  total: number;
  allStepIds: string[];
  availableVars: string[];
  channels: ChannelOption[];
  isDragging?: boolean;
  onChange: (updated: FlowStep) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onMove: (direction: -1 | 1) => void;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent<HTMLDivElement>) => void;
  onDrop: () => void;
}

export function FlowStepEditorCard({
  step,
  index,
  total,
  allStepIds,
  availableVars,
  channels,
  isDragging,
  onChange,
  onDelete,
  onDuplicate,
  onMove,
  onDragStart,
  onDragOver,
  onDrop,
}: FlowStepEditorCardProps) {
  const [expanded, setExpanded] = useState(index < 4);
  const meta = STEP_META[step.tipo];
  const Icon = meta.icon;

  const otherStepIds = allStepIds.filter((id) => id !== step.id);

  function getSummary(): string {
    switch (step.tipo) {
      case "mensagem":
        return step.texto.slice(0, 72) || "Sem texto definido";
      case "perguntar":
        return `${step.chave} (${SUBTYPE_LABELS[step.subtipo]}) — ${step.rotulo.slice(0, 56)}`;
      case "condicao":
        return `Se {{${step.var}}} ${step.operador} ${step.valor ?? ""} -> ${step.then_passo} / ${step.else_passo}`;
      case "requisicao_http":
        return `POST ${step.url || "https://..."}`;
      case "mostrar_cobranca_externa":
        return `${step.titulo || "Pagamento externo"} ({{${step.pix_code_var ?? "pix_code"}}})`;
      case "aguardar_evento":
        return `Evento "${step.evento}" · timeout ${step.timeout_minutos ?? 15}m`;
      case "acoes":
        return `${step.acoes.length} ação(ões): ${step.acoes.map((a) => a.type).join(", ")}`;
      case "fim":
        return step.texto?.slice(0, 72) || "Encerra a sessão e limpa dados temporários";
    }
  }

  const hasForbiddenField =
    step.tipo === "perguntar" &&
    (isForbiddenCardField(step.chave) || isForbiddenCardField(step.rotulo));

  const appendVarToText = (field: "texto" | "rotulo", variable: string) => {
    const token = `{{${variable}}}`;
    if (step.tipo === "mensagem" || step.tipo === "mostrar_cobranca_externa" || step.tipo === "fim") {
      const current = step.texto ?? "";
      onChange({ ...step, texto: `${current}${current && !current.endsWith(" ") ? " " : ""}${token}` });
    } else if (step.tipo === "perguntar" && field === "rotulo") {
      onChange({ ...step, rotulo: `${step.rotulo} ${token}`.trim() });
    }
  };

  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={cn(
        "rounded-card border bg-primary transition",
        isDragging
          ? "border-accent opacity-70 shadow-lg"
          : "border-border-default hover:border-border-strong"
      )}
    >
      {/* Cabeçalho do card */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            className="cursor-grab text-text-secondary hover:text-text-primary active:cursor-grabbing"
            title="Arraste para reordenar"
          >
            <GripVertical className="h-4 w-4" />
          </span>

          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface text-xs font-semibold text-text-secondary">
            {index + 1}
          </span>

          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-soft-text">
            <Icon className="h-4 w-4" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={
                  meta.badge as "neutral" | "primary" | "success" | "warning"
                }
                className="px-2 py-0.5 text-[10px]"
              >
                {meta.label}
              </Badge>
              <code className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-text-secondary">
                {step.id}
              </code>
              {hasForbiddenField ? (
                <Badge variant="error" className="px-2 py-0.5 text-[10px]">
                  Campo proibido (cartão)
                </Badge>
              ) : null}
            </div>
            <p className="mt-0.5 truncate text-xs text-text-secondary">
              {getSummary()}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={index === 0}
            className="rounded-lg p-1.5 text-text-secondary transition hover:bg-surface hover:text-text-primary disabled:opacity-30"
            title="Mover para cima"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={index === total - 1}
            className="rounded-lg p-1.5 text-text-secondary transition hover:bg-surface hover:text-text-primary disabled:opacity-30"
            title="Mover para baixo"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            className="rounded-lg p-1.5 text-text-secondary transition hover:bg-surface hover:text-text-primary"
            title="Duplicar passo"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="rounded-lg p-1.5 text-text-secondary transition hover:bg-error-soft hover:text-error"
            title="Remover passo"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="ml-1 rounded-lg border border-border-default bg-surface px-2 py-1 text-xs text-text-primary transition hover:border-border-strong"
          >
            {expanded ? (
              <span className="inline-flex items-center gap-1">
                Fechar <ChevronUp className="h-3.5 w-3.5" />
              </span>
            ) : (
              <span className="inline-flex items-center gap-1">
                Editar <ChevronDown className="h-3.5 w-3.5" />
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Editor expandido */}
      {expanded ? (
        <div className="space-y-4 border-t border-border-default bg-surface/60 p-4 text-sm">
          {/* ID do passo + próximo passo padrão */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs font-medium text-text-secondary">
                ID do passo (único)
              </span>
              <input
                type="text"
                value={step.id}
                onChange={(e) =>
                  onChange({
                    ...step,
                    id: e.target.value.replace(/[^a-zA-Z0-9_-]/g, "_"),
                  })
                }
                className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs text-text-primary focus:border-accent focus:outline-none"
              />
            </label>

            {step.tipo !== "condicao" && step.tipo !== "fim" ? (
              <label className="space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Próximo passo
                </span>
                <select
                  value={step.next_passo ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...step,
                      next_passo: e.target.value || undefined,
                    })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs text-text-primary focus:border-accent focus:outline-none"
                >
                  <option value="">Seguinte na ordem automática</option>
                  {otherStepIds.map((id) => (
                    <option key={id} value={id}>
                      Ir para: {id}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          {/* Barra de variáveis {{...}} */}
          {step.tipo === "mensagem" ||
          step.tipo === "perguntar" ||
          step.tipo === "mostrar_cobranca_externa" ||
          step.tipo === "fim" ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-text-secondary">
                Inserir variável:
              </span>
              {availableVars.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() =>
                    appendVarToText(
                      step.tipo === "perguntar" ? "rotulo" : "texto",
                      v
                    )
                  }
                  className="rounded-full border border-border-default bg-primary px-2 py-0.5 text-[11px] text-accent transition hover:border-accent"
                >
                  {`{{${v}}}`}
                </button>
              ))}
            </div>
          ) : null}

          {/* MENSAGEM */}
          {step.tipo === "mensagem" ? (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Texto enviado ao membro
                </span>
                <textarea
                  rows={3}
                  value={step.texto}
                  onChange={(e) => onChange({ ...step, texto: e.target.value })}
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs text-text-primary focus:border-accent focus:outline-none"
                  placeholder="Olá {{member.username}}! Vamos começar..."
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Imagem (URL HTTPS opcional)
                </span>
                <input
                  type="url"
                  value={step.imagem_url ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...step,
                      imagem_url: e.target.value || undefined,
                    })
                  }
                  placeholder="https://exemplo.com/banner.png"
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs text-text-primary focus:border-accent focus:outline-none"
                />
              </label>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-text-secondary">
                    Botões opcionais (máx. 5)
                  </span>
                  <div className="flex items-center gap-2">
                    <select
                      value={step.colunas ?? 1}
                      onChange={(e) =>
                        onChange({
                          ...step,
                          colunas: Number(e.target.value),
                        })
                      }
                      className="rounded-input border border-border-default bg-primary px-2 py-1 text-xs"
                      title="Botões por linha"
                    >
                      <option value={1}>1 col</option>
                      <option value={2}>2 cols</option>
                      <option value={3}>3 cols</option>
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={(step.botoes?.length ?? 0) >= 5}
                      leftIcon={<Plus className="h-3.5 w-3.5" />}
                      onClick={() =>
                        onChange({
                          ...step,
                          botoes: [
                            ...(step.botoes ?? []),
                            { label: "Continuar", next_passo: undefined },
                          ],
                        })
                      }
                    >
                      Botão
                    </Button>
                  </div>
                </div>
                {(step.botoes ?? []).map((btn, btnIdx) => (
                  <div
                    key={btnIdx}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-border-default bg-primary p-2"
                  >
                    <input
                      type="text"
                      value={btn.label}
                      onChange={(e) => {
                        const nextBtns = [...(step.botoes ?? [])];
                        nextBtns[btnIdx] = { ...btn, label: e.target.value };
                        onChange({ ...step, botoes: nextBtns });
                      }}
                      placeholder="Texto do botão"
                      className="min-w-[140px] flex-1 rounded-input border border-border-default bg-surface px-2.5 py-1.5 text-xs"
                    />
                    <select
                      value={btn.next_passo ?? ""}
                      onChange={(e) => {
                        const nextBtns = [...(step.botoes ?? [])];
                        nextBtns[btnIdx] = {
                          ...btn,
                          next_passo: e.target.value || undefined,
                        };
                        onChange({ ...step, botoes: nextBtns });
                      }}
                      className="rounded-input border border-border-default bg-surface px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Próximo automático</option>
                      {otherStepIds.map((id) => (
                        <option key={id} value={id}>
                          Ir para: {id}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...step,
                          botoes: (step.botoes ?? []).filter(
                            (_, i) => i !== btnIdx
                          ),
                        })
                      }
                      className="rounded p-1 text-text-secondary hover:text-error"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* PERGUNTAR */}
          {step.tipo === "perguntar" ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Nome da variável (chave)
                  </span>
                  <input
                    type="text"
                    value={step.chave}
                    onChange={(e) =>
                      onChange({
                        ...step,
                        chave: e.target.value.replace(/[^a-zA-Z0-9_]/g, ""),
                      })
                    }
                    placeholder="ex: quantidade, email, nome"
                    className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Tipo de validação
                  </span>
                  <select
                    value={step.subtipo}
                    onChange={(e) =>
                      onChange({
                        ...step,
                        subtipo: e.target.value as PerguntarSubtype,
                      })
                    }
                    className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                  >
                    {PERGUNTAR_SUBTYPES.map((st) => (
                      <option key={st} value={st}>
                        {SUBTYPE_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Pergunta exibida ao membro
                </span>
                <textarea
                  rows={2}
                  value={step.rotulo}
                  onChange={(e) => onChange({ ...step, rotulo: e.target.value })}
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                  placeholder="Qual é o seu e-mail para receber o comprovante?"
                />
              </label>

              {hasForbiddenField ? (
                <p className="rounded-xl border border-error/30 bg-error-soft px-3 py-2 text-xs text-error">
                  Proibido solicitar dados de cartão (número, CVV ou validade). O
                  sistema externo do dono deve processar pagamentos fora do painel.
                </p>
              ) : null}

              {step.subtipo === "escolha" || step.subtipo === "multi_escolha" ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-text-secondary">
                      Opções ({step.subtipo === "multi_escolha" ? "várias selecionáveis" : "única"}, máx. 10)
                    </span>
                    <div className="flex items-center gap-2">
                      <select
                        value={step.colunas ?? 1}
                        onChange={(e) =>
                          onChange({
                            ...step,
                            colunas: Number(e.target.value),
                          })
                        }
                        className="rounded-input border border-border-default bg-primary px-2 py-1 text-xs"
                        title="Botões por linha"
                      >
                        <option value={1}>1 col</option>
                        <option value={2}>2 cols</option>
                        <option value={3}>3 cols</option>
                      </select>
                      <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={(step.opcoes?.length ?? 0) >= 10}
                      leftIcon={<Plus className="h-3.5 w-3.5" />}
                      onClick={() =>
                        onChange({
                          ...step,
                          opcoes: [
                            ...(step.opcoes ?? []),
                            {
                              label: `Opção ${(step.opcoes?.length ?? 0) + 1}`,
                              valor: `opcao_${(step.opcoes?.length ?? 0) + 1}`,
                            },
                          ],
                        })
                      }
                    >
                      Opção
                    </Button>
                    </div>
                  </div>
                  {(step.opcoes ?? []).map((opt, optIdx) => (
                    <div key={optIdx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={opt.label}
                        onChange={(e) => {
                          const next = [...(step.opcoes ?? [])];
                          next[optIdx] = { ...opt, label: e.target.value };
                          onChange({ ...step, opcoes: next });
                        }}
                        placeholder="Texto do botão"
                        className="flex-1 rounded-input border border-border-default bg-primary px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="text"
                        value={opt.valor}
                        onChange={(e) => {
                          const next = [...(step.opcoes ?? [])];
                          next[optIdx] = { ...opt, valor: e.target.value };
                          onChange({ ...step, opcoes: next });
                        }}
                        placeholder="Valor salvo"
                        className="w-32 rounded-input border border-border-default bg-primary px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onChange({
                            ...step,
                            opcoes: (step.opcoes ?? []).filter(
                              (_, i) => i !== optIdx
                            ),
                          })
                        }
                        className="rounded p-1 text-text-secondary hover:text-error"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Mínimo (opcional)
                  </span>
                  <input
                    type="number"
                    value={step.min ?? ""}
                    onChange={(e) =>
                      onChange({
                        ...step,
                        min:
                          e.target.value === ""
                            ? undefined
                            : Number(e.target.value),
                      })
                    }
                    className="w-full rounded-input border border-border-default bg-primary px-3 py-1.5 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Máximo (opcional)
                  </span>
                  <input
                    type="number"
                    value={step.max ?? ""}
                    onChange={(e) =>
                      onChange({
                        ...step,
                        max:
                          e.target.value === ""
                            ? undefined
                            : Number(e.target.value),
                      })
                    }
                    className="w-full rounded-input border border-border-default bg-primary px-3 py-1.5 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Tentativas máximas
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={step.max_tentativas ?? 3}
                    onChange={(e) =>
                      onChange({
                        ...step,
                        max_tentativas: Math.max(
                          1,
                          Math.min(10, Number(e.target.value) || 3)
                        ),
                      })
                    }
                    className="w-full rounded-input border border-border-default bg-primary px-3 py-1.5 text-xs"
                  />
                </label>
              </div>
            </div>
          ) : null}

          {/* CONDIÇÃO */}
          {step.tipo === "condicao" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Variável a testar
                </span>
                <input
                  type="text"
                  value={step.var}
                  onChange={(e) => onChange({ ...step, var: e.target.value })}
                  list={`vars-${step.id}`}
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                />
                <datalist id={`vars-${step.id}`}>
                  {availableVars.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </label>

              <label className="space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Operador
                </span>
                <select
                  value={step.operador}
                  onChange={(e) =>
                    onChange({
                      ...step,
                      operador: e.target.value as typeof step.operador,
                    })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                >
                  <option value="igual">É igual a</option>
                  <option value="diferente">É diferente de</option>
                  <option value="contem">Contém</option>
                  <option value="maior">Maior que</option>
                  <option value="menor">Menor que</option>
                  <option value="existe">Está preenchido</option>
                </select>
              </label>

              {step.operador !== "existe" ? (
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-xs font-medium text-text-secondary">
                    Valor esperado
                  </span>
                  <input
                    type="text"
                    value={String(step.valor ?? "")}
                    onChange={(e) =>
                      onChange({ ...step, valor: e.target.value })
                    }
                    className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                  />
                </label>
              ) : null}

              <label className="space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Se VERDADEIRO, ir para
                </span>
                <select
                  value={step.then_passo}
                  onChange={(e) =>
                    onChange({ ...step, then_passo: e.target.value })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                >
                  {otherStepIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Se FALSO, ir para
                </span>
                <select
                  value={step.else_passo}
                  onChange={(e) =>
                    onChange({ ...step, else_passo: e.target.value })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                >
                  {otherStepIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          {/* REQUISIÇÃO HTTP */}
          {step.tipo === "requisicao_http" ? (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  URL HTTPS do sistema externo (validada com SSRF + allowlist + HMAC)
                </span>
                <input
                  type="url"
                  value={step.url}
                  onChange={(e) => onChange({ ...step, url: e.target.value })}
                  placeholder="https://api.seusite.com/painefy/criar-cobranca"
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Corpo JSON enviado no POST (suporta {"{{variaveis}}"})
                </span>
                <textarea
                  rows={4}
                  value={JSON.stringify(step.body_template ?? {}, null, 2)}
                  onChange={(e) => {
                    try {
                      const parsed = JSON.parse(e.target.value);
                      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                        onChange({ ...step, body_template: parsed });
                      }
                    } catch {
                      // Mantém edição até JSON ficar válido no próximo input válido
                    }
                  }}
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 font-mono text-xs"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Passo em caso de erro HTTP (opcional)
                </span>
                <select
                  value={step.erro_passo ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...step,
                      erro_passo: e.target.value || undefined,
                    })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                >
                  <option value="">Encerrar sessão com aviso padrão</option>
                  {otherStepIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          {/* MOSTRAR COBRANÇA EXTERNA */}
          {step.tipo === "mostrar_cobranca_externa" ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-accent/20 bg-accent-soft/40 p-3 text-xs text-text-secondary">
                O painel nunca processa pagamentos nem recebe cartão: apenas exibe o código Pix copia e cola / QR / link devolvidos pelo seu sistema externo.
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Título do resumo
                </span>
                <input
                  type="text"
                  value={step.titulo ?? "Pagamento externo"}
                  onChange={(e) =>
                    onChange({ ...step, titulo: e.target.value })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Instruções adicionais (suporta {"{{variaveis}}"})
                </span>
                <textarea
                  rows={2}
                  value={step.texto ?? ""}
                  onChange={(e) =>
                    onChange({ ...step, texto: e.target.value || undefined })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                  placeholder="Escaneie o QR Code ou abra o link abaixo no sistema externo."
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Variável com código Pix copia e cola
                  </span>
                  <input
                    type="text"
                    value={step.pix_code_var ?? "pix_code"}
                    onChange={(e) =>
                      onChange({ ...step, pix_code_var: e.target.value })
                    }
                    className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Variável com link externo (URL)
                  </span>
                  <input
                    type="text"
                    value={step.checkout_url_var ?? "checkout_url"}
                    onChange={(e) =>
                      onChange({ ...step, checkout_url_var: e.target.value })
                    }
                    className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                  />
                </label>
              </div>
            </div>
          ) : null}

          {/* AGUARDAR EVENTO */}
          {step.tipo === "aguardar_evento" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Nome do evento esperado
                </span>
                <input
                  type="text"
                  value={step.evento ?? "payment_confirmed"}
                  onChange={(e) =>
                    onChange({ ...step, evento: e.target.value })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Variável da referência externa
                </span>
                <input
                  type="text"
                  value={step.referencia_var ?? "reference"}
                  onChange={(e) =>
                    onChange({ ...step, referencia_var: e.target.value })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Tempo máximo de espera (min)
                </span>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={step.timeout_minutos ?? 15}
                  onChange={(e) =>
                    onChange({
                      ...step,
                      timeout_minutos: Math.max(
                        1,
                        Math.min(1440, Number(e.target.value) || 15)
                      ),
                    })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  Passo se expirar (opcional)
                </span>
                <select
                  value={step.timeout_passo ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...step,
                      timeout_passo: e.target.value || undefined,
                    })
                  }
                  className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
                >
                  <option value="">Encerrar sessão expirada</option>
                  {otherStepIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          {/* AÇÕES */}
          {step.tipo === "acoes" ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-text-secondary">
                  Ações executadas na plataforma / painel
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={step.acoes.length >= 10}
                  leftIcon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() =>
                    onChange({
                      ...step,
                      acoes: [
                        ...step.acoes,
                        { type: "emit_event", event_type: "flow.completed" },
                      ],
                    })
                  }
                >
                  Ação
                </Button>
              </div>
              {step.acoes.map((action: FlowActionItem, aIdx: number) => (
                <div
                  key={aIdx}
                  className="space-y-2 rounded-xl border border-border-default bg-primary p-3"
                >
                  <div className="flex items-center gap-2">
                    <select
                      value={action.type}
                      onChange={(e) => {
                        const next = [...step.acoes];
                        next[aIdx] = {
                          type: e.target
                            .value as (typeof ALLOWED_FLOW_STEP_ACTIONS)[number],
                        };
                        onChange({ ...step, acoes: next });
                      }}
                      className="flex-1 rounded-input border border-border-default bg-surface px-2.5 py-1.5 text-xs"
                    >
                      {ALLOWED_FLOW_STEP_ACTIONS.map((t) => (
                        <option key={t} value={t}>
                          {ACTION_LABELS[t]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={step.acoes.length <= 1}
                      onClick={() =>
                        onChange({
                          ...step,
                          acoes: step.acoes.filter((_, i) => i !== aIdx),
                        })
                      }
                      className="rounded p-1 text-text-secondary hover:text-error disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {action.type === "add_role" || action.type === "remove_role" ? (
                    <input
                      type="text"
                      value={action.role_id ?? ""}
                      onChange={(e) => {
                        const next = [...step.acoes];
                        next[aIdx] = { ...action, role_id: e.target.value };
                        onChange({ ...step, acoes: next });
                      }}
                      placeholder="ID do cargo no Discord"
                      className="w-full rounded-input border border-border-default bg-surface px-2.5 py-1.5 text-xs"
                    />
                  ) : null}

                  {action.type === "send_dm" || action.type === "create_ticket" ? (
                    <textarea
                      rows={2}
                      value={action.text ?? ""}
                      onChange={(e) => {
                        const next = [...step.acoes];
                        next[aIdx] = { ...action, text: e.target.value };
                        onChange({ ...step, acoes: next });
                      }}
                      placeholder={
                        action.type === "create_ticket"
                          ? "Descrição do ticket ({{variaveis}})"
                          : "Mensagem privada para o membro"
                      }
                      className="w-full rounded-input border border-border-default bg-surface px-2.5 py-1.5 text-xs"
                    />
                  ) : null}

                  {action.type === "create_invite_link" ? (
                    <select
                      value={action.channel_id ?? ""}
                      onChange={(e) => {
                        const next = [...step.acoes];
                        next[aIdx] = {
                          ...action,
                          channel_id: e.target.value || undefined,
                        };
                        onChange({ ...step, acoes: next });
                      }}
                      className="w-full rounded-input border border-border-default bg-surface px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Canal padrão da comunidade</option>
                      {channels.map((ch) => (
                        <option key={ch.id} value={ch.id}>
                          #{ch.name}
                        </option>
                      ))}
                    </select>
                  ) : null}

                  {action.type === "emit_event" ? (
                    <input
                      type="text"
                      value={action.event_type ?? ""}
                      onChange={(e) => {
                        const next = [...step.acoes];
                        next[aIdx] = { ...action, event_type: e.target.value };
                        onChange({ ...step, acoes: next });
                      }}
                      placeholder="Nome do evento (ex: inscricao.concluida)"
                      className="w-full rounded-input border border-border-default bg-surface px-2.5 py-1.5 text-xs"
                    />
                  ) : null}

                  {action.type === "call_webhook" ? (
                    <input
                      type="url"
                      value={action.url ?? ""}
                      onChange={(e) => {
                        const next = [...step.acoes];
                        next[aIdx] = { ...action, url: e.target.value };
                        onChange({ ...step, acoes: next });
                      }}
                      placeholder="https://hooks.seusite.com/evento"
                      className="w-full rounded-input border border-border-default bg-surface px-2.5 py-1.5 text-xs"
                    />
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {/* FIM */}
          {step.tipo === "fim" ? (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-secondary">
                Mensagem final (opcional)
              </span>
              <textarea
                rows={2}
                value={step.texto ?? ""}
                onChange={(e) =>
                  onChange({
                    ...step,
                    texto: e.target.value || undefined,
                  })
                }
                placeholder="Atendimento concluído! Obrigado."
                className="w-full rounded-input border border-border-default bg-primary px-3 py-2 text-xs"
              />
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
