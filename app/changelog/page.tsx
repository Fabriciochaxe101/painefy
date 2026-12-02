import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { MarketingShell } from "@/components/marketing/MarketingShell";

export const metadata: Metadata = {
  title: `Changelog | ${BRAND.name}`,
  description: `Histórico transparente de melhorias e entregas do ${BRAND.name}.`,
};

const RELEASES = [
  {
    version: "v2.5: Montador de Servidor IA, Multi-IA e Fluxos de Conversa",
    date: "Novembro de 2026",
    items: [
      "Montador de Servidor com IA (Blueprint v1, predefinições de permissão, simulação aditiva, salas de voz temporárias e aprovação humana).",
      "Conexões de IA flexíveis: chave própria (Anthropic, OpenAI ou Gemini), chave de API + MCP (/api/mcp) e colar plano JSON.",
      "Fluxos de Conversa em etapas para Discord e Telegram com coleta validada, HTTP externo seguro (SSRF + allowlist + HMAC), simulador ao vivo e retenção LGPD.",
    ],
  },
  {
    version: "v2.4: Produção, Saúde e LGPD",
    date: "Novembro de 2026",
    items: [
      "Monitoramento de heartbeat do worker (/status) e alertas com deduplicação 24h por e-mail e painel.",
      "RBAC completo com 5 papéis (Owner, Admin, Moderador, Atendente e Leitor), convites com expiração e trilha de auditoria CSV.",
      "Busca global Full-Text (Ctrl+K), retenção automática configurável e Portal do Titular (/privacidade/solicitacoes).",
      "Planos SaaS via Asaas com enforcement de limites no servidor, 2FA TOTP e central de ajuda.",
    ],
  },
  {
    version: "v2.3: Telegram & Discord Aprimorados",
    date: "Novembro de 2026",
    items: [
      "Processador assíncrono de fila outbox Telegram no worker com controle global/chat de rate limit e retry 429.",
      "Sincronização de GuildForum e threads ativas no Discord, embeds, MessageUpdate e diagnóstico automático de permissões.",
      "Upload seguro de mídias do Telegram para Storage privado com proxy autenticado.",
    ],
  },
  {
    version: "v2.0: Automações, Tickets, API v1 e MCP",
    date: "Outubro de 2026",
    items: [
      "Automações reativas (boas-vindas, anti-link, anti-spam, captcha no Telegram) e sistema de tickets.",
      "Webhooks HMAC SHA-256, API REST v1 em OpenAPI e servidor MCP com fila de aprovações.",
    ],
  },
];

export default async function ChangelogPage() {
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
      <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">
          Atualizações
        </p>
        <h1 className="mt-2 text-4xl font-light tracking-tight">Changelog</h1>
        <p className="mt-3 text-base text-text-secondary">
          Registro transparente das evoluções publicadas no {BRAND.name}.
        </p>

        <div className="mt-10 space-y-6">
          {RELEASES.map((rel) => (
            <article
              key={rel.version}
              className="rounded-3xl border border-border-default bg-primary p-6 sm:p-8"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-xl font-medium text-text-primary">
                  {rel.version}
                </h2>
                <span className="text-xs text-text-secondary">{rel.date}</span>
              </div>
              <ul className="mt-4 list-disc space-y-2 pl-5 text-sm text-text-secondary">
                {rel.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>
    </MarketingShell>
  );
}
