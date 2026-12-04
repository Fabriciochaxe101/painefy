"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Bot,
  ChevronDown,
  ExternalLink,
  GitBranch,
  Menu,
} from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

interface DocSubLink {
  href: string;
  label: string;
}

interface DocGroup {
  href: string;
  title: string;
  icon: typeof BookOpen;
  items: DocSubLink[];
}

const DOC_GROUPS: DocGroup[] = [
  {
    href: "/docs",
    title: "Central de Ajuda & API",
    icon: BookOpen,
    items: [
      { href: "/docs#guias", label: "Guias Discord & Telegram" },
      { href: "/docs#faq", label: "Problemas comuns (FAQ)" },
      { href: "/docs#curl", label: "Autenticação & curl" },
      { href: "/docs#endpoints", label: "Endpoints API v1" },
    ],
  },
  {
    href: "/docs/ia",
    title: "IA, MCP & API v1",
    icon: Bot,
    items: [
      { href: "/docs/ia#formas", label: "3 formas de conectar" },
      { href: "/docs/ia#mcp", label: "Servidor MCP (/api/mcp)" },
      { href: "/docs/ia#permissoes", label: "Permissões & Status do Bot" },
      { href: "/docs/ia#aprovacao", label: "Aprovação humana" },
    ],
  },
  {
    href: "/docs/fluxos",
    title: "Fluxos HTTP & Webhooks",
    icon: GitBranch,
    items: [
      { href: "/docs/fluxos#requisicao", label: "1. Requisição enviada" },
      { href: "/docs/fluxos#resposta", label: "2. Resposta JSON" },
      { href: "/docs/fluxos#webhook", label: "3. Retomada (flow_resume)" },
      { href: "/docs/fluxos#exemplo", label: "4. Exemplo em Next.js" },
    ],
  },
];

export function DocsSidebar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navContent = (
    <div className="space-y-5">
      <div>
        <Link
          href={ROUTES.painel}
          onClick={() => setMobileOpen(false)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Voltar para o Painel
        </Link>
      </div>

      <nav aria-label="Índice da documentação" className="space-y-4">
        {DOC_GROUPS.map((group) => {
          const Icon = group.icon;
          const isActivePage = pathname === group.href;

          return (
            <div key={group.href} className="space-y-1.5">
              <Link
                href={group.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors",
                  isActivePage
                    ? "bg-accent-soft text-accent-soft-text"
                    : "text-text-primary hover:bg-secondary"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{group.title}</span>
              </Link>

              <ul className="space-y-0.5 border-l border-border-default pl-3 ml-3">
                {group.items.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className="block rounded-lg px-2.5 py-1.5 text-xs text-text-secondary transition-colors hover:bg-secondary/60 hover:text-text-primary"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-border-default pt-4">
        <a
          href="/api/v1/openapi.json"
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between rounded-xl border border-border-default bg-primary px-3 py-2 text-xs font-medium text-text-primary transition hover:border-border-strong"
        >
          <span>OpenAPI 3.1 (JSON)</span>
          <ExternalLink className="h-3.5 w-3.5 text-text-secondary" />
        </a>
      </div>
    </div>
  );

  return (
    <>
      {/* Navegação mobile/tablet */}
      <div className="mb-6 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          className="flex w-full items-center justify-between rounded-2xl border border-border-default bg-primary px-4 py-3 text-xs font-semibold text-text-primary"
        >
          <span className="inline-flex items-center gap-2">
            <Menu className="h-4 w-4 text-accent" />
            Navegar na documentação
          </span>
          <ChevronDown
            className={cn(
              "h-4 w-4 text-text-secondary transition-transform",
              mobileOpen && "rotate-180"
            )}
          />
        </button>

        {mobileOpen ? (
          <div className="mt-2 rounded-2xl border border-border-default bg-primary p-4">
            {navContent}
          </div>
        ) : null}
      </div>

      {/* Sidebar fixa no desktop */}
      <aside className="hidden lg:sticky lg:top-24 lg:self-start lg:block">
        <div className="scrollbar-none max-h-[calc(100dvh-7.5rem)] overflow-y-auto rounded-3xl border border-border-default bg-primary p-5">
          {navContent}
        </div>
      </aside>
    </>
  );
}
