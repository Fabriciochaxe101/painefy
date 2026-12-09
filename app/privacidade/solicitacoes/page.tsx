import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import { createClient } from "@/lib/supabase/server";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { DataRequestsPortalClient } from "@/components/legal/DataRequestsPortalClient";

export const metadata: Metadata = {
  title: `Portal do Titular (LGPD) | ${BRAND.name}`,
  description:
    "Solicite acesso, correção, oposição ou exclusão dos seus dados pessoais tratados nas comunidades conectadas.",
};

export default async function SolicitacoesTitularPage() {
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
    <MarketingShell isAuthenticated={isAuthenticated} surface="surface">
      <section className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="rounded-3xl border border-border-default bg-primary p-6 sm:p-10">
          <p className="text-xs font-medium uppercase tracking-wider text-accent">
            LGPD · Art. 18
          </p>
          <h1 className="mt-1 text-3xl font-light tracking-tight">
            Portal do Titular de Dados
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-text-secondary">
            Se você participa de uma comunidade conectada ao {BRAND.name} e deseja
            solicitar acesso, correção, oposição ou eliminação de seus dados,
            preencha o formulário abaixo. O atendimento ocorre em até 15 dias após
            confirmação de identidade. Dúvidas ao encarregado (DPO):{" "}
            <span className="font-medium text-text-primary">
              {LEGAL_CONFIG.dpoEmail}
            </span>
            .
          </p>

          <div className="mt-8">
            <DataRequestsPortalClient />
          </div>
        </div>
      </section>
    </MarketingShell>
  );
}
