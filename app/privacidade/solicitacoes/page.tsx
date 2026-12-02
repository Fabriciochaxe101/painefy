import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import { ROUTES } from "@/lib/routes";
import { PainefyLogo } from "@/components/ui/Logo";
import { DataRequestsPortalClient } from "@/components/legal/DataRequestsPortalClient";

export const metadata: Metadata = {
  title: `Portal do Titular (LGPD) | ${BRAND.name}`,
  description:
    "Solicite acesso, correção, oposição ou exclusão dos seus dados pessoais tratados nas comunidades conectadas.",
};

export default function SolicitacoesTitularPage() {
  return (
    <div className="min-h-dvh bg-surface text-text-primary">
      <header className="border-b border-border-default bg-primary">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-6">
          <Link href={ROUTES.home} className="flex items-center gap-2.5">
            <PainefyLogo size="sm" />
            <span className="text-base font-semibold">{BRAND.name}</span>
          </Link>
          <div className="flex items-center gap-4 text-sm text-text-secondary">
            <Link href={ROUTES.privacidade} className="hover:text-text-primary">
              Política de Privacidade
            </Link>
            <Link href={ROUTES.termos} className="hover:text-text-primary">
              Termos
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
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
      </main>
    </div>
  );
}
