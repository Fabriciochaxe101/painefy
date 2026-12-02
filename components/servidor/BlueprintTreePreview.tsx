"use client";

import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  FolderOpen,
  Hash,
  Layers,
  Lock,
  Megaphone,
  MessageSquare,
  MessagesSquare,
  Pin,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Volume2,
  Wand2,
  Zap,
} from "lucide-react";
import type {
  PlannedOperation,
  SimulatedPlan,
} from "@/lib/server-builder/engine";
import { PRESET_DEFINITIONS } from "@/lib/server-builder/presets";
import type { BlueprintV1 } from "@/lib/server-builder/schema";
import { Badge, DiscordIcon, TelegramIcon } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

const OP_ACTION_BADGE: Record<
  PlannedOperation["action"],
  { label: string; variant: "primary" | "neutral" | "warning" | "error" }
> = {
  create: { label: "Criar", variant: "primary" },
  skip: { label: "Já existe", variant: "neutral" },
  update: { label: "Configurar", variant: "warning" },
  destructive: { label: "Destrutiva", variant: "error" },
};

function ChannelTypeIcon({
  tipo,
}: {
  tipo: "texto" | "voz" | "palco" | "forum" | "anuncios";
}) {
  if (tipo === "voz") return <Volume2 className="h-4 w-4 text-text-secondary" />;
  if (tipo === "palco") return <Radio className="h-4 w-4 text-text-secondary" />;
  if (tipo === "forum") {
    return <MessagesSquare className="h-4 w-4 text-text-secondary" />;
  }
  if (tipo === "anuncios") {
    return <Megaphone className="h-4 w-4 text-text-secondary" />;
  }
  return <Hash className="h-4 w-4 text-text-secondary" />;
}

export function BlueprintTreePreview({
  platform,
  blueprint,
  simulation,
  errors,
  warnings,
  requiresTeamConfirmation,
  requiresDestructiveConfirmation,
  confirmTeam,
  onChangeConfirmTeam,
  confirmDestructive,
  onChangeConfirmDestructive,
  canApply,
  approving,
  onApprove,
  onResimulate,
  onRefineWithAi,
  onDiscard,
}: {
  platform: "discord" | "telegram";
  blueprint: BlueprintV1;
  simulation: SimulatedPlan;
  errors: string[];
  warnings: string[];
  requiresTeamConfirmation: boolean;
  requiresDestructiveConfirmation: boolean;
  confirmTeam: boolean;
  onChangeConfirmTeam: (v: boolean) => void;
  confirmDestructive: boolean;
  onChangeConfirmDestructive: (v: boolean) => void;
  canApply: boolean;
  approving: boolean;
  onApprove: () => void;
  onResimulate: () => void;
  onRefineWithAi?: () => void;
  onDiscard?: () => void;
}) {
  const opByKey = new Map<string, PlannedOperation>();
  for (const op of simulation.operations) {
    opByKey.set(`${op.kind}:${op.targetKey}`, op);
  }

  const discord = blueprint.discord;
  const tg = blueprint.telegram?.chat;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="heading-section text-text-primary">
              {blueprint.titulo || "Prévia e Simulação"}
            </h2>
            <Badge variant={platform === "discord" ? "discord" : "telegram"}>
              {platform === "discord" ? <DiscordIcon /> : <TelegramIcon />}
              {platform === "discord" ? "Discord" : "Telegram"}
            </Badge>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-secondary">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              Duração estimada: ~{simulation.estimatedSeconds}s
            </span>
            <span>·</span>
            <span>{simulation.counts.create} criações</span>
            <span>·</span>
            <span>{simulation.counts.update} configurações</span>
            <span>·</span>
            <span>{simulation.counts.skip} já existentes</span>
            {simulation.counts.destructive > 0 && (
              <>
                <span>·</span>
                <span className="font-medium text-error">
                  {simulation.counts.destructive} destrutivas
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRefineWithAi && (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<Wand2 className="h-3.5 w-3.5" />}
              onClick={onRefineWithAi}
            >
              Ajustar com IA
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={onResimulate}
          >
            Re-simular
          </Button>
          {onDiscard && (
            <Button
              size="sm"
              variant="ghost"
              className="text-error hover:bg-error-soft"
              leftIcon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={onDiscard}
            >
              Descartar
            </Button>
          )}
        </div>
      </div>

      {/* Erros impeditivos */}
      {errors.length > 0 && (
        <div className="space-y-1.5 rounded-2xl border border-error/40 bg-error-soft p-4 text-xs text-error">
          <p className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-4 w-4" />
            Ajustes necessários antes de aplicar:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Avisos não impeditivos */}
      {warnings.length > 0 && (
        <div className="space-y-1.5 rounded-2xl border border-warning/40 bg-warning-soft/50 p-4 text-xs text-warning">
          <p className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="h-4 w-4" />
            Observações da simulação:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Prévia específica do DISCORD */}
      {platform === "discord" && discord && (
        <>
          {discord.roles.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                Cargos ({discord.roles.length})
              </p>
              <div className="flex flex-wrap gap-2">
                {discord.roles.map((r) => {
                  const op = opByKey.get(`role:${r.key}`);
                  const badge = op ? OP_ACTION_BADGE[op.action] : OP_ACTION_BADGE.create;
                  const presetMeta = PRESET_DEFINITIONS[r.preset];
                  return (
                    <div
                      key={r.key}
                      className="flex items-center gap-2 rounded-full border border-border-default bg-surface px-3 py-1.5 text-xs"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: r.cor }}
                      />
                      <span className="font-medium text-text-primary">{r.nome}</span>
                      <span className="text-[11px] text-text-secondary">
                        ({presetMeta.label})
                      </span>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
              Estrutura de Categorias e Canais ({discord.categorias.length} categorias)
            </p>
            <div className="space-y-3">
              {discord.categorias.map((cat) => {
                const catOp = opByKey.get(`category:${cat.key}`);
                const catBadge = catOp
                  ? OP_ACTION_BADGE[catOp.action]
                  : OP_ACTION_BADGE.create;
                return (
                  <div
                    key={cat.key}
                    className="overflow-hidden rounded-2xl border border-border-default bg-surface"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-border-default bg-secondary/40 px-4 py-2.5">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-primary">
                        {cat.privada ? (
                          <Lock className="h-3.5 w-3.5 text-warning" />
                        ) : (
                          <FolderOpen className="h-3.5 w-3.5 text-text-secondary" />
                        )}
                        {cat.nome}
                        {cat.privada && (
                          <Badge variant="warning">Privado / Equipe</Badge>
                        )}
                      </div>
                      <Badge variant={catBadge.variant}>{catBadge.label}</Badge>
                    </div>

                    <div className="divide-y divide-border-default">
                      {cat.canais.map((ch) => {
                        const chOp = opByKey.get(`channel:${ch.key}`);
                        const chBadge = chOp
                          ? OP_ACTION_BADGE[chOp.action]
                          : OP_ACTION_BADGE.create;
                        return (
                          <div
                            key={ch.key}
                            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 pl-7 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <ChannelTypeIcon tipo={ch.tipo} />
                                <span className="font-medium text-text-primary">
                                  {ch.nome}
                                </span>
                                <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-text-secondary">
                                  {ch.preset}
                                </span>
                                {ch.modo_lento > 0 && (
                                  <span className="text-[10px] text-text-secondary">
                                    {ch.modo_lento}s
                                  </span>
                                )}
                              </div>
                              {ch.topico && (
                                <p className="mt-0.5 truncate pl-6 text-[11px] text-text-secondary">
                                  {ch.topico}
                                </p>
                              )}
                            </div>
                            <Badge variant={chBadge.variant}>{chBadge.label}</Badge>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {(discord.mensagens.length > 0 ||
            discord.configuracoes ||
            discord.voz?.salas_temporarias ||
            discord.automacoes.length > 0 ||
            discord.comandos.length > 0) && (
            <div className="grid gap-3 sm:grid-cols-2">
              {discord.mensagens.length > 0 && (
                <div className="rounded-2xl border border-border-default bg-surface p-3.5 text-xs">
                  <p className="flex items-center gap-1.5 font-semibold text-text-primary">
                    <MessageSquare className="h-4 w-4 text-accent" />
                    Mensagens iniciais ({discord.mensagens.length})
                  </p>
                  <ul className="mt-2 space-y-1 text-text-secondary">
                    {discord.mensagens.map((m, idx) => (
                      <li key={`${m.canal_key}-${idx}`} className="truncate">
                        #{m.canal_key} · {m.tipo}
                        {m.botoes.length > 0
                          ? ` (${m.botoes.length} botão(ões))`
                          : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(discord.automacoes.length > 0 ||
                discord.comandos.length > 0 ||
                discord.voz?.salas_temporarias ||
                discord.configuracoes) && (
                <div className="rounded-2xl border border-border-default bg-surface p-3.5 text-xs">
                  <p className="flex items-center gap-1.5 font-semibold text-text-primary">
                    <Zap className="h-4 w-4 text-accent" />
                    Configurações, Comandos & Automações
                  </p>
                  <ul className="mt-2 space-y-1 text-text-secondary">
                    {discord.configuracoes && (
                      <li className="flex items-center gap-1.5">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        Verificação: {discord.configuracoes.verificacao}
                      </li>
                    )}
                    {discord.voz?.salas_temporarias && (
                      <li className="flex items-center gap-1.5">
                        <Volume2 className="h-3.5 w-3.5 shrink-0" />
                        Salas temporárias: {discord.voz.salas_temporarias.padrao_nome}
                      </li>
                    )}
                    {discord.automacoes.length > 0 && (
                      <li className="flex items-center gap-1.5">
                        <Bot className="h-3.5 w-3.5 shrink-0" />
                        {discord.automacoes.length} automação(ões)
                      </li>
                    )}
                    {discord.comandos.length > 0 && (
                      <li className="flex items-center gap-1.5">
                        <Terminal className="h-3.5 w-3.5 shrink-0" />
                        {discord.comandos.length} comando(s):{" "}
                        {discord.comandos.map((c) => `/${c.gatilho}`).join(", ")}
                      </li>
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Prévia específica do TELEGRAM */}
      {platform === "telegram" && tg && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-border-default bg-surface p-4 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-text-primary">
                Grupo: {tg.titulo}
              </p>
              <Badge variant="primary">
                Permissões: {PRESET_DEFINITIONS[tg.permissoes].label}
              </Badge>
            </div>
            {tg.descricao && (
              <p className="text-text-secondary">{tg.descricao}</p>
            )}
          </div>

          {tg.topicos.length > 0 && (
            <div className="overflow-hidden rounded-2xl border border-border-default bg-surface">
              <div className="border-b border-border-default bg-secondary/40 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-text-primary flex items-center gap-2">
                <Layers className="h-3.5 w-3.5 text-accent" />
                Tópicos do Fórum ({tg.topicos.length})
              </div>
              <div className="divide-y divide-border-default">
                {tg.topicos.map((t, idx) => {
                  const op = opByKey.get(`topic:tg_topic_${idx + 1}`);
                  const badge = op ? OP_ACTION_BADGE[op.action] : OP_ACTION_BADGE.create;
                  return (
                    <div
                      key={`${t.nome}-${idx}`}
                      className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs"
                    >
                      <span className="flex items-center gap-2 font-medium text-text-primary">
                        <MessagesSquare className="h-4 w-4 text-text-secondary" />
                        {t.nome}
                      </span>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            {(tg.texto_regras || tg.mensagem_fixada) && (
              <div className="rounded-2xl border border-border-default bg-surface p-3.5 text-xs space-y-2">
                <p className="flex items-center gap-1.5 font-semibold text-text-primary">
                  <Pin className="h-4 w-4 text-accent" />
                  Regras & Mensagem Fixada
                </p>
                {tg.texto_regras && (
                  <p className="text-text-secondary line-clamp-2">
                    <strong>Regras:</strong> {tg.texto_regras}
                  </p>
                )}
                {tg.mensagem_fixada && (
                  <p className="text-text-secondary line-clamp-2">
                    <strong>Fixada:</strong> {tg.mensagem_fixada}
                  </p>
                )}
              </div>
            )}

            {(tg.boas_vindas || tg.comandos.length > 0) && (
              <div className="rounded-2xl border border-border-default bg-surface p-3.5 text-xs space-y-1.5">
                <p className="flex items-center gap-1.5 font-semibold text-text-primary">
                  <Zap className="h-4 w-4 text-accent" />
                  Boas-vindas & Comandos
                </p>
                {tg.boas_vindas && (
                  <p className="flex items-center gap-1.5 text-text-secondary">
                    <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                    Boas-vindas {tg.boas_vindas.captcha ? "+ Captcha anti-bot" : "automáticas"}
                  </p>
                )}
                {tg.comandos.length > 0 && (
                  <p className="flex items-center gap-1.5 text-text-secondary">
                    <Terminal className="h-3.5 w-3.5 shrink-0" />
                    Comandos: {tg.comandos.map((c) => `/${c.gatilho}`).join(", ")}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Confirmações obrigatórias e botão Aprovar e aplicar */}
      <div className="space-y-3 border-t border-border-default pt-4">
        {requiresTeamConfirmation && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-warning/40 bg-warning-soft/40 p-3.5 text-xs text-text-primary">
            <input
              type="checkbox"
              checked={confirmTeam}
              onChange={(e) => onChangeConfirmTeam(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <span>
              Confirmo explicitamente a criação ou configuração de cargos e canais de{" "}
              <strong>equipe</strong> (<code>moderacao</code> /{" "}
              <code>equipe_privado</code>).
            </span>
          </label>
        )}

        {requiresDestructiveConfirmation && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-error/40 bg-error-soft p-3.5 text-xs text-error">
            <input
              type="checkbox"
              checked={confirmDestructive}
              onChange={(e) => onChangeConfirmDestructive(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-error"
            />
            <span>
              Confirmo que revisei e autorizo as operações{" "}
              <strong>destrutivas</strong> listadas neste plano.
            </span>
          </label>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
            <Sparkles className="h-4 w-4 text-accent" />
            Snapshot automático será salvo antes de aplicar (com suporte a Desfazer).
          </p>

          <Button
            variant="primary"
            disabled={
              !canApply ||
              (requiresTeamConfirmation && !confirmTeam) ||
              (requiresDestructiveConfirmation && !confirmDestructive)
            }
            loading={approving}
            leftIcon={<Play className="h-4 w-4" />}
            onClick={onApprove}
          >
            Aprovar e aplicar
          </Button>
        </div>
      </div>
    </div>
  );
}
