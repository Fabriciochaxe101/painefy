import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import { createClient } from "@/lib/supabase/server";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { ContactFormClient } from "@/components/marketing/ContactFormClient";

export const metadata: Metadata = {
  title: `Contato | ${BRAND.name}`,
  description: `Fale com a equipe do ${BRAND.name} para suporte, dúvidas comerciais ou privacidade.`,
};

export default async function ContatoPage() {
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
            Fale conosco
          </p>
          <h1 className="mt-1 text-3xl font-light tracking-tight">Contato</h1>
          <p className="mt-3 text-sm text-text-secondary">
            Dúvidas sobre planos, integrações Discord/Telegram ou suporte técnico.
            E-mail institucional: <strong>{LEGAL_CONFIG.contactEmail}</strong>.
          </p>

          <div className="mt-8">
            <ContactFormClient />
          </div>
        </div>
      </section>
    </MarketingShell>
  );
}
