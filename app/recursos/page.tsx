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
    icon: Inbox,
    title: "Inbox em tempo real",
    desc: "Suporte a canais de texto, anúncios, fóruns/threads no Discord e tópicos/canais/grupos no Telegram com anexos e embeds.",
  },
  {
    icon: ShieldCheck,
    title: "Moderação e Saúde dos Bots",
    desc: "Expulsão, banimento, desbanimento, timeout e verificação contínua de permissões, hierarquia de cargos e privacy mode.",
  },
  {
    icon: Ticket,
    title: "Tickets e Aprovações",
    desc: "Atenda chamados abertos por comandos ou botões no Discord e revise ações sensíveis enviadas pelo servidor MCP.",
  },
  {
    icon: Terminal,
    title: "Comandos e Automações",
    desc: "Sincronização automática de Slash Commands (Discord) e setMyCommands (Telegram), anti-spam, anti-link e captcha.",
  },
  {
    icon: FolderTree,
    title: "Montador de Servidor com IA",
    desc: "Planeje cargos por predefinições, categorias, canais, mensagens fixas e salas de voz temporárias com simulação e aprovação humana.",
  },
  {
    icon: GitBranch,
    title: "Fluxos de Conversa em Etapas",
    desc: "Atendimentos privados no Discord e Telegram com perguntas validadas, chamada HTTPS externa (SSRF + allowlist + HMAC) e retenção curta.",
  },
  {
    icon: Search,
    title: "Busca Full-Text e Retenção",
    desc: "Busca indexada em português com Ctrl+K e expurgo automático configurável (30, 90, 365 dias ou sem limite).",
  },
  {
    icon: Webhook,
    title: "API v1, Webhooks e MCP",
    desc: "Webhooks com assinatura HMAC SHA-256, proteção SSRF e servidor MCP com fila de aprovações.",
  },
  {
    icon: Sparkles,
    title: "IA com a sua própria chave",
    desc: "IA com a sua própria chave (Anthropic, OpenAI ou Gemini); você paga direto ao provedor, com limite mensal de segurança e sem IA da plataforma.",
  },
  {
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
              <Card key={item.title} padding="lg" className="rounded-[32px]">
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
