"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  CreditCard,
  FileSearch,
  GitBranch,
  KeyRound,
  Lock,
  Settings,
  Sparkles,
  Users,
  Webhook,
} from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

const TABS = [
  { href: ROUTES.configuracoes, label: "Geral", icon: Settings, exact: true },
  {
    href: ROUTES.configuracoesEquipe,
    label: "Equipe",
    icon: Users,
    exact: false,
  },
  {
    href: ROUTES.configuracoesAuditoria,
    label: "Auditoria",
    icon: FileSearch,
    exact: false,
  },
  {
    href: ROUTES.configuracoesNotificacoes,
    label: "Notificações",
    icon: Bell,
    exact: false,
  },
  {
    href: ROUTES.configuracoesPrivacidade,
    label: "Privacidade (LGPD)",
    icon: Lock,
    exact: false,
  },
  {
    href: ROUTES.configuracoesPlano,
    label: "Plano e Faturas",
    icon: CreditCard,
    exact: false,
  },
  {
    href: ROUTES.configuracoesSeguranca,
    label: "Segurança e 2FA",
    icon: Lock,
    exact: false,
  },
  {
    href: ROUTES.configuracoesDesenvolvedores,
    label: "Chaves de API",
    icon: KeyRound,
    exact: false,
  },
  {
    href: ROUTES.configuracoesWebhooks,
    label: "Webhooks e Hooks",
    icon: Webhook,
    exact: false,
  },
  {
    href: ROUTES.configuracoesFluxos,
    label: "Fluxos",
    icon: GitBranch,
    exact: false,
  },
  {
    href: ROUTES.configuracoesIa,
    label: "IA",
    icon: Sparkles,
    exact: false,
  },
];

export function SettingsNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Seções de configurações"
      data-tour="settings-nav"
      className="flex flex-wrap items-center gap-2 border-b border-border-default pb-4"
    >
      {TABS.map((tab) => {
        const Icon = tab.icon;
        const active = tab.exact
          ? pathname === tab.href
          : pathname.startsWith(tab.href);

        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              "inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors",
              active
                ? "bg-accent text-text-on-dark"
                : "bg-secondary text-text-secondary hover:bg-secondary-hover hover:text-text-primary"
            )}
          >
            <Icon className="h-4 w-4" />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
