import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import { createClient } from "@/lib/supabase/server";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { ContactFormClient } from "@/components/marketing/ContactFormClient";

export const metadata: Metadata = {
  title: `Contato | ${BRAND.name}`,
  description: `Fale com a equipe do ${BRAND.name} para suporte, propostas Enterprise ou privacidade.`,
};

export default async function ContatoPage({
  searchParams,
}: {
  searchParams: Promise<{ plano?: string }>;
}) {
  const params = await searchParams;
  const isEnterpriseQuote = params.plano === "enterprise";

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
      <section className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
        <div className="rounded-3xl border border-border-default bg-primary p-6 sm:p-10">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">
            {isEnterpriseQuote ? "Comercial Enterprise" : "Fale conosco"}
          </p>
          <h1 className="mt-1 text-3xl font-light tracking-tight">
            {isEnterpriseQuote ? "Solicitar proposta Enterprise" : "Contato"}
          </h1>
          <p className="mt-3 text-sm text-text-secondary">
            {isEnterpriseQuote
              ? "Plano Enterprise a partir de R$ 899/mês com aprovação administrativa e limites sob contrato. "
              : "Dúvidas sobre planos, integrações Discord/Telegram ou suporte técnico. "}
            E-mail institucional: <strong>{LEGAL_CONFIG.contactEmail}</strong>.
          </p>

          <div className="mt-8">
            <ContactFormClient
              initialKind={isEnterpriseQuote ? "enterprise_quote" : "contact"}
            />
          </div>
        </div>
      </section>
    </MarketingShell>
  );
}
