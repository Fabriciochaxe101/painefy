"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  FolderTree,
  GitBranch,
  Inbox,
  Lock,
  ShieldCheck,
  Sparkles,
  Terminal,
  Ticket,
  Users,
  Webhook,
} from "lucide-react";
import { BRAND } from "@/lib/brand";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DiscordIcon, TelegramIcon } from "@/components/ui/Badge";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { InboxPreviewMockup } from "@/components/marketing/InboxPreviewMockup";
import {
  AiConnectionsPreviewMockup,
  AutomationsPreviewMockup,
  ConversationalFlowPreviewMockup,
  DashboardPreviewMockup,
  MembersPreviewMockup,
  ServerBuilderPreviewMockup,
  TicketsAiPreviewMockup,
} from "@/components/marketing/ProductMockups";
import { PricingSection } from "@/components/marketing/PricingSection";

const FEATURES = [
  {
    icon: Inbox,
    title: "Inbox unificado",
    description:
      "Atenda canais do Discord, fóruns, threads e grupos/tópicos do Telegram em tempo real — com modo Multichat para até 4 chats lado a lado.",
  },
  {
    icon: ShieldCheck,
    title: "Moderação em um clique",
    description:
      "Apague mensagens, aplique timeout, expulse, bana ou desbana mantendo histórico e log de auditoria.",
  },
  {
    icon: Terminal,
    title: "Comandos ricos e automações",
    description:
      "Slash commands no Discord, setMyCommands no Telegram, embeds visuais, grade de botões, respostas efêmeras, cooldown, aliases e captcha.",
  },
  {
    icon: FolderTree,
    title: "Montador de Servidor com IA",
    description:
      "Planeje cargos com predefinições seguras, categorias, canais e salas de voz temporárias antes de aplicar.",
  },
  {
    icon: GitBranch,
    title: "Fluxos de conversa",
    description:
      "Jornadas com ramificações condicionais, comando /voltar, múltipla escolha, simulador de testes, webhooks externos e abertura de tickets.",
  },
  {
    icon: Ticket,
    title: "Tickets e aprovações",
    description:
      "Atenda chamados vinculados a cada membro e aprove ou recuse propostas vindas da API ou MCP.",
  },
  {
    icon: Sparkles,
    title: "IA BYOK e 28 ferramentas MCP",
    description:
      "Conecte sua própria chave (Anthropic, OpenAI ou Gemini) sem markup na API, use agentes MCP com 28 ferramentas ou cole planos JSON.",
  },
  {
    icon: Webhook,
    title: "Webhooks, RBAC e LGPD",
    description:
      "5 papéis RBAC, busca Full-Text (Ctrl+K), retenção automática e Portal do Titular integrados.",
  },
];

const COMPARISON_ROWS = [
  {
    need: "Atender Discord e Telegram juntos",
    before: "Discord + Telegram + bots separados",
    after: "Inbox único com modo Multichat (até 4 chats lado a lado)",
  },
  {
    need: "Organizar tickets e pedidos de ajuda",
    before: "Mensagens perdidas em vários canais e directs",
    after: "Fila de tickets vinculada ao perfil do membro",
  },
  {
    need: "Comandos, anti-spam e captchas",
    before: "Vários bots separados sem histórico único",
    after: "Comandos ricos, regras e fluxos centralizados com auditoria",
  },
  {
    need: "Controle de equipe e LGPD",
    before: "Token compartilhado sem trilha de quem fez o quê",
    after: "5 papéis RBAC, logs CSV e retenção automática",
  },
];

const HOW_IT_WORKS_STEPS = [
  {
    num: "01",
    title: "Conecte bot oficial ou bot próprio",
    desc: "Autorize o bot oficial ou conecte seu bot próprio do Discord via OAuth2, cadastre seu bot do Telegram no @BotFather e valide canais no Raio-X.",
  },
  {
    num: "02",
    title: "Organize canais, automações e fluxos",
    desc: "Use o Montador IA para estruturar o servidor, defina regras automáticas e publique fluxos em etapas com modelos prontos.",
  },
  {
    num: "03",
    title: "Opere em equipe com governança",
    desc: "Atenda no Inbox e em Tickets com 5 papéis RBAC, aprovações humanas para IA/MCP e conformidade LGPD.",
  },
];

const AUDIENCES = [
  {
    icon: Users,
    title: "Criadores e streamers",
    desc: "Centralize mensagens do Discord e grupos de apoiadores no Telegram sem alternar entre abas ou aplicativos.",
  },
  {
    icon: GitBranch,
    title: "Comunidades com checkout externo",
    desc: "Colete dados em fluxos conversacionais, consulte seu próprio backend via HTTPS e entregue cargos automaticamente.",
  },
  {
    icon: Bot,
    title: "Equipes que usam IA e automação",
    desc: "Conecte Anthropic, OpenAI ou Gemini com sua chave ou integre agentes MCP mantendo aprovação humana obrigatória.",
  },
  {
    icon: ShieldCheck,
    title: "Operações de suporte e moderação",
    desc: "Atenda tickets ligados ao histórico do membro, audite cada ação em CSV e configure retenção de dados pela LGPD.",
  },
];

const FAQS = [
  {
    q: "É permitido pelo Discord e Telegram?",
    a: "Sim. Operamos 100% via APIs e bots oficiais (bot oficial ou bot próprio do Discord via Bot Gateway/OAuth2 e Telegram Bot API via @BotFather). Nunca solicitamos sua senha nem usamos selfbots.",
  },
  {
    q: "Vocês guardam minhas mensagens e respostas dos fluxos?",
    a: "Mensagens do inbox ficam armazenadas apenas durante o prazo de retenção escolhido pelo workspace (30, 90, 365 dias ou sem limite). Respostas temporárias de sessões de Fluxos de Conversa não vão para o inbox e são limpas após a conclusão ou dentro da retenção curta configurada.",
  },
  {
    q: "O Painefy processa pagamentos ou coleta número de cartão?",
    a: "Não. O Painefy nunca processa pagamentos de membros nem aceita campos de cartão de crédito/CVV. Nos Fluxos de Conversa, você pode chamar seu próprio backend externo via HTTPS (com allowlist e assinatura HMAC) e exibir no chat o código Pix copia e cola ou link de checkout que seu sistema devolver.",
  },
  {
    q: "Quais IAs posso conectar no painel?",
    a: "Três caminhos coexistem: (1) cadastrar sua própria chave da Anthropic (Claude), OpenAI ou Google Gemini em Configurações; (2) conectar agentes via chave de API e servidor MCP nos planos Criador, Pro e Enterprise; ou (3) copiar o prompt universal e colar o plano JSON gerado por qualquer IA.",
  },
  {
    q: "Uma IA externa pode alterar meu servidor ou publicar um fluxo sozinha?",
    a: "Não. Toda proposta enviada por MCP, API v1 ou geração por IA é salva apenas como rascunho e cria um pedido em Aprovações. Um administrador humano precisa revisar e aprovar antes de qualquer alteração.",
  },
  {
    q: "Como funciona o Montador de Servidor com IA?",
    a: "Ele lê apenas nomes de cargos e canais (nunca mensagens de membros), gera um Blueprint v1 com predefinições de permissão seguras, simula as mudanças em um resumo visual e aplica de forma aditiva no Discord ou Telegram após confirmação humana.",
  },
  {
    q: "O plano Grátis expira ou exige chave paga de servidor para IA?",
    a: "Não. O plano Grátis é gratuito de forma contínua, sem exigir cartão, com 1 comunidade e 1 fluxo ativo. Todos os planos permitem usar IA conectando a sua própria chave de API (Anthropic, OpenAI ou Gemini); você paga diretamente ao provedor.",
  },
  {
    q: "Posso cancelar ou trocar meu plano pago quando quiser?",
    a: "Sim. Ao cancelar uma assinatura paga (Criador ou Pro), você mantém acesso ao plano contratado até o término do período já pago, migrando para o plano Grátis depois disso.",
  },
  {
    q: "Como funciona o controle de acesso da minha equipe?",
    a: "O workspace oferece 5 papéis RBAC (Owner, Admin, Moderador, Atendente e Leitor), além de autenticação em duas etapas (2FA TOTP) e log de auditoria exportável em CSV.",
  },
  {
    q: "Posso fazer triagem de tickets e inscrições em etapas?",
    a: "Sim. O construtor de Fluxos de Conversa já traz modelos prontos para triagem de suporte, inscrição em eventos, candidatura de moderadores, pesquisa NPS e checkout externo.",
  },
];

export function LandingClient({
  isAuthenticated = false,
}: {
  isAuthenticated?: boolean;
}) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <MarketingShell isAuthenticated={isAuthenticated} showBrandWatermark>
      {/* JSON-LD estruturado */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify([
            {
              "@context": "https://schema.org",
              "@type": "SoftwareApplication",
              name: BRAND.name,
              applicationCategory: "BusinessApplication",
              operatingSystem: "Web",
              description: BRAND.description,
              offers: {
                "@type": "Offer",
                price: "0",
                priceCurrency: "BRL",
              },
            },
            {
              "@context": "https://schema.org",
              "@type": "FAQPage",
              mainEntity: FAQS.map((f) => ({
                "@type": "Question",
                name: f.q,
                acceptedAnswer: {
                  "@type": "Answer",
                  text: f.a,
                },
              })),
            },
          ]),
        }}
      />

      {/* HERO */}
      <section className="mx-auto max-w-7xl px-4 pb-12 pt-10 sm:px-6 sm:pb-16 sm:pt-16 lg:px-10 lg:pt-20">
        <div className="mx-auto max-w-4xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-border-default bg-surface px-3.5 py-1.5 text-xs font-medium text-text-secondary sm:px-4">
            <span>Feito para criadores, equipes e comunidades no Brasil</span>
          </div>

          <h1 className="mt-5 text-[32px] leading-[1.12] font-light tracking-tight text-text-primary sm:mt-6 sm:text-5xl md:text-6xl lg:text-7xl">
            Sua comunidade Discord e Telegram em um único painel.
          </h1>

          <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-text-secondary sm:mt-6 sm:text-lg">
            {BRAND.description} Monte servidores com IA, crie fluxos de conversa em etapas e opere em equipe com aprovação humana.
          </p>

          <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:mt-8 sm:flex-row sm:items-center">
            <Link
              href={isAuthenticated ? ROUTES.painel : ROUTES.login}
              className="w-full sm:w-auto"
            >
              <Button
                variant="primary"
                rightIcon={<ArrowRight className="h-4 w-4" />}
                className="h-12 w-full px-7 text-base sm:w-auto"
              >
                {isAuthenticated ? "Ir para o painel" : "Começar grátis"}
              </Button>
            </Link>
            <Link href={ROUTES.recursos} className="w-full sm:w-auto">
              <Button
                variant="secondary"
                className="h-12 w-full px-7 text-base sm:w-auto"
              >
                Explorar recursos
              </Button>
            </Link>
          </div>
          <p className="mt-4 text-xs text-text-secondary">
            Sem cartão de crédito · Plano Grátis contínuo · 5 minutos para conectar
          </p>
        </div>

        {/* Card gradiente azul com mockup do Inbox */}
        <div className="mt-10 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0052ff] via-[#1264ff] to-[#0a1b4e] p-3 shadow-xl sm:mt-14 sm:rounded-[32px] sm:p-8 lg:p-10">
          <InboxPreviewMockup />
        </div>
      </section>

      {/* FAIXA FUNCIONA COM */}
      <section className="border-y border-border-default bg-surface py-6 sm:py-8">
        <div className="mx-auto max-w-7xl space-y-4 px-4 sm:px-6 lg:px-10">
          <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-text-secondary sm:gap-8 sm:text-sm lg:gap-10">
            <span className="text-xs font-semibold uppercase tracking-wider">
              Funciona com
            </span>
            <span className="inline-flex items-center gap-2 font-medium text-text-primary">
              <DiscordIcon className="h-5 w-5 text-discord" />
              Discord (bot oficial ou próprio)
            </span>
            <span className="inline-flex items-center gap-2 font-medium text-text-primary">
              <TelegramIcon className="h-5 w-5 text-telegram" />
              Telegram (grupos, canais e fóruns)
            </span>
            <span className="inline-flex items-center gap-2 font-medium text-text-primary">
              <Bot className="h-4 w-4 text-accent" />
              Anthropic · OpenAI · Gemini · MCP
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 border-t border-border-default/70 pt-4 text-xs text-text-secondary">
            <span className="font-medium text-text-primary">28 ferramentas MCP</span>
            <span aria-hidden="true" className="hidden text-border-default sm:inline">·</span>
            <span className="font-medium text-text-primary">Até 4 chats simultâneos no Inbox</span>
            <span aria-hidden="true" className="hidden text-border-default sm:inline">·</span>
            <span className="font-medium text-text-primary">5 papéis RBAC + auditoria</span>
            <span aria-hidden="true" className="hidden text-border-default sm:inline">·</span>
            <span className="font-medium text-text-primary">BYOK sem markup na IA</span>
          </div>
        </div>
      </section>

      {/* COMO FUNCIONA EM 3 PASSOS */}
      <section className="mx-auto max-w-7xl px-4 pt-14 sm:px-6 sm:pt-20 lg:px-10">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">
            Sem atrito técnico
          </p>
          <h2 className="mt-2 text-3xl font-light tracking-tight text-text-primary sm:text-4xl">
            Do bot conectado à operação organizada em 3 passos
          </h2>
        </div>
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {HOW_IT_WORKS_STEPS.map((s) => (
            <Card key={s.num} padding="lg" className="rounded-3xl sm:rounded-[32px]">
              <span className="font-mono text-xs font-semibold text-accent">
                PASSO {s.num}
              </span>
              <h3 className="mt-3 text-lg font-semibold text-text-primary">
                {s.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                {s.desc}
              </p>
            </Card>
          ))}
        </div>
      </section>

      {/* SHOWCASE VISUAL DO PAINEL */}
      <section className="mx-auto max-w-7xl px-4 pt-14 sm:px-6 sm:pt-20 lg:px-10">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">
            Veja por dentro
          </p>
          <h2 className="mt-2 text-3xl font-light tracking-tight text-text-primary sm:text-4xl lg:text-5xl">
            Cada parte da operação no seu lugar
          </h2>
          <p className="mt-3 text-sm text-text-secondary sm:text-base">
            Telas desenhadas para quem modera, organiza e atende comunidades todos os dias sem precisar trocar de aba.
          </p>
        </div>

        <div className="mt-10 space-y-12 sm:mt-14 sm:space-y-16">
          {/* Mockup 1: Visão geral */}
          <div className="grid items-center gap-6 sm:gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="min-w-0 space-y-4 lg:col-span-5">
              <span className="inline-flex rounded-full border border-border-default bg-surface px-3.5 py-1 text-xs font-medium text-text-secondary">
                Painel · Visão geral
              </span>
              <h3 className="text-2xl font-light tracking-tight text-text-primary sm:text-3xl">
                Métricas ao vivo e saúde dos bots em segundos
              </h3>
              <p className="text-sm leading-relaxed text-text-secondary">
                Acompanhe volume de mensagens, membros ativos, comandos executados e saúde dos bots oficiais ou próprios no Discord e Telegram logo ao entrar.
              </p>
              <ul className="space-y-2 text-sm text-text-secondary">
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Monitoramento Multi-Bot em tempo real de hierarquia e webhooks</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Raio-X de permissões por canal e tópico para prevenir bloqueios</span>
                </li>
              </ul>
            </div>
            <div className="min-w-0 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0052ff] via-[#1264ff] to-[#0a1b4e] p-3 shadow-xl sm:rounded-[32px] sm:p-6 lg:col-span-7">
              <DashboardPreviewMockup />
            </div>
          </div>

          {/* Mockup 2: Membros unificados & moderação */}
          <div className="grid items-center gap-6 sm:gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="order-2 min-w-0 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0052ff] via-[#1264ff] to-[#0a1b4e] p-3 shadow-xl sm:rounded-[32px] sm:p-6 lg:order-1 lg:col-span-7">
              <MembersPreviewMockup />
            </div>
            <div className="order-1 min-w-0 space-y-4 lg:order-2 lg:col-span-5">
              <span className="inline-flex rounded-full border border-border-default bg-surface px-3.5 py-1 text-xs font-medium text-text-secondary">
                Membros &amp; Moderação
              </span>
              <h3 className="text-2xl font-light tracking-tight text-text-primary sm:text-3xl">
                Perfis unificados entre Discord e Telegram
              </h3>
              <p className="text-sm leading-relaxed text-text-secondary">
                Veja identidades vinculadas, tags personalizadas, notas da equipe e histórico de mensagens sem caçar usuário em dois apps diferentes.
              </p>
              <ul className="space-y-2 text-sm text-text-secondary">
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Silenciar, expulsar, banir ou desbanir em um clique</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Registro completo no log de auditoria e retenção LGPD</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Mockup 3: Automações e Comandos */}
          <div className="grid items-center gap-6 sm:gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="min-w-0 space-y-4 lg:col-span-5">
              <span className="inline-flex rounded-full border border-border-default bg-surface px-3.5 py-1 text-xs font-medium text-text-secondary">
                Automações &amp; Comandos
              </span>
              <h3 className="text-2xl font-light tracking-tight text-text-primary sm:text-3xl">
                Regras Quando → Se → Então e comandos sincronizados
              </h3>
              <p className="text-sm leading-relaxed text-text-secondary">
                Automatize boas-vindas, captcha de entrada contra raids no Telegram, anti-link, anti-spam e comandos /slash com embeds, grade de botões clicáveis, respostas efêmeras, cooldown e aliases.
              </p>
              <ul className="space-y-2 text-sm text-text-secondary">
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Publique comandos ricos e regras visuais sem mexer em código</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Histórico em tempo real e webhooks de entrada por segredo HMAC</span>
                </li>
              </ul>
            </div>
            <div className="min-w-0 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0052ff] via-[#1264ff] to-[#0a1b4e] p-3 shadow-xl sm:rounded-[32px] sm:p-6 lg:col-span-7">
              <AutomationsPreviewMockup />
            </div>
          </div>

          {/* Mockup 4: Montador de Servidor com IA (salas de voz temporárias aqui) */}
          <div className="grid items-center gap-6 sm:gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="order-2 min-w-0 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0052ff] via-[#1264ff] to-[#0a1b4e] p-3 shadow-xl sm:rounded-[32px] sm:p-6 lg:order-1 lg:col-span-7">
              <ServerBuilderPreviewMockup />
            </div>
            <div className="order-1 min-w-0 space-y-4 lg:order-2 lg:col-span-5">
              <span className="inline-flex rounded-full border border-border-default bg-surface px-3.5 py-1 text-xs font-medium text-text-secondary">
                Montador de Servidor IA
              </span>
              <h3 className="text-2xl font-light tracking-tight text-text-primary sm:text-3xl">
                Estruture seu servidor ou grupo com segurança antes de aplicar
              </h3>
              <p className="text-sm leading-relaxed text-text-secondary">
                Descreva sua comunidade, escolha um modelo ou cole um Blueprint JSON. O painel valida com predefinições de permissão, cria salas de voz temporárias sob demanda no Discord e simula o resultado antes da aprovação humana.
              </p>
              <ul className="space-y-2 text-sm text-text-secondary">
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Modo aditivo por padrão e confirmação extra para cargos de equipe</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Nunca lê mensagens de membros para gerar sugestões</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Mockup 5: Fluxos de Conversa em Etapas */}
          <div className="grid items-center gap-6 sm:gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="min-w-0 space-y-4 lg:col-span-5">
              <span className="inline-flex rounded-full border border-border-default bg-surface px-3.5 py-1 text-xs font-medium text-text-secondary">
                Fluxos de Conversa
              </span>
              <h3 className="text-2xl font-light tracking-tight text-text-primary sm:text-3xl">
                Atendimento em etapas no privado do Discord e Telegram
              </h3>
              <p className="text-sm leading-relaxed text-text-secondary">
                Crie jornadas com ramificações condicionais, comando /voltar, múltipla escolha, botões, abertura de tickets e chamadas HTTPS para seu sistema externo (exibindo Pix copia e cola ou link devolvido por ele sem armazenar dados bancários no painel).
              </p>
              <ul className="space-y-2 text-sm text-text-secondary">
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Modelos prontos, simulador de testes (dry-run) e proteção SSRF + allowlist + HMAC</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>Diagnóstico zero-PII, aviso LGPD e limpeza automática após conclusão</span>
                </li>
              </ul>
            </div>
            <div className="min-w-0 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0052ff] via-[#1264ff] to-[#0a1b4e] p-3 shadow-xl sm:rounded-[32px] sm:p-6 lg:col-span-7">
              <ConversationalFlowPreviewMockup />
            </div>
          </div>

          {/* Mockup 6: Conecte sua própria IA */}
          <div className="grid items-center gap-6 sm:gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="order-2 min-w-0 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0052ff] via-[#1264ff] to-[#0a1b4e] p-3 shadow-xl sm:rounded-[32px] sm:p-6 lg:order-1 lg:col-span-7">
              <AiConnectionsPreviewMockup />
            </div>
            <div className="order-1 min-w-0 space-y-4 lg:order-2 lg:col-span-5">
              <span className="inline-flex rounded-full border border-border-default bg-surface px-3.5 py-1 text-xs font-medium text-text-secondary">
                Conexões de IA &amp; MCP
              </span>
              <h3 className="text-2xl font-light tracking-tight text-text-primary sm:text-3xl">
                Traga sua própria IA ou integre por chave de API e MCP
              </h3>
              <p className="text-sm leading-relaxed text-text-secondary">
                Conecte uma chave própria da Anthropic (Claude), OpenAI ou Gemini sem markup, integre agentes por API e servidor MCP com 28 ferramentas (montador, fluxos V2, comandos e diagnóstico) ou cole planos JSON de qualquer IA.
              </p>
              <div className="pt-1">
                <Link
                  href="/docs/ia"
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  Ler guia de conexão de IA e MCP →
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PARA QUEM É */}
      <section className="mx-auto max-w-7xl px-4 pt-14 sm:px-6 sm:pt-20 lg:px-10">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">
            Casos de uso reais
          </p>
          <h2 className="mt-2 text-3xl font-light tracking-tight text-text-primary sm:text-4xl">
            Para quem o {BRAND.name} foi construído
          </h2>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
          {AUDIENCES.map((aud) => {
            const Icon = aud.icon;
            return (
              <Card key={aud.title} padding="lg" className="rounded-3xl sm:rounded-[32px]">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-secondary text-text-primary">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-5 text-base font-semibold text-text-primary">
                  {aud.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                  {aud.desc}
                </p>
              </Card>
            );
          })}
        </div>
      </section>

      {/* ANTES E DEPOIS */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-10">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-light tracking-tight text-text-primary sm:text-4xl lg:text-5xl">
            Menos ferramentas soltas, mais controle operacional
          </h2>
          <p className="mt-3 text-sm text-text-secondary sm:text-base">
            Compare manter vários bots e planilhas desconectados com centralizar atendimento, moderação, fluxos e equipe.
          </p>
        </div>

        <div className="mt-10 overflow-hidden rounded-3xl border border-border-default bg-primary sm:mt-12 sm:rounded-[32px]">
          <div className="hidden border-b border-border-default bg-surface px-6 py-4 text-xs font-semibold uppercase tracking-wider text-text-secondary md:grid md:grid-cols-3">
            <span>Rotina da comunidade</span>
            <span>Antes (ferramentas separadas)</span>
            <span className="text-accent">Com o {BRAND.name}</span>
          </div>
          {COMPARISON_ROWS.map((row) => (
            <div
              key={row.need}
              className="grid gap-3 border-b border-border-default px-4 py-4 text-sm last:border-b-0 sm:px-6 sm:py-5 md:grid-cols-3 md:items-center md:gap-4"
            >
              <span className="font-semibold text-text-primary">{row.need}</span>
              <div>
                <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wider text-text-secondary md:hidden">
                  Antes
                </span>
                <span className="text-text-secondary">{row.before}</span>
              </div>
              <div>
                <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wider text-accent md:hidden">
                  Com o {BRAND.name}
                </span>
                <span className="inline-flex items-start gap-2 font-medium text-text-primary md:items-center">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent md:mt-0" />
                  <span>{row.after}</span>
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* SEÇÃO PRETA LARGURA TOTAL: TICKETS, IA & APROVAÇÕES */}
      <section className="bg-[#0a0b0d] py-14 text-white sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#60a5fa]">
              Operação sob controle
            </p>
            <h2 className="mt-2 text-3xl font-light tracking-tight sm:text-4xl lg:text-5xl">
              Tickets organizados, IA sob seu controle e aprovações humanas.
            </h2>
            <p className="mt-4 text-sm text-white/75 sm:text-base">
              Centralize chamados abertos pela comunidade, acelere respostas usando IA com a sua própria chave (Anthropic, OpenAI ou Gemini) — você paga direto ao provedor — e exija aprovação humana para propostas via API ou MCP.
            </p>
          </div>

          <div className="mt-10 grid gap-4 sm:mt-12 sm:gap-6 md:grid-cols-3">
            {[
              {
                step: "01",
                title: "Tickets ligados ao membro",
                desc: "Comandos, botões ou Fluxos de Conversa abrem tickets já associados ao perfil unificado, canal de origem e histórico recente.",
              },
              {
                step: "02",
                title: "IA com a sua própria chave",
                desc: "Desligada por padrão. Conecte Anthropic, OpenAI ou Gemini na sua conta (você paga direto ao provedor) com limite de segurança mensal editável.",
              },
              {
                step: "03",
                title: "Aprovações e equipe RBAC",
                desc: "Propostas via MCP ou API v1 aguardam revisão humana em /painel/aprovacoes, respeitando os 5 papéis RBAC.",
              },
            ].map((item) => (
              <div
                key={item.step}
                className="rounded-3xl border border-white/10 bg-white/5 p-5 sm:rounded-[32px] lg:p-7"
              >
                <span className="text-xs font-mono text-[#60a5fa]">
                  PILAR {item.step}
                </span>
                <h3 className="mt-3 text-lg font-medium sm:text-xl">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-white/75">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-8 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0052ff] via-[#1264ff] to-[#0a1b4e] p-3 shadow-xl sm:mt-10 sm:rounded-[32px] sm:p-6 lg:p-8">
            <TicketsAiPreviewMockup />
          </div>
        </div>
      </section>

      {/* GRADE DE 8 RECURSOS */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-10">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-light tracking-tight text-text-primary sm:text-4xl lg:text-5xl">
            Tudo o que sua operação diária precisa
          </h2>
        </div>

        <div className="mt-10 grid gap-4 sm:mt-12 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
          {FEATURES.map((feat) => {
            const Icon = feat.icon;
            return (
              <Card key={feat.title} padding="lg" className="rounded-3xl sm:rounded-[32px]">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-secondary text-text-primary">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-5 text-base font-semibold text-text-primary">
                  {feat.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                  {feat.description}
                </p>
              </Card>
            );
          })}
        </div>
      </section>

      {/* SEÇÃO PARA DEVS & SEGURANÇA */}
      <section className="border-y border-border-default bg-surface py-14 sm:py-20">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-2 lg:gap-10 lg:px-10">
          <div className="min-w-0 space-y-6">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-accent">
                API, Webhooks &amp; MCP
              </p>
              <h2 className="mt-2 text-2xl font-light tracking-tight text-text-primary sm:text-3xl">
                Pronto para automações, sistemas externos e MCP
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-text-secondary">
                Integre seu backend, n8n ou agentes MCP com 28 ferramentas prontas usando chaves de escopo granular e fila de aprovações para servidor, comandos e fluxos V2.
              </p>
            </div>

            <div className="overflow-hidden rounded-3xl border border-border-default bg-[#0a0b0d] p-4 font-mono text-[11px] text-white/90 sm:rounded-[32px] sm:p-6 sm:text-xs">
              <p className="text-white/50"># Propor fluxo ou enviar mensagem via API v1</p>
              <pre className="mt-2 overflow-x-auto leading-relaxed">
{`curl -X POST https://seu-painel/api/v1/messages \\
  -H "Authorization: Bearer pk_live_..." \\
  -H "Content-Type: application/json" \\
  -d '{"community_id":"...","channel_id":"...","content":"Bem-vindo!"}'`}
              </pre>
            </div>
          </div>

          <div className="flex min-w-0 flex-col justify-between rounded-3xl border border-border-default bg-primary p-6 sm:rounded-[32px] sm:p-8">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-secondary text-text-primary">
                <Lock className="h-5 w-5" />
              </div>
              <h3 className="mt-5 text-2xl font-light text-text-primary">
                Segurança, privacidade e LGPD por padrão
              </h3>
              <ul className="mt-5 space-y-3 text-sm text-text-secondary">
                <li className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  Bots oficiais ou bot próprio do Discord e Telegram via @BotFather, sem nunca pedir sua senha.
                </li>
                <li className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  Tokens criptografados no servidor (AES-256-GCM), zero segredos no navegador.
                </li>
                <li className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  Proteção SSRF, allowlist de domínios HTTPS e assinatura HMAC SHA-256 em fluxos e webhooks.
                </li>
                <li className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  Retenção configurável, limpeza de dados de sessão, 2FA TOTP e Portal do Titular.
                </li>
              </ul>
            </div>

            <div className="mt-6 flex flex-wrap gap-4 text-xs font-medium">
              <Link href={ROUTES.privacidade} className="text-accent hover:underline">
                Política de Privacidade →
              </Link>
              <Link href="/docs/ia" className="text-accent hover:underline">
                Docs de IA &amp; MCP →
              </Link>
              <Link href="/docs/fluxos" className="text-accent hover:underline">
                Docs de Fluxos HTTP →
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* PREÇOS (SINCRONIZADOS COM lib/plans.ts) */}
      <PricingSection isAuthenticated={isAuthenticated} />

      {/* FAQ (10 PERGUNTAS) */}
      <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-10">
        <h2 className="text-center text-3xl font-light tracking-tight text-text-primary sm:text-4xl">
          Perguntas frequentes
        </h2>

        <div className="mt-10 space-y-3">
          {FAQS.map((faq, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={faq.q}
                className="overflow-hidden rounded-3xl border border-border-default bg-primary"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="flex w-full cursor-pointer items-center justify-between gap-4 px-6 py-4 text-left text-sm font-medium text-text-primary hover:bg-surface"
                >
                  <span>{faq.q}</span>
                  <ChevronDown
                    className={cn(
                      "h-4 w-4 shrink-0 text-text-secondary transition-transform",
                      isOpen && "rotate-180"
                    )}
                  />
                </button>
                {isOpen && (
                  <div className="border-t border-border-default px-6 py-4 text-sm leading-relaxed text-text-secondary">
                    {faq.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* CTA FINAL */}
      <section className="mx-auto max-w-7xl px-4 pb-14 sm:px-6 sm:pb-20 lg:px-10">
        <div className="rounded-3xl bg-[#0a0b0d] px-5 py-10 text-center text-white sm:rounded-[32px] sm:px-12 sm:py-14">
          <h2 className="mx-auto max-w-2xl text-2xl font-light tracking-tight sm:text-4xl lg:text-5xl">
            Pronto para organizar sua comunidade em um só lugar?
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-sm text-white/75">
            Crie sua conta gratuita agora e gerencie suas comunidades em um único painel.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href={isAuthenticated ? ROUTES.painel : ROUTES.login}>
              <Button variant="white" className="h-12 px-7">
                {isAuthenticated ? "Abrir painel" : "Começar grátis agora"}
              </Button>
            </Link>
            <Link href={ROUTES.contato}>
              <Button
                variant="ghost"
                className="h-12 border border-white/25 px-7 text-white hover:bg-white/10 hover:text-white"
              >
                Falar com a equipe
              </Button>
            </Link>
          </div>
        </div>
      </section>
    </MarketingShell>
  );
}
