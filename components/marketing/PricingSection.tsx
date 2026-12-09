"use client";

import { useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import {
  PLAN_LIST,
  formatCurrencyBrlCents,
  formatPlanPriceBrl,
} from "@/lib/plans";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";

export function PricingSection({
  isAuthenticated = false,
  headingAs = "h2",
}: {
  isAuthenticated?: boolean;
  headingAs?: "h1" | "h2";
}) {
  const [annual, setAnnual] = useState(false);
  const HeadingTag = headingAs;

  return (
    <section id="precos" className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-10">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">
          Preços transparentes
        </p>
        <HeadingTag className="mt-2 text-3xl font-light tracking-tight text-text-primary sm:text-4xl lg:text-5xl">
          Comece grátis, escale no seu ritmo
        </HeadingTag>
        <p className="mt-3 text-sm text-text-secondary sm:text-base">
          Comece gratuitamente no plano Grátis e faça upgrade quando sua comunidade crescer.
        </p>

        <div className="mt-6 inline-flex max-w-full flex-wrap items-center justify-center gap-1 rounded-full border border-border-default bg-surface p-1">
          <button
            type="button"
            onClick={() => setAnnual(false)}
            className={cn(
              "rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer sm:px-4",
              !annual
                ? "bg-primary text-text-primary shadow-xs"
                : "text-text-secondary hover:text-text-primary"
            )}
          >
            Mensal
          </button>
          <button
            type="button"
            onClick={() => setAnnual(true)}
            className={cn(
              "rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer sm:px-4",
              annual
                ? "bg-primary text-text-primary shadow-xs"
                : "text-text-secondary hover:text-text-primary"
            )}
          >
            Anual (economize ~20%)
          </button>
        </div>
      </div>

      <div className="mt-10 grid grid-cols-1 gap-6 sm:mt-12 md:grid-cols-2 xl:grid-cols-4">
        {PLAN_LIST.map((plan) => {
          const isEnterprise = plan.id === "enterprise";
          const cents = annual
            ? plan.priceYearlyMonthlyCents
            : plan.priceMonthlyCents;

          return (
            <Card
              key={plan.id}
              padding="lg"
              featured={plan.featured}
              className={cn(
                "flex flex-col justify-between rounded-3xl sm:rounded-[32px]",
                plan.featured && "border-accent ring-1 ring-accent/25"
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xl font-semibold text-text-primary">
                    {plan.name}
                  </h3>
                  {plan.featured && (
                    <span className="rounded-full bg-accent px-3 py-0.5 text-[11px] font-semibold text-text-on-dark">
                      Mais escolhido
                    </span>
                  )}
                  {isEnterprise && (
                    <span className="rounded-full border border-border-default bg-surface px-3 py-0.5 text-[11px] font-medium text-text-secondary">
                      Sob contrato
                    </span>
                  )}
                </div>
                <p className="mt-2 text-sm text-text-secondary">
                  {plan.tagline}
                </p>

                <div className="mt-6 flex flex-wrap items-baseline gap-1">
                  {isEnterprise && (
                    <span className="w-full text-xs font-medium text-text-secondary">
                      A partir de
                    </span>
                  )}
                  <span className="text-4xl font-light tracking-tight text-text-primary">
                    {formatPlanPriceBrl(cents)}
                  </span>
                  <span className="text-sm text-text-secondary">/mês</span>
                </div>
                {isEnterprise ? (
                  <p className="mt-1 text-xs text-text-secondary">
                    Orçamento e aprovação conforme contrato
                  </p>
                ) : (
                  annual &&
                  cents > 0 && (
                    <p className="mt-1 text-xs text-success">
                      Cobrado anualmente ({formatPlanPriceBrl(cents * 12)}/ano)
                    </p>
                  )
                )}

                <ul className="mt-6 space-y-2.5 text-sm text-text-primary">
                  {plan.highlights.map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-8">
                <Link
                  href={
                    isEnterprise
                      ? `${ROUTES.contato}?plano=enterprise`
                      : isAuthenticated
                        ? ROUTES.configuracoesPlano
                        : ROUTES.login
                  }
                >
                  <Button
                    variant={plan.featured ? "primary" : "secondary"}
                    fullWidth
                  >
                    {plan.id === "free"
                      ? "Começar grátis"
                      : plan.id === "creator"
                        ? "Assinar Criador"
                        : plan.id === "pro"
                          ? "Assinar Pro"
                          : "Falar com vendas"}
                  </Button>
                </Link>
              </div>
            </Card>
          );
        })}
      </div>

      <p className="mx-auto mt-6 max-w-3xl text-center text-xs leading-relaxed text-text-secondary sm:text-sm">
        Ultrapassou o limite? Nos planos elegíveis, você pode contratar capacidade adicional ou fazer upgrade. Nenhuma cobrança extra é realizada sem sua autorização.
      </p>

      {/* Tabela comparativa gerada diretamente de lib/plans.ts */}
      <div className="mt-10 overflow-hidden rounded-3xl border border-border-default bg-primary sm:rounded-[32px]">
        <div className="border-b border-border-default bg-surface px-6 py-4">
          <h3 className="text-base font-semibold text-text-primary">
            Comparativo completo de limites por plano
          </h3>
          <p className="text-xs text-text-secondary">
            Valores sincronizados com as regras do servidor em tempo real.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border-default bg-surface/60 text-xs font-semibold uppercase tracking-wider text-text-secondary">
                <th className="px-6 py-3.5">Recurso</th>
                {PLAN_LIST.map((p) => (
                  <th key={p.id} className="px-6 py-3.5 text-text-primary">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default text-xs sm:text-sm">
              {[
                {
                  label: "Comunidades conectadas",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    p.id === "enterprise"
                      ? "Sob contrato"
                      : String(p.maxCommunities),
                },
                {
                  label: "Membros monitorados",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    p.id === "enterprise"
                      ? `A partir de ${p.maxMembers.toLocaleString("pt-BR")}`
                      : p.maxMembers.toLocaleString("pt-BR"),
                },
                {
                  label: "Capacidade adicional (excedente)",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    !p.overage.allowed
                      ? "Não disponível (R$ 0)"
                      : p.id === "enterprise"
                        ? `+${p.overage.blockSizeMembers.toLocaleString("pt-BR")} a partir de ${formatCurrencyBrlCents(p.overage.blockPriceCents)}/mês`
                        : `+${p.overage.blockSizeMembers.toLocaleString("pt-BR")} por ${formatCurrencyBrlCents(p.overage.blockPriceCents)}/mês`,
                },
                {
                  label: "Fluxos de conversa ativos",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    String(p.maxActiveFlows),
                },
                {
                  label: "Sessões de fluxo / mês",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    p.maxFlowSessionsMonth.toLocaleString("pt-BR"),
                },
                {
                  label: "Aplicações no Montador IA / mês",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    String(p.maxBlueprintAppliesMonth),
                },
                {
                  label: "IA com a sua própria chave (Anthropic, OpenAI ou Gemini)",
                  render: () => "Liberado (paga direto ao provedor)",
                },
                {
                  label: "Membros da equipe (RBAC)",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    String(p.maxTeamMembers),
                },
                {
                  label: "Chaves de API",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    String(p.maxApiKeys),
                },
                {
                  label: "Webhooks de saída (HMAC) e Servidor MCP",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    p.features.webhooks && p.features.mcp
                      ? "Incluído"
                      : "Não incluído",
                },
                {
                  label: "Retenção e suporte",
                  render: (p: (typeof PLAN_LIST)[number]) =>
                    p.id === "enterprise"
                      ? "Personalizada + suporte prioritário"
                      : `${p.retentionDays} dias`,
                },
              ].map((row) => (
                <tr key={row.label}>
                  <td className="px-6 py-3.5 font-medium text-text-primary">
                    {row.label}
                  </td>
                  {PLAN_LIST.map((p) => (
                    <td
                      key={p.id}
                      className="px-6 py-3.5 text-text-secondary"
                    >
                      {row.render(p)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
