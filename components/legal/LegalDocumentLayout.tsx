import type { ReactNode } from "react";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { ROUTES } from "@/lib/routes";
import { MarketingShell } from "@/components/marketing/MarketingShell";

export interface LegalSection {
  id: string;
  title: string;
  content: ReactNode;
}

export function LegalDocumentLayout({
  title,
  badge,
  version,
  effectiveDate,
  summary,
  sections,
}: {
  title: string;
  badge: string;
  version: string;
  effectiveDate: string;
  summary: string;
  sections: LegalSection[];
}) {
  return (
    <MarketingShell>
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-10">
        <div className="grid gap-10 lg:grid-cols-[260px_1fr]">
          <aside className="lg:sticky lg:top-24 lg:self-start">
            <div className="rounded-3xl border border-border-default bg-surface p-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                Índice navegável
              </p>
              <nav aria-label="Índice do documento" className="mt-3 space-y-1.5">
                {sections.map((sec) => (
                  <a
                    key={sec.id}
                    href={`#${sec.id}`}
                    className="block rounded-xl px-2.5 py-1.5 text-xs text-text-secondary hover:bg-primary hover:text-text-primary"
                  >
                    {sec.title}
                  </a>
                ))}
              </nav>

              <div className="mt-5 space-y-1.5 border-t border-border-default pt-4 text-xs text-text-secondary">
                <Link href={ROUTES.termos} className="block hover:text-accent">
                  Termos de Uso
                </Link>
                <Link
                  href={ROUTES.privacidade}
                  className="block hover:text-accent"
                >
                  Política de Privacidade
                </Link>
                <Link href={ROUTES.cookies} className="block hover:text-accent">
                  Política de Cookies
                </Link>
                <Link
                  href={ROUTES.privacidadeDpa}
                  className="block hover:text-accent"
                >
                  Anexo DPA (Operador)
                </Link>
                <Link
                  href={ROUTES.privacidadeSolicitacoes}
                  className="block font-medium text-accent hover:underline"
                >
                  Portal do Titular (LGPD) →
                </Link>
              </div>
            </div>
          </aside>

          <article className="rounded-3xl border border-border-default bg-primary p-6 sm:p-10">
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">
              {badge} • {BRAND.name}
            </p>
            <h1 className="mt-2 text-3xl font-light tracking-tight sm:text-4xl">
              {title}
            </h1>
            <p className="mt-2 text-xs text-text-secondary">
              Versão {version} • Vigência: {effectiveDate}
            </p>
            <p className="mt-4 text-sm leading-relaxed text-text-secondary">
              {summary}
            </p>

            <div className="mt-8 space-y-8 border-t border-border-default pt-8">
              {sections.map((sec) => (
                <section key={sec.id} id={sec.id} className="scroll-mt-24">
                  <h2 className="text-lg font-semibold text-text-primary">
                    {sec.title}
                  </h2>
                  <div className="mt-2.5 space-y-2.5 text-sm leading-relaxed text-text-secondary">
                    {sec.content}
                  </div>
                </section>
              ))}
            </div>
          </article>
        </div>
      </div>
    </MarketingShell>
  );
}
