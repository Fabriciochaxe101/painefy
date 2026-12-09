"use client";

import { type ReactNode } from "react";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { ROUTES } from "@/lib/routes";
import { PainefyLogo } from "@/components/ui/Logo";
import { MarketingNavbar } from "@/components/marketing/MarketingNavbar";
import { CookieBanner, ManageCookiesButton } from "@/components/legal/CookieBanner";

export function MarketingHeader({
  isAuthenticated = false,
}: {
  isAuthenticated?: boolean;
}) {
  return <MarketingNavbar isAuthenticated={isAuthenticated} />;
}

export function MarketingFooter({
  showBrandWatermark = true,
  surface = "primary",
}: {
  showBrandWatermark?: boolean;
  surface?: "primary" | "surface";
}) {
  const surfaceBgClass = surface === "surface" ? "bg-surface" : "bg-primary";
  const footerContent = (
    <>
      <div className="mx-auto grid max-w-7xl grid-cols-2 gap-8 px-4 sm:px-6 lg:grid-cols-5 lg:px-10">
        <div className="col-span-2">
          <Link href={ROUTES.home} className="flex items-center gap-2.5">
            <PainefyLogo size="sm" />
            <span className="text-base font-semibold text-text-primary">
              {BRAND.name}
            </span>
          </Link>
          <p className="mt-3 max-w-xs text-xs leading-relaxed">
            {BRAND.description}
          </p>
          <p className="mt-4 text-[11px] opacity-75">
            Bots oficiais • Criptografia em servidor • Adequado à LGPD
          </p>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-text-primary">
            Produto
          </p>
          <ul className="mt-3 space-y-2 text-xs">
            <li>
              <Link href={ROUTES.recursos} className="hover:text-text-primary">
                Recursos
              </Link>
            </li>
            <li>
              <Link href={ROUTES.precos} className="hover:text-text-primary">
                Preços e limites
              </Link>
            </li>
            <li>
              <Link href={ROUTES.changelog} className="hover:text-text-primary">
                Changelog
              </Link>
            </li>
            <li>
              <Link href={ROUTES.status} className="hover:text-text-primary">
                Status do sistema
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-text-primary">
            Desenvolvedores & Suporte
          </p>
          <ul className="mt-3 space-y-2 text-xs">
            <li>
              <Link href={ROUTES.docs} className="hover:text-text-primary">
                Central de Ajuda & API
              </Link>
            </li>
            <li>
              <Link href={ROUTES.contato} className="hover:text-text-primary">
                Contato e suporte
              </Link>
            </li>
            <li>
              <Link
                href={ROUTES.privacidadeSolicitacoes}
                className="hover:text-text-primary"
              >
                Portal do Titular (LGPD)
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-text-primary">
            Legal
          </p>
          <ul className="mt-3 space-y-2 text-xs">
            <li>
              <Link href={ROUTES.termos} className="hover:text-text-primary">
                Termos de Uso
              </Link>
            </li>
            <li>
              <Link
                href={ROUTES.privacidade}
                className="hover:text-text-primary"
              >
                Política de Privacidade
              </Link>
            </li>
            <li>
              <Link href={ROUTES.cookies} className="hover:text-text-primary">
                Política de Cookies
              </Link>
            </li>
            <li>
              <Link
                href={ROUTES.privacidadeDpa}
                className="hover:text-text-primary"
              >
                Anexo DPA
              </Link>
            </li>
            <li>
              <ManageCookiesButton />
            </li>
          </ul>
        </div>
      </div>

      <div className="mx-auto mt-10 flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 pt-6 text-xs sm:px-6 lg:px-10">
        <span>© {new Date().getFullYear()} {BRAND.name}. Todos os direitos reservados.</span>
        <span>Discord & Telegram via APIs oficiais</span>
      </div>
    </>
  );

  if (showBrandWatermark) {
    return (
      <footer className="bg-gradient-to-b from-[#002c8f] to-[#001a6e] text-text-secondary">
        <div
          className={`rounded-b-[32px] ${surfaceBgClass} py-12 sm:rounded-b-[52px]`}
        >
          {footerContent}
        </div>

        <div
          aria-hidden="true"
          className="flex select-none items-center justify-center overflow-hidden px-4 py-12 sm:py-16 lg:py-20"
        >
          <div className="flex items-center gap-4 text-white/[0.14] sm:gap-6 md:gap-8">
            <svg
              viewBox="0 0 32 32"
              fill="none"
              className="h-14 w-14 shrink-0 sm:h-24 sm:w-24 md:h-32 md:w-32 lg:h-36 lg:w-36"
              xmlns="http://www.w3.org/2000/svg"
            >
              <rect
                x="4"
                y="5"
                width="10.5"
                height="9.5"
                rx="3.2"
                fill="currentColor"
              />
              <rect
                x="17.5"
                y="5"
                width="10.5"
                height="9.5"
                rx="3.2"
                fill="currentColor"
                fillOpacity="0.65"
              />
              <rect
                x="4"
                y="17.5"
                width="24"
                height="9.5"
                rx="4.2"
                fill="currentColor"
              />
            </svg>
            <span className="text-[3.5rem] font-bold leading-none tracking-[-0.04em] sm:text-[6rem] md:text-[8rem] lg:text-[9.5rem]">
              {BRAND.name.toLowerCase()}
            </span>
          </div>
        </div>

        <CookieBanner />
      </footer>
    );
  }

  return (
    <footer className={`${surfaceBgClass} py-12 text-text-secondary`}>
      {footerContent}
      <CookieBanner />
    </footer>
  );
}

export function MarketingShell({
  isAuthenticated = false,
  showBrandWatermark = true,
  surface = "primary",
  children,
}: {
  isAuthenticated?: boolean;
  showBrandWatermark?: boolean;
  surface?: "primary" | "surface";
  children: ReactNode;
}) {
  const surfaceBgClass = surface === "surface" ? "bg-surface" : "bg-primary";

  return (
    <div
      className={`flex min-h-dvh flex-col overflow-x-clip ${surfaceBgClass} text-text-primary`}
    >
      <MarketingHeader isAuthenticated={isAuthenticated} />
      <main className="flex-1">{children}</main>
      <MarketingFooter
        showBrandWatermark={showBrandWatermark}
        surface={surface}
      />
    </div>
  );
}
