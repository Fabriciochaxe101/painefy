"use client";

import { useState } from "react";
import {
  Check,
  ChevronRight,
  Copy,
  Eye,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import type { TelegramLinkedChatInfo } from "@/lib/telegram/permissions-api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";

interface TelegramCheckRow {
  key: string;
  section: "botfather" | "group_admin" | "forum";
  exactLabel: string;
  copyValue?: string;
  description: string;
  painefyUsage: string;
  active: boolean;
  optional?: boolean;
  unverified?: boolean;
}

export function TelegramVisualGuide({
  botUsername,
  privacyModeDisabled,
  canJoinGroups,
  webhookActive,
  selectedChat,
  onRefreshWebhook,
  onRecheck,
  rechecking,
  refreshingWebhook,
}: {
  botUsername: string;
  privacyModeDisabled: boolean;
  canJoinGroups: boolean;
  webhookActive: boolean;
  selectedChat: TelegramLinkedChatInfo | null;
  onRefreshWebhook: () => void;
  onRecheck: () => void;
  rechecking: boolean;
  refreshingWebhook: boolean;
}) {
  const { toast } = useToast();
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const chatConnected = Boolean(selectedChat);
  const isChannel = selectedChat?.chatType === "channel";
  const isAdmin = Boolean(selectedChat?.botAdmin.isAdmin);
  const adm = selectedChat?.botAdmin;

  const botFatherChecks: TelegramCheckRow[] = [
    {
      key: "privacy_mode",
      section: "botfather",
      exactLabel: "Modo de Privacidade desativado (/setprivacy → Disable)",
      copyValue: "/setprivacy",
      description:
        "Permite que o bot leia todas as mensagens enviadas no grupo, e não apenas comandos iniciados com /.",
      painefyUsage:
        "Inbox ao vivo, Automações, Anti-spam, Anti-link e Resumos IA",
      active: privacyModeDisabled,
    },
    {
      key: "join_groups",
      section: "botfather",
      exactLabel: "Permitir entrar em grupos (/setjoingroups → Enable)",
      copyValue: "/setjoingroups",
      description:
        "Permite que o bot seja adicionado a grupos e supergrupos do Telegram.",
      painefyUsage: "Conectar o bot em novos grupos e supergrupos",
      active: canJoinGroups,
    },
    {
      key: "webhook",
      section: "botfather",
      exactLabel: "Webhook oficial do Painefy registrado",
      description:
        "Canal seguro HTTPS pelo qual o Telegram entrega mensagens e eventos em tempo real.",
      painefyUsage: "Recebimento instantâneo no Inbox, Comandos e Fluxos",
      active: webhookActive,
    },
  ];

  const groupAdminChecks: TelegramCheckRow[] = isChannel
    ? [
        {
          key: "is_admin",
          section: "group_admin",
          exactLabel: "Promovido a Administrador no canal",
          description:
            "Sem cargo de Administrador no canal, o bot não pode postar mensagens ou editar informações.",
          painefyUsage: "Publicação no canal, Inbox e Montador IA",
          active: isAdmin,
        },
        {
          key: "can_change_info",
          section: "group_admin",
          exactLabel: "Alterar dados do canal (Change Channel Info)",
          copyValue: "Change Channel Info",
          description:
            "Permite alterar título, descrição e foto do canal.",
          painefyUsage: "Editar Título/Descrição pelo painel e Montador IA",
          active: Boolean(adm?.canChangeInfo),
        },
        {
          key: "can_post_messages",
          section: "group_admin",
          exactLabel: "Postar mensagens (Post Messages)",
          copyValue: "Post Messages",
          description: "Permite que o bot publique novas mensagens no canal.",
          painefyUsage: "Enviar mensagens pelo Inbox, Fluxos e Montador IA",
          active: Boolean(adm?.canPostMessages),
        },
        {
          key: "can_edit_messages",
          section: "group_admin",
          exactLabel: "Editar mensagens de outros (Edit Messages of Others)",
          copyValue: "Edit Messages of Others",
          description: "Permite editar mensagens já publicadas no canal.",
          painefyUsage: "Atualizações e correções em postagens do canal",
          active: Boolean(adm?.canEditMessages),
        },
        {
          key: "can_delete_messages",
          section: "group_admin",
          exactLabel: "Apagar mensagens de outros (Delete Messages of Others)",
          copyValue: "Delete Messages of Others",
          description: "Permite apagar mensagens do canal.",
          painefyUsage: "Limpeza e remoção de mensagens pelo Inbox/MCP",
          active: Boolean(adm?.canDeleteMessages),
        },
        {
          key: "can_invite_users",
          section: "group_admin",
          exactLabel: "Adicionar inscritos (Add Subscribers)",
          copyValue: "Add Subscribers",
          description: "Permite convidar assinantes e gerar links de convite.",
          painefyUsage: "Links de convite do canal",
          active: Boolean(adm?.canInviteUsers),
        },
      ]
    : [
        {
          key: "is_admin",
          section: "group_admin",
          exactLabel: "Promovido a Administrador no grupo",
          description:
            "Sem cargo de Administrador no grupo/supergrupo, o bot não pode alterar configurações, moderar ou gerenciar tópicos.",
          painefyUsage: "Todas as ações administrativas no Telegram",
          active: isAdmin,
          unverified: !chatConnected,
        },
        {
          key: "can_change_info",
          section: "group_admin",
          exactLabel: "Alterar dados do grupo (Change Group Info)",
          copyValue: "Alterar dados do grupo",
          description:
            "Permite alterar o título, descrição e detalhes gerais do grupo.",
          painefyUsage: "Editar Título/Descrição pelo painel e Montador IA / MCP",
          active: Boolean(adm?.canChangeInfo),
          unverified: !chatConnected,
        },
        {
          key: "can_delete_messages",
          section: "group_admin",
          exactLabel: "Apagar mensagens (Delete Messages)",
          copyValue: "Apagar mensagens",
          description: "Permite apagar mensagens enviadas por outros membros.",
          painefyUsage: "Moderação pelo Inbox, Anti-spam, Anti-link e MCP",
          active: Boolean(adm?.canDeleteMessages),
          unverified: !chatConnected,
        },
        {
          key: "can_restrict_members",
          section: "group_admin",
          exactLabel: "Banir usuários (Ban Users)",
          copyValue: "Banir usuários",
          description:
            "Permite restringir (silenciar/captcha), remover ou banir membros do grupo.",
          painefyUsage: "Captcha de entrada, Timeout, Kick e Ban pelo Inbox/MCP",
          active: Boolean(adm?.canRestrictMembers),
          unverified: !chatConnected,
        },
        {
          key: "can_invite_users",
          section: "group_admin",
          exactLabel: "Convidar usuários por link (Invite Users via Link)",
          copyValue: "Convidar usuários por link",
          description: "Permite gerar e gerenciar links de convite do grupo.",
          painefyUsage: "Gestão de convites e permissões de entrada",
          active: Boolean(adm?.canInviteUsers),
          unverified: !chatConnected,
        },
        {
          key: "can_pin_messages",
          section: "group_admin",
          exactLabel: "Fixar mensagens (Pin Messages)",
          copyValue: "Fixar mensagens",
          description: "Permite fixar ou desafixar mensagens importantes no topo.",
          painefyUsage: "Fixar regras e avisos via Montador IA / MCP",
          active: Boolean(adm?.canPinMessages),
          unverified: !chatConnected,
        },
        {
          key: "can_manage_topics",
          section: "group_admin",
          exactLabel: "Gerenciar tópicos (Manage Topics)",
          copyValue: "Gerenciar tópicos",
          description:
            "Permite criar, renomear, fechar e reabrir tópicos dentro de supergrupos com modo Fórum.",
          painefyUsage: "Aba Tópicos & Comandos e Montador IA / MCP",
          active: Boolean(adm?.canManageTopics),
          optional: chatConnected ? !selectedChat?.isForum : true,
          unverified: !chatConnected,
        },
      ];

  const allChecks = [...botFatherChecks, ...groupAdminChecks];
  const activeCount = allChecks.filter((c) => c.active).length;
  const pendingItems = allChecks.filter((c) => !c.active);
  const pendingRequiredCount = pendingItems.filter((c) => !c.optional).length;

  async function copyText(key: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    toast({ type: "success", title: `Copiado: "${value}"` });
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  }

  function renderRow(item: TelegramCheckRow) {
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
                item.active
                  ? "bg-emerald-500/15 text-emerald-300"
                  : item.unverified
                    ? "bg-sky-500/15 text-sky-300"
                    : item.optional
                      ? "bg-amber-500/15 text-amber-300"
                      : "bg-rose-500/20 text-rose-300"
              )}
            >
              {item.active
                ? "Ativado"
                : item.unverified
                  ? "Aguardando vincular grupo"
                  : item.optional
                    ? "Opcional (desativado)"
                    : "Faltando ativar no Telegram"}
            </span>
            {item.copyValue && (
              <button
                type="button"
                onClick={() => void copyText(item.key, item.copyValue!)}
                className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-neutral-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
                title="Copiar comando ou nome exato"
              >
                {copiedKey === item.key ? (
                  <>
                    <Check className="h-2.5 w-2.5 text-emerald-400" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="h-2.5 w-2.5" />
                    Copiar
                  </>
                )}
              </button>
            )}
            {item.key === "webhook" && !item.active && (
              <button
                type="button"
                disabled={refreshingWebhook}
                onClick={onRefreshWebhook}
                className="inline-flex items-center gap-1 rounded-md border border-[#2AABEE]/40 bg-[#2AABEE]/15 px-2 py-0.5 text-[10px] font-medium text-[#7dd3fc] hover:bg-[#2AABEE]/25 cursor-pointer"
              >
                <RefreshCw
                  className={cn(
                    "h-2.5 w-2.5",
                    refreshingWebhook && "animate-spin"
                  )}
                />
                Registrar webhook agora
              </button>
            )}
          </div>
          <p className="text-xs text-neutral-400">{item.description}</p>
          <p className="text-[11px] text-neutral-300">
            <span className="text-neutral-500">No Painefy:</span>{" "}
            {item.painefyUsage}
          </p>
        </div>

        {/* Switch visual azul estilo Telegram */}
        <div
          aria-label={`${item.exactLabel}: ${item.active ? "ativado" : "desativado"}`}
          className={cn(
            "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors",
            item.active ? "bg-[#2AABEE]" : "bg-neutral-700"
          )}
        >
          <span
            className={cn(
              "inline-block h-4 w-4 rounded-full bg-white transition-transform",
              item.active ? "translate-x-6" : "translate-x-1"
            )}
          />
        </div>
      </div>
    );
  }

  const visibleBotFather = onlyMissing
    ? botFatherChecks.filter((c) => !c.active)
    : botFatherChecks;
  const visibleAdmin = onlyMissing
    ? groupAdminChecks.filter((c) => !c.active)
    : groupAdminChecks;

  return (
    <Card padding="lg" className="space-y-5 border-border-default">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Eye className="h-4 w-4 text-accent" />
            <h2 className="text-base font-semibold text-text-primary">
              Onde ativar no Telegram (espelho visual em tempo real)
            </h2>
            <Badge
              variant={
                pendingRequiredCount === 0
                  ? "success"
                  : pendingRequiredCount <= 2
                    ? "warning"
                    : "error"
              }
            >
              {activeCount}/{allChecks.length} ativas
            </Badge>
          </div>
          <p className="text-xs text-text-secondary">
            Veja exatamente onde clicar no{" "}
            <strong className="text-text-primary">@BotFather</strong> e dentro do{" "}
            <strong className="text-text-primary">seu grupo no aplicativo Telegram</strong>{" "}
            para liberar Inbox, Moderação, Tópicos e Montador IA.
          </p>
        </div>

        <Button
          variant={onlyMissing ? "primary" : "outline"}
          size="sm"
          leftIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
          onClick={() => setOnlyMissing((v) => !v)}
        >
          {onlyMissing
            ? `Mostrando pendentes (${pendingItems.length})`
            : `Filtrar só o que falta (${pendingItems.length})`}
        </Button>
      </div>

      {/* Passo a passo visual em 2 lugares do Telegram */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl border border-border-default bg-surface p-4 space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
            1. No chat @BotFather (uma única vez)
          </p>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-primary">
            <span className="rounded-full border border-border-default bg-primary px-2.5 py-1 font-medium">
              Abrir @BotFather
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-text-secondary" />
            <span className="rounded-full border border-border-default bg-primary px-2.5 py-1 font-medium">
              Enviar <code>/setprivacy</code>
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-text-secondary" />
            <span className="rounded-full border border-border-default bg-primary px-2.5 py-1 font-medium">
              @{botUsername} → <strong>Disable</strong>
            </span>
          </div>
          <p className="text-[11px] text-text-secondary">
            Dica: se alterar depois que o bot já estiver no grupo, remova e adicione o bot novamente no grupo para o Telegram aplicar.
          </p>
        </div>

        <div className="rounded-2xl border border-border-default bg-surface p-4 space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
            {isChannel
              ? "2. No seu canal do Telegram (Editar → Administradores)"
              : "2. No seu grupo do Telegram (Editar → Administradores)"}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-primary">
            <span className="rounded-full border border-border-default bg-primary px-2.5 py-1 font-medium">
              {isChannel ? "Nome do canal" : "Nome do grupo"}
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-text-secondary" />
            <span className="rounded-full border border-border-default bg-primary px-2.5 py-1 font-medium">
              Editar (lápis)
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-text-secondary" />
            <span className="rounded-full border border-border-default bg-primary px-2.5 py-1 font-medium">
              Administradores → @{botUsername}
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-text-secondary" />
            <span className="rounded-full border border-accent/40 bg-accent-soft px-2.5 py-1 font-medium text-accent-soft-text">
              Ativar chaves → Salvar
            </span>
          </div>
        </div>
      </div>

      {/* Visualizador estilo Telegram */}
      <div className="rounded-2xl border border-border-default bg-[#0c0d10] p-4 sm:p-5 text-white space-y-6">
        {pendingItems.length === 0 && onlyMissing ? (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Todas as configurações recomendadas do Telegram já estão ativas!</span>
          </div>
        ) : (
          <>
            {visibleBotFather.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                  Configurações do Bot (@BotFather &amp; Webhook)
                </h3>
                <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#14151a]">
                  {visibleBotFather.map(renderRow)}
                </div>
              </div>
            )}

            {visibleAdmin.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                  {isChannel ? "Permissões de Administrador no Canal" : "Permissões de Administrador no Grupo"}{" "}
                  {selectedChat ? `(${selectedChat.title})` : ""}
                </h3>
                <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#14151a]">
                  {visibleAdmin.map(renderRow)}
                </div>
              </div>
            )}
          </>
        )}

        {/* Bloco Modo Fórum / Tópicos ou Canal de Transmissão */}
        {isChannel ? (
          <div className="rounded-xl border border-white/10 bg-[#14151a] p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-[#2AABEE]" />
                <span className="text-sm font-medium text-white">
                  Canal de Transmissão (Channel) — tudo pronto no formato de canal
                </span>
              </div>
              <Badge variant="success">Canal</Badge>
            </div>
            <p className="text-neutral-400 leading-relaxed">
              Canais do Telegram não possuem opções de <strong className="text-neutral-200">Banir usuários</strong>, <strong className="text-neutral-200">Fixar mensagens</strong> separado nem <strong className="text-neutral-200">Tópicos</strong>. Todas as permissões válidas para Canal estão listadas acima.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-white/10 bg-[#14151a] p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-[#2AABEE]" />
                <span className="text-sm font-medium text-white">
                  Modo Fórum / Tópicos (para criar vários canais/assuntos dentro do grupo)
                </span>
              </div>
              <Badge
                variant={
                  selectedChat?.isForum
                    ? "success"
                    : selectedChat
                      ? "neutral"
                      : "warning"
                }
              >
                {selectedChat
                  ? selectedChat.isForum
                    ? "Tópicos ativados"
                    : "Grupo simples (sem tópicos)"
                  : "Aguardando grupo"}
              </Badge>
            </div>
            <p className="text-neutral-400 leading-relaxed">
              Diferente do Discord, bots do Telegram <strong>não podem</strong> ligar o modo Fórum nem criar um grupo novo do zero pela API. Se você quiser criar e organizar tópicos separados pelo Painefy/MCP (como #regras, #suporte, #ofertas), abra o grupo no Telegram → <strong className="text-neutral-200">Editar (lápis) → Tópicos → Ativar</strong>.
            </p>
          </div>
        )}
      </div>

      {/* Limitações nativas do Telegram + Botão Re-verificar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-default bg-surface p-4 text-xs">
        <p className="min-w-0 flex-1 text-text-secondary">
          <strong className="text-text-primary">Observações oficiais da API do Telegram:</strong>{" "}
          não há sistema de cargos coloridos por usuário (apenas Permissões gerais dos membros + Administradores), e o Telegram não entrega histórico antigo anterior à conexão do bot.
        </p>
        <Button
          variant="secondary"
          size="sm"
          loading={rechecking}
          onClick={onRecheck}
        >
          Já configurei — Verificar novamente
        </Button>
      </div>
    </Card>
  );
}
