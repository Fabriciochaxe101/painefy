import type { ReactNode } from "react";
import {
  Activity,
  Ban,
  Bot,
  CheckCircle2,
  FolderTree,
  GitBranch,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Link2Off,
  MessageSquare,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tag,
  Terminal,
  Ticket,
  UserX,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Platform } from "@/lib/config";
import {
  Badge,
  DiscordIcon,
  PlatformBadge,
  TelegramIcon,
} from "@/components/ui/Badge";

function MockupWindow({
  title,
  rightSlot,
  className,
  children,
}: {
  title: string;
  rightSlot?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex w-full flex-col overflow-hidden rounded-3xl border border-border-default bg-primary text-text-primary shadow-[var(--shadow-modal)]",
        className
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-default bg-surface px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-error" />
          <span className="h-2.5 w-2.5 rounded-full bg-warning" />
          <span className="h-2.5 w-2.5 rounded-full bg-success" />
          <span className="ml-2 text-xs font-medium text-text-secondary">
            {title}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-text-secondary/75">
            Dados ilustrativos
          </span>
          {rightSlot ? (
            <div className="flex items-center gap-1.5">{rightSlot}</div>
          ) : null}
        </div>
      </div>
      {children}
    </div>
  );
}

/**
 * Mockup 1: Visão geral do painel (/painel) com sidebar, métricas e saúde das comunidades.
 */
export function DashboardPreviewMockup({ className }: { className?: string }) {
  const navItems = [
    { label: "Início", icon: LayoutDashboard, active: true },
    { label: "Inbox", icon: Inbox, active: false },
    { label: "Membros", icon: Users, active: false },
    { label: "Automações", icon: Zap, active: false },
    { label: "Tickets", icon: Ticket, active: false },
    { label: "Aprovações", icon: ShieldCheck, active: false },
  ];

  const metrics = [
    { label: "Mensagens hoje", value: "1.428", icon: MessageSquare },
    { label: "Membros ativos", value: "4.892", icon: Users },
    { label: "Comandos usados", value: "312", icon: Terminal },
  ];

  return (
    <MockupWindow
      title="Painel · Visão geral"
      rightSlot={
        <Badge variant="success" className="px-2.5 py-0.5 text-[11px]">
          <Activity className="h-3 w-3" />
          Bots operando
        </Badge>
      }
      className={className}
    >
      <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)]">
        {/* Mini sidebar fiel ao painel */}
        <div className="hidden border-r border-border-default bg-primary p-3 sm:block">
          <div className="mb-3 rounded-2xl border border-border-default bg-surface px-2.5 py-2">
            <p className="truncate text-[11px] font-semibold text-text-primary">
              Comunidade Pro
            </p>
            <p className="text-[10px] text-text-secondary">Plano Pro · Ativo</p>
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className={cn(
                    "flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium",
                    item.active
                      ? "bg-accent-soft text-accent-soft-text"
                      : "text-text-secondary"
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </div>
              );
            })}
          </nav>
        </div>

        {/* Área principal do /painel */}
        <div className="min-w-0 space-y-3 bg-surface p-3 sm:space-y-3.5 sm:p-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {metrics.map((m, idx) => {
              const Icon = m.icon;
              return (
                <div
                  key={m.label}
                  className={cn(
                    "min-w-0 rounded-2xl border border-border-default bg-primary p-3",
                    idx === 2 && "col-span-2 sm:col-span-1"
                  )}
                >
                  <div className="flex items-center justify-between gap-1 text-text-secondary">
                    <span className="truncate text-[11px]">{m.label}</span>
                    <Icon className="h-3.5 w-3.5 shrink-0 text-accent" />
                  </div>
                  <p className="mt-1.5 text-lg font-semibold tracking-tight text-text-primary sm:text-xl">
                    {m.value}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="min-w-0 rounded-2xl border border-border-default bg-primary p-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-text-primary">
                  Comunidades conectadas
                </p>
                <span className="text-[11px] text-accent">2 online</span>
              </div>
              <div className="mt-2.5 space-y-2">
                <div className="flex items-center justify-between rounded-xl bg-surface px-2.5 py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <DiscordIcon className="h-3.5 w-3.5 text-discord" />
                    <span className="truncate text-xs font-medium text-text-primary">
                      Servidor da Live
                    </span>
                  </div>
                  <Badge variant="success" className="px-2 py-0.5 text-[10px]">
                    Online
                  </Badge>
                </div>
                <div className="flex items-center justify-between rounded-xl bg-surface px-2.5 py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <TelegramIcon className="h-3.5 w-3.5 text-telegram" />
                    <span className="truncate text-xs font-medium text-text-primary">
                      Grupo Oficial
                    </span>
                  </div>
                  <Badge variant="success" className="px-2 py-0.5 text-[10px]">
                    Admin ok
                  </Badge>
                </div>
              </div>
            </div>

            <div className="min-w-0 rounded-2xl border border-border-default bg-primary p-3">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-text-primary">
                  <Sparkles className="h-3.5 w-3.5 text-accent" />
                  Resumo do dia
                </p>
                <span className="text-[10px] text-text-secondary">
                  Últimas 24h
                </span>
              </div>
              <ul className="mt-2.5 space-y-1.5 text-[11px] text-text-secondary">
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3 w-3 shrink-0 text-success" />
                  <span>18 tickets resolvidos pela equipe</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <ShieldCheck className="h-3 w-3 shrink-0 text-accent" />
                  <span>6 links suspeitos bloqueados no chat</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Ticket className="h-3 w-3 shrink-0 text-warning" />
                  <span>2 tickets abertos aguardando resposta</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </MockupWindow>
  );
}

/**
 * Mockup 2: Membros unificados (/painel/membros) com perfil, tags e moderação em 1 clique.
 */
export function MembersPreviewMockup({ className }: { className?: string }) {
  const members: Array<{
    name: string;
    handle: string;
    platforms: Platform[];
    tag: string;
    active: boolean;
  }> = [
    {
      name: "Lucas Gamer",
      handle: "@lucas_gamer",
      platforms: ["discord", "telegram"],
      tag: "Apoiador",
      active: true,
    },
    {
      name: "Marina Costa",
      handle: "@marina_dev",
      platforms: ["discord"],
      tag: "Veterana",
      active: false,
    },
    {
      name: "Pedro Henrique",
      handle: "@pedro_hs",
      platforms: ["telegram"],
      tag: "Novo",
      active: false,
    },
  ];

  return (
    <MockupWindow
      title="Membros · Perfil unificado"
      rightSlot={
        <Badge variant="primary" className="px-2.5 py-0.5 text-[11px]">
          4.892 membros
        </Badge>
      }
      className={className}
    >
      <div className="grid grid-cols-1 sm:grid-cols-[185px_minmax(0,1fr)] md:grid-cols-[205px_minmax(0,1fr)]">
        {/* Lista lateral de membros */}
        <div className="grid grid-cols-1 gap-1.5 border-b border-border-default bg-primary p-2.5 sm:block sm:space-y-1.5 sm:border-b-0 sm:border-r sm:p-3">
          {members.map((m) => (
            <div
              key={m.handle}
              className={cn(
                "rounded-2xl border px-3 py-2",
                m.active
                  ? "border-accent/30 bg-accent-soft text-accent-soft-text"
                  : "border-transparent bg-surface text-text-primary"
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold">{m.name}</span>
                <div className="flex items-center gap-1">
                  {m.platforms.includes("discord") ? (
                    <DiscordIcon className="h-3 w-3 text-discord" />
                  ) : null}
                  {m.platforms.includes("telegram") ? (
                    <TelegramIcon className="h-3 w-3 text-telegram" />
                  ) : null}
                </div>
              </div>
              <div className="mt-1 flex items-center justify-between text-[10px] opacity-80">
                <span className="truncate">{m.handle}</span>
                <span>{m.tag}</span>
              </div>
            </div>
          ))}
        </div>

        {/* Detalhes + ações de moderação em 1 clique */}
        <div className="min-w-0 space-y-3 bg-surface p-3 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-2 rounded-2xl border border-border-default bg-primary p-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-text-on-dark">
                LG
              </div>
              <div>
                <p className="text-sm font-semibold text-text-primary">
                  Lucas Gamer
                </p>
                <p className="text-[11px] text-text-secondary">
                  Membro desde Jan/2026 · 142 msgs
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              <PlatformBadge platform="discord" className="px-2 py-0.5 text-[10px]" />
              <PlatformBadge platform="telegram" className="px-2 py-0.5 text-[10px]" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="primary" className="px-2.5 py-0.5 text-[11px]">
              <Tag className="h-3 w-3" />
              Apoiador
            </Badge>
            <Badge variant="neutral" className="px-2.5 py-0.5 text-[11px]">
              Participou do torneio
            </Badge>
          </div>

          <div className="rounded-2xl border border-border-default bg-primary p-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-text-secondary">
              Moderação com auditoria
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-border-default bg-surface px-2.5 py-1 text-[11px] font-medium text-text-primary">
                <VolumeX className="h-3 w-3 text-warning" />
                Silenciar 10m
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-border-default bg-surface px-2.5 py-1 text-[11px] font-medium text-text-primary">
                <UserX className="h-3 w-3 text-text-secondary" />
                Expulsar
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-error-soft px-2.5 py-1 text-[11px] font-medium text-error">
                <Ban className="h-3 w-3" />
                Banir
              </span>
            </div>
          </div>
        </div>
      </div>
    </MockupWindow>
  );
}

/**
 * Mockup 3: Automações ("Quando -> Se -> Então") e Comandos sincronizados.
 */
export function AutomationsPreviewMockup({ className }: { className?: string }) {
  const rules = [
    {
      name: "Boas-vindas + Captcha de entrada",
      flow: "Quando: Membro entrou -> Captcha 2 min no grupo",
      runs: "184 execuções",
      platform: "telegram" as const,
      icon: ShieldCheck,
    },
    {
      name: "Anti-link & Anti-spam automático",
      flow: "Quando: Nova mensagem -> Se: link não permitido -> Apagar + Silenciar",
      runs: "42 bloqueios",
      platform: "discord" as const,
      icon: Link2Off,
    },
    {
      name: "Comando /regras e menu de suporte",
      flow: "Slash Command (Discord) + /setMyCommands (Telegram)",
      runs: "312 usos",
      platform: "discord" as const,
      icon: Terminal,
    },
    {
      name: "Fluxo em etapas: Inscrição & Triagem",
      flow: "Perguntas validadas -> Ticket ou integração HTTPS externa",
      runs: "68 sessões concluídas",
      platform: "telegram" as const,
      icon: GitBranch,
    },
  ];

  return (
    <MockupWindow
      title="Automações & Comandos"
      rightSlot={
        <Badge variant="primary" className="px-2.5 py-0.5 text-[11px]">
          <Zap className="h-3 w-3" />
          3 regras ativas
        </Badge>
      }
      className={className}
    >
      <div className="space-y-2.5 bg-surface p-3 sm:p-4">
        {rules.map((rule) => {
          const Icon = rule.icon;
          return (
            <div
              key={rule.name}
              className="flex items-start justify-between gap-2.5 rounded-2xl border border-border-default bg-primary p-3 sm:gap-3"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-soft-text">
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-xs font-semibold leading-snug text-text-primary sm:truncate">
                      {rule.name}
                    </p>
                    <PlatformBadge
                      platform={rule.platform}
                      className="px-2 py-0 text-[10px]"
                    />
                  </div>
                  <p className="mt-0.5 text-[11px] text-text-secondary">
                    {rule.flow}
                  </p>
                  <p className="mt-1 text-[10px] font-medium text-accent">
                    {rule.runs}
                  </p>
                </div>
              </div>

              {/* Toggle pill ON */}
              <div className="flex h-5 w-9 shrink-0 items-center justify-end rounded-full bg-accent p-0.5">
                <span className="h-4 w-4 rounded-full bg-white" />
              </div>
            </div>
          );
        })}

        <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-2xl border border-border-default bg-primary px-3 py-2 text-[11px]">
          <span className="flex items-center gap-1.5 text-text-secondary">
            <ShieldAlert className="h-3.5 w-3.5 text-success" />
            Captcha aprovado para @pedro_hs · Grupo Oficial
          </span>
          <span className="text-text-secondary">agora</span>
        </div>
      </div>
    </MockupWindow>
  );
}

/**
 * Mockup 4: Tickets de suporte, IA com chave própria e fila de aprovações MCP.
 */
export function TicketsAiPreviewMockup({ className }: { className?: string }) {
  return (
    <MockupWindow
      title="Tickets, IA (Chave própria) & Aprovações"
      rightSlot={
        <Badge variant="primary" className="px-2.5 py-0.5 text-[11px]">
          <Sparkles className="h-3 w-3" />
          Revisão humana ativa
        </Badge>
      }
      className={className}
    >
      <div className="grid grid-cols-1 gap-3 bg-surface p-3 sm:p-4 md:grid-cols-[1.05fr_0.95fr]">
        {/* Coluna Tickets */}
        <div className="min-w-0 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border-default bg-primary p-3.5">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-accent">
                Fila de Tickets
              </p>
              <p className="mt-0.5 text-2xl font-semibold tracking-tight text-text-primary">
                4 abertos
              </p>
            </div>
            <Badge variant="success" className="px-2.5 py-1 text-[11px]">
              18 resolvidos hoje
            </Badge>
          </div>

          <div className="rounded-2xl border border-border-default bg-primary p-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-text-primary">
                Atendimentos recentes
              </p>
              <span className="text-[11px] text-text-secondary">Ao vivo</span>
            </div>
            <div className="mt-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-2.5 py-2 text-xs sm:flex-nowrap">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-text-primary">
                    #142 · @lucas_gamer
                  </p>
                  <p className="truncate text-[10px] text-text-secondary">
                    Dúvida sobre cargo de torneio · #suporte
                  </p>
                </div>
                <Badge variant="warning" className="shrink-0 px-2 py-0.5 text-[10px]">
                  Aberto
                </Badge>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-2.5 py-2 text-xs sm:flex-nowrap">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-text-primary">
                    #141 · @marina_dev
                  </p>
                  <p className="truncate text-[10px] text-text-secondary">
                    Acesso ao canal de builds · Telegram
                  </p>
                </div>
                <Badge variant="success" className="shrink-0 px-2 py-0.5 text-[10px]">
                  Fechado
                </Badge>
              </div>
            </div>
          </div>
        </div>

        {/* Coluna IA Opcional + Aprovações */}
        <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-2xl border border-border-default bg-primary p-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-primary">
                <Sparkles className="h-3.5 w-3.5 text-accent" />
                Sugestão de resposta (IA)
              </span>
              <Badge variant="neutral" className="px-2 py-0.5 text-[10px]">
                Chave própria
              </Badge>
            </div>
            <div className="rounded-xl border border-border-default bg-surface p-2.5 text-[11px] leading-relaxed text-text-secondary">
              “Olá @lucas_gamer! O formulário de inscrição está fixado no canal #torneios até sexta às 20h.”
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-border-default bg-surface p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-text-primary">
                Aprovação humana · Fila /aprovacoes
              </span>
              <Badge variant="warning" className="px-2 py-0.5 text-[10px]">
                Pendente
              </Badge>
            </div>
            <div className="flex items-center gap-2 text-[10px] font-medium">
              <span className="rounded-full bg-accent px-2.5 py-1 text-text-on-dark">
                Aprovar ação
              </span>
              <span className="rounded-full border border-border-default bg-primary px-2.5 py-1 text-text-secondary">
                Recusar
              </span>
            </div>
          </div>
        </div>
      </div>
    </MockupWindow>
  );
}

/**
 * Mockup 5: Montador de Servidor com IA (/painel/servidor)
 */
export function ServerBuilderPreviewMockup({ className }: { className?: string }) {
  return (
    <MockupWindow
      title="Montador de Servidor · Blueprint v1"
      rightSlot={
        <Badge variant="primary" className="px-2.5 py-0.5 text-[11px]">
          <FolderTree className="h-3 w-3" />
          Simulação pronta
        </Badge>
      }
      className={className}
    >
      <div className="grid grid-cols-1 gap-3 bg-surface p-3 sm:p-4 md:grid-cols-[1.05fr_0.95fr]">
        <div className="min-w-0 space-y-2 rounded-2xl border border-border-default bg-primary p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
            Estrutura proposta (pré-visualização)
          </p>
          <div className="space-y-1.5 text-xs">
            <div className="rounded-xl bg-surface px-2.5 py-1.5">
              <span className="font-semibold text-text-primary">
                Boas-vindas &amp; Regras
              </span>
              <span className="ml-2 text-[10px] text-accent">
                preset: somente_leitura
              </span>
            </div>
            <div className="rounded-xl bg-surface px-2.5 py-1.5">
              <span className="font-semibold text-text-primary">
                Comunidade &amp; Fórum
              </span>
              <span className="ml-2 text-[10px] text-accent">
                preset: membros
              </span>
            </div>
            <div className="flex items-center justify-between rounded-xl bg-surface px-2.5 py-1.5">
              <span className="inline-flex items-center gap-1.5 font-semibold text-text-primary">
                <Volume2 className="h-3.5 w-3.5 text-discord" />
                Salas de voz temporárias (Lobby)
              </span>
              <Badge variant="success" className="px-2 py-0.5 text-[10px]">
                Auto
              </Badge>
            </div>
            <div className="rounded-xl bg-surface px-2.5 py-1.5">
              <span className="font-semibold text-text-primary">
                Moderação &amp; Logs
              </span>
              <span className="ml-2 text-[10px] text-warning">
                preset: equipe_privado
              </span>
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-2xl border border-border-default bg-primary p-3.5">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-text-primary">
                Resumo da simulação (Diff)
              </span>
              <Badge variant="success" className="px-2 py-0.5 text-[10px]">
                Aditivo · Seguro
              </Badge>
            </div>
            <p className="text-[11px] leading-relaxed text-text-secondary">
              +3 cargos com predefinições · +2 categorias · +6 canais · 1 lobby de voz temporária · 0 itens removidos.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px] font-medium">
            <span className="rounded-full bg-accent px-3 py-1.5 text-text-on-dark">
              Aprovar e aplicar
            </span>
            <span className="rounded-full border border-border-default bg-surface px-3 py-1.5 text-text-secondary">
              Editar JSON
            </span>
          </div>
        </div>
      </div>
    </MockupWindow>
  );
}

/**
 * Mockup 6: Conexões de IA suportadas (Chave própria, API/MCP e Colar Plano)
 */
export function AiConnectionsPreviewMockup({ className }: { className?: string }) {
  return (
    <MockupWindow
      title="Conexões de IA · Chaves & MCP"
      rightSlot={
        <Badge variant="neutral" className="px-2.5 py-0.5 text-[11px]">
          <Bot className="h-3 w-3" />
          Governança ativa
        </Badge>
      }
      className={className}
    >
      <div className="grid grid-cols-1 gap-2.5 bg-surface p-3 sm:grid-cols-3 sm:p-4">
        <div className="rounded-2xl border border-border-default bg-primary p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-text-primary">
            <Sparkles className="h-4 w-4 text-accent" />
            Chave própria de IA
          </div>
          <p className="mt-1.5 text-[11px] text-text-secondary">
            Anthropic (Claude), OpenAI ou Google Gemini com criptografia no servidor.
          </p>
        </div>

        <div className="rounded-2xl border border-border-default bg-primary p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-text-primary">
            <KeyRound className="h-4 w-4 text-accent" />
            Chave de API &amp; MCP
          </div>
          <p className="mt-1.5 text-[11px] text-text-secondary">
            Endpoint /api/mcp (Criador e Pro) com escopos e aprovação humana.
          </p>
        </div>

        <div className="rounded-2xl border border-border-default bg-primary p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-text-primary">
            <Terminal className="h-4 w-4 text-accent" />
            Colar plano JSON
          </div>
          <p className="mt-1.5 text-[11px] text-text-secondary">
            Gere o plano em qualquer IA externa e cole no painel para validar e simular.
          </p>
        </div>
      </div>
    </MockupWindow>
  );
}

/**
 * Mockup 7: Fluxos de Conversa em Etapas (/painel/fluxos)
 */
export function ConversationalFlowPreviewMockup({
  className,
}: {
  className?: string;
}) {
  return (
    <MockupWindow
      title="Fluxos de Conversa · Atendimento em etapas"
      rightSlot={
        <Badge variant="success" className="px-2.5 py-0.5 text-[11px]">
          <GitBranch className="h-3 w-3" />
          Discord &amp; Telegram
        </Badge>
      }
      className={className}
    >
      <div className="grid grid-cols-1 gap-3 bg-surface p-3 sm:p-4 md:grid-cols-[0.95fr_1.05fr]">
        <div className="space-y-2 rounded-2xl border border-border-default bg-primary p-3 text-xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
            Passos encadeados
          </p>
          <div className="rounded-xl bg-surface px-2.5 py-1.5">
            1. Aviso LGPD + aceite explícito
          </div>
          <div className="rounded-xl bg-surface px-2.5 py-1.5">
            2. Perguntar: e-mail e escolha do evento
          </div>
          <div className="rounded-xl bg-surface px-2.5 py-1.5">
            3. Requisição HTTPS externa (allowlist + HMAC)
          </div>
          <div className="rounded-xl bg-surface px-2.5 py-1.5">
            4. Exibir Pix/Link externo e aguardar confirmação
          </div>
          <div className="rounded-xl bg-surface px-2.5 py-1.5">
            5. Entregar cargo no Discord ou abrir ticket
          </div>
        </div>

        <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-border-default bg-primary p-3.5 text-xs">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 font-semibold text-text-primary">
                <QrCode className="h-4 w-4 text-accent" />
                Integração externa exibida no chat
              </span>
              <PlatformBadge platform="telegram" className="px-2 py-0 text-[10px]" />
            </div>
            <p className="rounded-xl border border-border-default bg-surface p-2.5 text-[11px] text-text-secondary">
              O painel não processa cartões: ele chama seu backend externo por HTTPS e exibe no chat privado o QR Code / código Pix ou link devolvido por ele.
            </p>
          </div>
          <p className="text-[10px] text-text-secondary">
            Sessão privada isolada da inbox · Limpeza automática após conclusão.
          </p>
        </div>
      </div>
    </MockupWindow>
  );
}
