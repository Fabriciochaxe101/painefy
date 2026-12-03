"use client";

import { useMemo, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronRight,
  Copy,
  Eye,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { hasPermBit, DISCORD_ADMIN_BIT, type DiscordRoleData } from "@/lib/discord/permissions";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";

interface DiscordPermItem {
  key: string;
  exactLabel: string;
  discordDescription: string;
  painefyUsage: string;
  bit: bigint;
  optional?: boolean;
}

interface DiscordPermGroupSpec {
  sectionTitle: string;
  items: DiscordPermItem[];
}

const b = (n: number) => BigInt(1) << BigInt(n);

const DISCORD_UI_SECTIONS: DiscordPermGroupSpec[] = [
  {
    sectionTitle: "Permissões gerais do servidor",
    items: [
      {
        key: "VIEW_CHANNEL",
        exactLabel: "Ver canais",
        discordDescription: "Permite que os membros vejam os canais (exceto canais privados).",
        painefyUsage: "Inbox, Monitoramento e listagem de canais no MCP",
        bit: b(10),
      },
      {
        key: "MANAGE_CHANNELS",
        exactLabel: "Gerenciar canais",
        discordDescription: "Permite que os membros criem, editem ou excluam canais.",
        painefyUsage: "Montador IA, MCP (criar/editar canais) e Tickets",
        bit: b(4),
      },
      {
        key: "MANAGE_ROLES",
        exactLabel: "Gerenciar cargos",
        discordDescription: "Permite criar, editar e atribuir cargos abaixo do cargo mais alto.",
        painefyUsage: "Cargos automáticos, Hooks, Editor de cargos e Montador IA",
        bit: b(28),
      },
      {
        key: "VIEW_AUDIT_LOG",
        exactLabel: "Ver o registro de auditoria",
        discordDescription: "Permite ver um registro de quem fez alterações no servidor.",
        painefyUsage: "Auditoria de eventos do Discord (opcional)",
        bit: b(7),
        optional: true,
      },
      {
        key: "MANAGE_GUILD",
        exactLabel: "Gerenciar servidor",
        discordDescription: "Permite mudar nome, região, convites e configurações centrais.",
        painefyUsage: "Montador IA / MCP (nível de verificação e canal do sistema)",
        bit: b(5),
      },
    ],
  },
  {
    sectionTitle: "Permissões da assinatura",
    items: [
      {
        key: "CREATE_INSTANT_INVITE",
        exactLabel: "Criar convite",
        discordDescription: "Permite que os membros convidem pessoas novas para este servidor.",
        painefyUsage: "Diagnóstico completo e links de convite",
        bit: b(0),
      },
      {
        key: "KICK_MEMBERS",
        exactLabel: "Expulsar, aprovar e rejeitar membros",
        discordDescription: "Permite remover, aprovar ou rejeitar membros do servidor.",
        painefyUsage: "Moderação (Expulsar) pelo Inbox, Automações e MCP",
        bit: b(1),
      },
      {
        key: "BAN_MEMBERS",
        exactLabel: "Banir membros",
        discordDescription: "Permite banir permanentemente outros membros do servidor.",
        painefyUsage: "Moderação (Banir / Desbanir) pelo Inbox e MCP",
        bit: b(2),
      },
      {
        key: "MODERATE_MEMBERS",
        exactLabel: "Membros de castigo",
        discordDescription: "Coloca usuários de castigo (timeout) sem poder enviar mensagens.",
        painefyUsage: "Moderação (Silenciar / Timeout) pelo Inbox, Automações e MCP",
        bit: b(40),
      },
    ],
  },
  {
    sectionTitle: "Permissões de canal de texto",
    items: [
      {
        key: "SEND_MESSAGES",
        exactLabel: "Enviar mensagens e criar postagens",
        discordDescription: "Permite mandar mensagens em canais de texto e criar postagens em fórum.",
        painefyUsage: "Enviar respostas no Inbox, Comandos, Fluxos e regras",
        bit: b(11),
      },
      {
        key: "SEND_MESSAGES_IN_THREADS",
        exactLabel: "Enviar mensagens em tópicos e postagens",
        discordDescription: "Permite mandar mensagens dentro de tópicos e postagens em fóruns.",
        painefyUsage: "Responder tópicos e canais de fórum no Inbox e MCP",
        bit: b(38),
      },
      {
        key: "EMBED_LINKS",
        exactLabel: "Inserir links",
        discordDescription: "Permite que links compartilhados mostrem conteúdo integrado (embeds).",
        painefyUsage: "Mensagens formatadas (embeds) no Montador IA e Comandos",
        bit: b(14),
      },
      {
        key: "MANAGE_MESSAGES",
        exactLabel: "Gerenciar mensagens",
        discordDescription: "Permite excluir ou remover anexos de mensagens de outros membros.",
        painefyUsage: "Apagar mensagens no Inbox, Anti-spam e moderação MCP",
        bit: b(13),
      },
      {
        key: "READ_MESSAGE_HISTORY",
        exactLabel: "Ver histórico de mensagens",
        discordDescription: "Permite ler mensagens anteriores enviadas nos canais.",
        painefyUsage: "Sincronizar histórico no Inbox e leitura pela IA/MCP",
        bit: b(16),
      },
    ],
  },
];

export function DiscordVisualGuide({
  guildName,
  botUsername,
  botEffectiveGuildPerms,
  botHighestPosition,
  botIsOwner,
  auditLogAccess,
  roles,
  onRecheck,
  rechecking,
}: {
  guildName: string;
  botUsername: string;
  botEffectiveGuildPerms: string;
  botHighestPosition: number;
  botIsOwner: boolean;
  auditLogAccess: "yes" | "no" | "unverifiable";
  roles: DiscordRoleData[];
  onRecheck: () => void;
  rechecking: boolean;
}) {
  const { toast } = useToast();
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const effectiveBits = useMemo(() => {
    try {
      return BigInt(botEffectiveGuildPerms || "0");
    } catch {
      return BigInt(0);
    }
  }, [botEffectiveGuildPerms]);

  const isAdmin = hasPermBit(effectiveBits, DISCORD_ADMIN_BIT);

  function isEnabled(item: DiscordPermItem): boolean {
    if (isAdmin) return true;
    if (item.key === "VIEW_AUDIT_LOG" && auditLogAccess === "yes") return true;
    return hasPermBit(effectiveBits, item.bit);
  }

  const allItems = DISCORD_UI_SECTIONS.flatMap((g) => g.items);
  const enabledCount = allItems.filter((i) => isEnabled(i)).length;
  const missingItems = allItems.filter((i) => !isEnabled(i));
  const missingRequiredCount = missingItems.filter((i) => !i.optional).length;

  const nonEveryoneRoles = useMemo(
    () =>
      roles
        .filter((r) => r.name !== "@everyone")
        .slice()
        .sort((a, z) => z.position - a.position),
    [roles]
  );

  const rolesAboveBot = nonEveryoneRoles.filter(
    (r) => !r.managed && r.position > botHighestPosition
  );

  async function copyLabel(key: string, label: string) {
    await navigator.clipboard.writeText(label);
    setCopiedKey(key);
    toast({ type: "success", title: `Nome copiado: "${label}"` });
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  }

  async function copyMissingList() {
    if (missingItems.length === 0) return;
    const text = missingItems.map((i) => `- ${i.exactLabel}`).join("\n");
    await navigator.clipboard.writeText(text);
    toast({ type: "success", title: "Lista das permissões pendentes copiada" });
  }

  return (
    <Card padding="lg" className="space-y-5 border-border-default">
      {/* Cabeçalho do Guia Visual */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Eye className="h-4 w-4 text-accent" />
            <h2 className="text-base font-semibold text-text-primary">
              Onde ativar no Discord (espelho visual em tempo real)
            </h2>
            <Badge
              variant={
                missingRequiredCount === 0
                  ? "success"
                  : missingRequiredCount <= 2
                    ? "warning"
                    : "error"
              }
            >
              {enabledCount}/{allItems.length} ativas
            </Badge>
          </div>
          <p className="text-xs text-text-secondary">
            Esta tela mostra os <strong className="text-text-primary">nomes exatos</strong> de como aparecem dentro do aplicativo do Discord para você ativar no cargo do bot sem ficar perdido.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={onlyMissing ? "primary" : "outline"}
            size="sm"
            leftIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
            onClick={() => setOnlyMissing((v) => !v)}
          >
            {onlyMissing
              ? `Mostrando pendentes (${missingItems.length})`
              : `Filtrar só o que falta (${missingItems.length})`}
          </Button>
          {missingItems.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Copy className="h-3.5 w-3.5" />}
              onClick={() => void copyMissingList()}
            >
              Copiar pendentes
            </Button>
          )}
        </div>
      </div>

      {/* Caminho visual passo a passo dentro do Discord */}
      <div className="rounded-2xl border border-border-default bg-surface p-4 space-y-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
          Caminho dentro do aplicativo do Discord (não no Painefy)
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-primary">
          <span className="rounded-full border border-border-default bg-primary px-3 py-1 font-medium">
            1. Servidor <strong>{guildName}</strong> (topo esquerdo)
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-text-secondary" />
          <span className="rounded-full border border-border-default bg-primary px-3 py-1 font-medium">
            2. Configurações do Servidor
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-text-secondary" />
          <span className="rounded-full border border-border-default bg-primary px-3 py-1 font-medium">
            3. Cargos → clique em <strong>@{botUsername}</strong>
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-text-secondary" />
          <span className="rounded-full border border-border-default bg-primary px-3 py-1 font-medium">
            4. Aba Permissões → ative os botões abaixo
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-text-secondary" />
          <span className="rounded-full border border-accent/40 bg-accent-soft px-3 py-1 font-medium text-accent-soft-text">
            5. Salvar alterações
          </span>
        </div>
      </div>

      {/* Visualizador estilo Discord com barra de busca simulada + seções idênticas */}
      <div className="rounded-2xl border border-border-default bg-[#0c0d10] p-4 sm:p-5 text-white space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2 text-xs text-neutral-300">
            <Search className="h-3.5 w-3.5 text-neutral-400" />
            <span>
              Dica: clique em <strong>Copiar</strong> ao lado de qualquer permissão abaixo e cole na barra{" "}
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-neutral-200">
                Buscar permissões
              </span>{" "}
              do Discord.
            </span>
          </div>
          {isAdmin && (
            <Badge variant="success">Administrador ativo (todas liberadas)</Badge>
          )}
        </div>

        {missingItems.length === 0 && onlyMissing ? (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>
              Todas as 14 permissões recomendadas já estão ativas neste servidor!
            </span>
          </div>
        ) : (
          <div className="space-y-6">
            {DISCORD_UI_SECTIONS.map((section) => {
              const visibleItems = onlyMissing
                ? section.items.filter((item) => !isEnabled(item))
                : section.items;

              if (visibleItems.length === 0) return null;

              return (
                <div key={section.sectionTitle} className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                    {section.sectionTitle}
                  </h3>

                  <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#14151a]">
                    {visibleItems.map((item) => {
                      const active = isEnabled(item);
                      return (
                        <div
                          key={item.key}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-white">
                                {item.exactLabel}
                              </span>
                              <span
                                className={cn(
                                  "rounded-full px-2 py-0.5 text-[10px] font-medium",
                                  active
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : item.optional
                                      ? "bg-amber-500/15 text-amber-300"
                                      : "bg-rose-500/20 text-rose-300"
                                )}
                              >
                                {active
                                  ? "Ativado"
                                  : item.optional
                                    ? "Opcional (desativado)"
                                    : "Faltando ativar no Discord"}
                              </span>
                              <button
                                type="button"
                                onClick={() => void copyLabel(item.key, item.exactLabel)}
                                className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-neutral-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
                                title="Copiar nome exato para buscar no Discord"
                              >
                                {copiedKey === item.key ? (
                                  <>
                                    <Check className="h-2.5 w-2.5 text-emerald-400" />
                                    Copiado
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-2.5 w-2.5" />
                                    Copiar nome
                                  </>
                                )}
                              </button>
                            </div>
                            <p className="text-xs text-neutral-400">
                              {item.discordDescription}
                            </p>
                            <p className="text-[11px] text-neutral-300">
                              <span className="text-neutral-500">No Painefy:</span>{" "}
                              {item.painefyUsage}
                            </p>
                          </div>

                          {/* Switch visual idêntico ao toggle roxo do Discord */}
                          <div
                            aria-label={`${item.exactLabel}: ${active ? "ativado" : "desativado"}`}
                            className={cn(
                              "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors",
                              active ? "bg-[#5865F2]" : "bg-neutral-700"
                            )}
                          >
                            <span
                              className={cn(
                                "inline-block h-4 w-4 rounded-full bg-white transition-transform",
                                active ? "translate-x-6" : "translate-x-1"
                              )}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {/* Nota sobre Permissões avançadas -> Administrador */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#14151a] px-4 py-3 text-xs">
              <div>
                <p className="font-medium text-neutral-200">
                  Permissões avançadas → Administrador
                </p>
                <p className="text-neutral-400">
                  Não é obrigatório ativar. Com as chaves individuais acima ligadas, tudo funciona mantendo menor privilégio.
                </p>
              </div>
              <Badge variant={isAdmin ? "warning" : "neutral"}>
                {isAdmin ? "Ativado" : "Desativado (recomendado)"}
              </Badge>
            </div>
          </div>
        )}
      </div>

      {/* Visualizador de Hierarquia de Cargos */}
      <div className="rounded-2xl border border-border-default bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-text-primary">
              Hierarquia de cargos no Discord (Posição atual do @{botUsername}:{" "}
              {botIsOwner ? "Dono" : botHighestPosition})
            </h3>
            <p className="text-xs text-text-secondary">
              {rolesAboveBot.length > 0 && !botIsOwner ? (
                <>
                  Há{" "}
                  <strong className="text-text-primary">
                    {rolesAboveBot.length} cargo(s) acima
                  </strong>{" "}
                  do bot ({rolesAboveBot.slice(0, 4).map((r) => r.name).join(", ")}
                  {rolesAboveBot.length > 4 ? "..." : ""}). No Discord,{" "}
                  <strong className="text-text-primary">
                    arraste o cargo do bot para cima
                  </strong>{" "}
                  dos cargos que ele precisa atribuir ou moderar.
                </>
              ) : (
                "O cargo do bot está bem posicionado acima dos cargos de membros."
              )}
            </p>
          </div>
          <Button variant="secondary" size="sm" loading={rechecking} onClick={onRecheck}>
            Já ativei — Verificar novamente
          </Button>
        </div>

        {nonEveryoneRoles.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {nonEveryoneRoles.slice(0, 8).map((r) => {
              const isBotLevel = !botIsOwner && r.position === botHighestPosition && r.managed;
              return (
                <span
                  key={r.id}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1",
                    isBotLevel
                      ? "border-accent bg-accent-soft font-semibold text-accent-soft-text"
                      : r.position > botHighestPosition && !r.managed
                        ? "border-warning/40 bg-warning-soft/50 text-text-primary"
                        : "border-border-default bg-primary text-text-secondary"
                  )}
                >
                  {isBotLevel && <ArrowUp className="h-3 w-3" />}
                  <span>
                    #{r.position} {r.name}
                  </span>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
