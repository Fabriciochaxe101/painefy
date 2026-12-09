import type { Metadata } from "next";
import Link from "next/link";
import {
  FolderTree,
  GitBranch,
  Inbox,
  Lock,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Ticket,
  Webhook,
} from "lucide-react";
import { BRAND } from "@/lib/brand";
import { ROUTES } from "@/lib/routes";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { MarketingShell } from "@/components/marketing/MarketingShell";

export const metadata: Metadata = {
  title: `Recursos | ${BRAND.name}`,
  description: `Conheça todos os módulos de atendimento, moderação, tickets, automações e API do ${BRAND.name}.`,
};

const ITEMS = [
  {
    id: "inbox",
    icon: Inbox,
    title: "Inbox em tempo real",
    desc: "Suporte a canais de texto, anúncios, fóruns/threads no Discord e tópicos/canais/grupos no Telegram com modo Multichat (até 4 chats simultâneos).",
  },
  {
    id: "discord",
    icon: ShieldCheck,
    title: "Moderação, Discord & Saúde dos Bots",
    desc: "Bot oficial ou bot próprio no Discord via OAuth2, expulsão, banimento, timeout e Raio-X contínuo de permissões e hierarquia.",
  },
  {
    id: "telegram",
    icon: Ticket,
    title: "Telegram, Tickets & Aprovações",
    desc: "Grupos, canais e fóruns no Telegram via webhook seguro, atendimento de tickets por membro e aprovação humana para ações do MCP.",
  },
  {
    id: "comandos",
    icon: Terminal,
    title: "Comandos ricos (Embeds & Botões)",
    desc: "Slash commands (Discord), embeds visuais, grade de botões clicáveis, respostas efêmeras, cooldown e aliases.",
  },
  {
    id: "automacoes",
    icon: Inbox,
    title: "Automações e Anti-Spam",
    desc: "Regras visuais Quando → Se → Então, boas-vindas, anti-link, anti-spam e captcha de entrada para Discord e Telegram.",
  },
  {
    id: "montador",
    icon: FolderTree,
    title: "Montador de Servidor com IA",
    desc: "Planeje cargos por predefinições, categorias, canais, mensagens fixas e salas de voz temporárias com simulação e aprovação humana.",
  },
  {
    id: "fluxos",
    icon: GitBranch,
    title: "Fluxos de Conversa em Etapas",
    desc: "Atendimentos privados no Discord e Telegram com ramificações condicionais, /voltar, dry-run e chamada HTTPS externa (SSRF + allowlist + HMAC).",
  },
  {
    id: "retencao",
    icon: Search,
    title: "Busca Full-Text e Retenção",
    desc: "Busca indexada em português com Ctrl+K e expurgo automático configurável (30, 90, 365 dias ou retenção contratual).",
  },
  {
    id: "mcp",
    icon: Webhook,
    title: "API v1, Webhooks e 28 ferramentas MCP",
    desc: "Webhooks com assinatura HMAC SHA-256, proteção SSRF e servidor MCP com 28 ferramentas e fila de aprovações.",
  },
  {
    id: "byok",
    icon: Sparkles,
    title: "IA com a sua própria chave",
    desc: "IA com a sua própria chave (Anthropic, OpenAI ou Gemini); você paga direto ao provedor, com limite mensal de segurança e sem IA da plataforma.",
  },
  {
    id: "rbac",
    icon: Lock,
    title: "Equipe RBAC & LGPD",
    desc: "5 papéis (Owner, Admin, Moderador, Atendente e Leitor), logs de auditoria em CSV e Portal do Titular.",
  },
];

export default async function RecursosPage() {
  let isAuthenticated = false;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    isAuthenticated = Boolean(user);
  } catch {
    isAuthenticated = false;
  }

  return (
    <MarketingShell isAuthenticated={isAuthenticated}>
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-10">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">
            Plataforma completa
          </p>
          <h1 className="mt-2 text-4xl font-light tracking-tight sm:text-5xl">
            Recursos do {BRAND.name}
          </h1>
          <p className="mt-4 text-base text-text-secondary">
            Tudo pensado para operar comunidades Discord e Telegram com equipe, automações e privacidade sem gambiarras.
          </p>
        </div>

        <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <Card
                key={item.title}
                id={item.id}
                padding="lg"
                className="scroll-mt-24 rounded-[32px]"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-secondary text-text-primary">
                  <Icon className="h-5 w-5" />
                </div>
                <h2 className="mt-5 text-base font-semibold text-text-primary">
                  {item.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                  {item.desc}
                </p>
              </Card>
            );
          })}
        </div>

        <div className="mt-12 flex flex-wrap gap-3">
          <Link href={ROUTES.precos}>
            <Button variant="primary">Ver preços e limites</Button>
          </Link>
          <Link href={ROUTES.docs}>
            <Button variant="secondary">Ler documentação</Button>
          </Link>
        </div>
      </section>
    </MarketingShell>
  );
}
