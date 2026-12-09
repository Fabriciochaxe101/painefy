"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Bot,
  ChevronDown,
  FolderTree,
  GitBranch,
  Inbox,
  Menu,
  Moon,
  Send,
  Sparkles,
  Sun,
  Terminal,
  Webhook,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { BRAND } from "@/lib/brand";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { useTheme } from "@/components/theme/ThemeProvider";
import { Button } from "@/components/ui/Button";
import { PainefyLogo } from "@/components/ui/Logo";

export interface NavbarDropdownItem {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
  toneClass: string;
}

export const NAVBAR_RESOURCES_ITEMS: NavbarDropdownItem[] = [
  {
    title: "Inbox Multichat",
    description: "Até 4 chats lado a lado em tempo real",
    href: `${ROUTES.recursos}#inbox`,
    icon: Inbox,
    toneClass: "bg-accent-soft text-accent",
  },
  {
    title: "Discord",
    description: "Bot oficial ou próprio, OAuth2 e Raio-X",
    href: `${ROUTES.recursos}#discord`,
    icon: Bot,
    toneClass: "bg-discord-soft text-discord",
  },
  {
    title: "Telegram",
    description: "Grupos, canais, fóruns e webhooks",
    href: `${ROUTES.recursos}#telegram`,
    icon: Send,
    toneClass: "bg-telegram-soft text-telegram",
  },
  {
    title: "Automações",
    description: "Regras visuais, anti-spam e captcha",
    href: `${ROUTES.recursos}#automacoes`,
    icon: Zap,
    toneClass: "bg-warning-soft text-warning",
  },
  {
    title: "Fluxos",
    description: "Jornadas condicionais, /voltar e dry-run",
    href: "/docs/fluxos",
    icon: GitBranch,
    toneClass: "bg-success-soft text-success",
  },
  {
    title: "Comandos",
    description: "Slash commands, embeds, botões e aliases",
    href: `${ROUTES.recursos}#comandos`,
    icon: Terminal,
    toneClass: "bg-accent-soft text-accent",
  },
  {
    title: "Montador IA",
    description: "Cargos, categorias e canais com aprovação",
    href: `${ROUTES.recursos}#montador`,
    icon: FolderTree,
    toneClass: "bg-discord-soft text-discord",
  },
  {
    title: "MCP & IA BYOK",
    description: "28 ferramentas e sua chave no painel",
    href: "/docs/ia#mcp",
    icon: Sparkles,
    toneClass: "bg-telegram-soft text-telegram",
  },
];

export const NAVBAR_GUIDES_ITEMS: NavbarDropdownItem[] = [
  {
    title: "IA & Servidor MCP",
    description: "Conectar chaves e 28 ferramentas MCP",
    href: "/docs/ia",
    icon: Sparkles,
    toneClass: "bg-accent-soft text-accent",
  },
  {
    title: "Fluxos de Conversa HTTP",
    description: "Webhooks externos, allowlist e HMAC",
    href: "/docs/fluxos",
    icon: GitBranch,
    toneClass: "bg-success-soft text-success",
  },
  {
    title: "API v1 & Endpoints",
    description: "Referência REST com autenticação pk_live_",
    href: `${ROUTES.docs}#endpoints`,
    icon: Webhook,
    toneClass: "bg-discord-soft text-discord",
  },
  {
    title: "Changelog",
    description: "Evoluções recentes publicadas no Painefy",
    href: ROUTES.changelog,
    icon: BookOpen,
    toneClass: "bg-telegram-soft text-telegram",
  },
];

export const PUBLIC_DIRECT_LINKS = [
  { href: ROUTES.precos, label: "Preços" },
  { href: ROUTES.status, label: "Status" },
  { href: ROUTES.contato, label: "Contato" },
] as const;

type DropdownKey = "recursos" | "guias";

export function MarketingNavbar({
  isAuthenticated = false,
}: {
  isAuthenticated?: boolean;
}) {
  const pathname = usePathname() || "/";
  const { theme, toggleTheme } = useTheme();
  const navId = useId();

  const [stuck, setStuck] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<DropdownKey | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileAccordion, setMobileAccordion] = useState<DropdownKey | null>("recursos");
  const [pillRect, setPillRect] = useState<{
    left: number;
    width: number;
    visible: boolean;
  }>({ left: 0, width: 0, visible: false });

  const headerRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const triggerRefs = useRef<Record<string, HTMLElement | null>>({});
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleCloseDropdown = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpenDropdown(null);
      setHoveredKey(null);
    }, 120);
  }, [clearCloseTimer]);

  const activeRouteKey = (() => {
    if (pathname.startsWith(ROUTES.recursos)) return "recursos";
    if (pathname.startsWith(ROUTES.docs) || pathname.startsWith(ROUTES.changelog)) {
      return "guias";
    }
    if (pathname.startsWith(ROUTES.precos)) return ROUTES.precos;
    if (pathname.startsWith(ROUTES.status)) return ROUTES.status;
    if (pathname.startsWith(ROUTES.contato)) return ROUTES.contato;
    return null;
  })();

  const highlightedKey = openDropdown ?? hoveredKey ?? activeRouteKey;

  const updatePillPosition = useCallback(() => {
    const listEl = listRef.current;
    if (!listEl || !highlightedKey) {
      setPillRect((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const targetEl = triggerRefs.current[highlightedKey];
    if (!targetEl) {
      setPillRect((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const liEl = (targetEl.closest("li") as HTMLElement | null) ?? targetEl;
    setPillRect({
      left: liEl.offsetLeft,
      width: liEl.offsetWidth,
      visible: true,
    });
  }, [highlightedKey]);

  useEffect(() => {
    updatePillPosition();
    window.addEventListener("resize", updatePillPosition);
    return () => window.removeEventListener("resize", updatePillPosition);
  }, [updatePillPosition]);

  useEffect(() => {
    const onScroll = () => {
      setStuck(window.scrollY > 16);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Fecha menus ao trocar de rota
  useEffect(() => {
    setOpenDropdown(null);
    setHoveredKey(null);
    setMobileMenuOpen(false);
  }, [pathname]);

  // Fecha ao clicar fora ou pressionar Escape
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (!headerRef.current?.contains(e.target as Node)) {
        setOpenDropdown(null);
        setHoveredKey(null);
      }
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        if (mobileMenuOpen) {
          setMobileMenuOpen(false);
          return;
        }
        if (openDropdown) {
          const prevKey = openDropdown;
          setOpenDropdown(null);
          setHoveredKey(null);
          triggerRefs.current[prevKey]?.focus();
        }
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openDropdown, mobileMenuOpen]);

  // Bloqueia rolagem da página enquanto o menu mobile estiver aberto
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileMenuOpen]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  function handleTriggerKeyDown(
    key: DropdownKey,
    e: ReactKeyboardEvent<HTMLElement>
  ) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      clearCloseTimer();
      setOpenDropdown(key);
      setHoveredKey(key);
    } else if (e.key === "Enter" || e.key === " ") {
      if (key === "recursos") {
        e.preventDefault();
        clearCloseTimer();
        setOpenDropdown((prev) => (prev === key ? null : key));
      }
    }
  }

  return (
    <header
      ref={headerRef}
      data-stuck={stuck ? "true" : undefined}
      className="sticky top-0 z-50 w-full"
    >
      <div className="mx-auto flex min-h-[68px] w-full max-w-7xl items-center px-3 py-2 sm:min-h-[76px] sm:px-6 sm:py-2.5 lg:px-8">
        {/* Cápsula flutuante */}
        <div
          className={cn(
            "relative flex w-full items-center justify-between gap-2 rounded-full px-3 py-1.5 transition-[background-color,box-shadow,border-color] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] sm:px-4 lg:grid lg:grid-cols-[auto_1fr_auto] lg:gap-4 xl:grid-cols-[1fr_auto_1fr]",
            stuck
              ? "border border-[var(--nav-capsule-border)] bg-[var(--nav-capsule-bg)] shadow-[var(--nav-capsule-shadow)] backdrop-blur-xl backdrop-saturate-150"
              : "border border-transparent bg-transparent shadow-none"
          )}
        >
          {/* ESQUERDA: Logo e Nome */}
          <Link
            href={ROUTES.home}
            onClick={() => {
              setMobileMenuOpen(false);
              setOpenDropdown(null);
            }}
            className="flex shrink-0 items-center gap-2.5 rounded-full py-1 pl-0.5 pr-2 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:justify-self-start"
          >
            <PainefyLogo size="sm" />
            <span className="text-[17px] font-semibold tracking-[-0.02em] text-text-primary sm:text-[18px]">
              {BRAND.name}
            </span>
          </Link>

          {/* CENTRO: Pílula flutuante de navegação (Desktop >= 1024px) */}
          <nav
            aria-label="Navegação principal"
            className="relative hidden justify-self-center lg:block"
            onMouseLeave={scheduleCloseDropdown}
          >
            <ul
              ref={listRef}
              className={cn(
                "relative flex items-center gap-0.5 rounded-full p-1 transition-[background-color,box-shadow,border-color] duration-300",
                stuck
                  ? "border border-transparent bg-transparent shadow-none"
                  : "border border-[var(--nav-track-border)] bg-[var(--nav-track-bg)]"
              )}
            >
              {/* Indicador deslizante suave */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1 bottom-1 rounded-full bg-[var(--nav-pill-bg)] shadow-[var(--nav-pill-shadow)] transition-[transform,width,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
                style={{
                  transform: `translateX(${pillRect.left}px)`,
                  width: `${pillRect.width}px`,
                  opacity: pillRect.visible ? 1 : 0,
                  left: 0,
                }}
              />

              {/* Trigger Dropdown: Recursos */}
              <li
                className="relative"
                onMouseEnter={() => {
                  clearCloseTimer();
                  setOpenDropdown("recursos");
                  setHoveredKey("recursos");
                }}
              >
                <button
                  ref={(el) => {
                    triggerRefs.current["recursos"] = el;
                  }}
                  type="button"
                  aria-expanded={openDropdown === "recursos"}
                  aria-controls={`${navId}-panel-recursos`}
                  onClick={() => {
                    clearCloseTimer();
                    setOpenDropdown((prev) =>
                      prev === "recursos" ? null : "recursos"
                    );
                  }}
                  onKeyDown={(e) => handleTriggerKeyDown("recursos", e)}
                  className={cn(
                    "relative z-10 inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-3.5 text-[13px] font-medium tracking-[-0.01em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    openDropdown === "recursos" || activeRouteKey === "recursos"
                      ? "text-text-primary"
                      : "text-text-secondary hover:text-text-primary"
                  )}
                >
                  <span>Recursos</span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 transition-transform duration-200",
                      openDropdown === "recursos" && "rotate-180"
                    )}
                  />
                </button>

                {/* Dropdown Recursos */}
                {openDropdown === "recursos" && (
                  <div
                    id={`${navId}-panel-recursos`}
                    role="region"
                    aria-label="Recursos do Painefy"
                    onMouseEnter={clearCloseTimer}
                    className="animate-nav-dropdown absolute top-[calc(100%+12px)] left-1/2 z-50 w-[560px] max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-hidden rounded-[22px] bg-[var(--nav-dropdown-bg)] shadow-[var(--nav-dropdown-shadow)] backdrop-blur-2xl backdrop-saturate-150 before:absolute before:-top-4 before:right-0 before:left-0 before:h-4 before:content-['']"
                  >
                    <div className="grid grid-cols-2 gap-1 p-2">
                      {NAVBAR_RESOURCES_ITEMS.map((item) => {
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.title}
                            href={item.href}
                            onClick={() => setOpenDropdown(null)}
                            className="group flex items-start gap-3 rounded-2xl p-2.5 transition-colors hover:bg-secondary/80 focus-visible:bg-secondary/80 focus-visible:outline-none"
                          >
                            <div
                              className={cn(
                                "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105",
                                item.toneClass
                              )}
                            >
                              <Icon className="h-[18px] w-[18px]" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[13px] font-semibold text-text-primary">
                                {item.title}
                              </p>
                              <p className="mt-0.5 line-clamp-1 text-[12px] text-text-secondary">
                                {item.description}
                              </p>
                            </div>
                          </Link>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between border-t border-border-default/70 bg-surface/60 px-4 py-2.5 text-xs">
                      <span className="text-text-secondary">
                        Visão completa da plataforma Discord e Telegram.
                      </span>
                      <Link
                        href={ROUTES.recursos}
                        onClick={() => setOpenDropdown(null)}
                        className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
                      >
                        Todos os recursos
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                )}
              </li>

              {/* Trigger Dropdown: Guias & Docs */}
              <li
                className="relative"
                onMouseEnter={() => {
                  clearCloseTimer();
                  setOpenDropdown("guias");
                  setHoveredKey("guias");
                }}
              >
                <Link
                  ref={(el) => {
                    triggerRefs.current["guias"] = el;
                  }}
                  href={ROUTES.docs}
                  aria-expanded={openDropdown === "guias"}
                  aria-controls={`${navId}-panel-guias`}
                  onClick={() => setOpenDropdown(null)}
                  onKeyDown={(e) => handleTriggerKeyDown("guias", e)}
                  className={cn(
                    "relative z-10 inline-flex h-8 items-center gap-1 rounded-full px-3.5 text-[13px] font-medium tracking-[-0.01em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    openDropdown === "guias" || activeRouteKey === "guias"
                      ? "text-text-primary"
                      : "text-text-secondary hover:text-text-primary"
                  )}
                >
                  <span>Guias</span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 transition-transform duration-200",
                      openDropdown === "guias" && "rotate-180"
                    )}
                  />
                </Link>

                {/* Dropdown Guias (Layout editorial + lista limpa) */}
                {openDropdown === "guias" && (
                  <div
                    id={`${navId}-panel-guias`}
                    role="region"
                    aria-label="Guias e documentação do Painefy"
                    onMouseEnter={clearCloseTimer}
                    className="animate-nav-dropdown absolute top-[calc(100%+12px)] left-1/2 z-50 w-[560px] max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-hidden rounded-[22px] bg-[var(--nav-dropdown-bg)] shadow-[var(--nav-dropdown-shadow)] backdrop-blur-2xl backdrop-saturate-150 before:absolute before:-top-4 before:right-0 before:left-0 before:h-4 before:content-['']"
                  >
                    <div className="grid grid-cols-[204px_minmax(0,1fr)] gap-2 p-2">
                      <Link
                        href={`${ROUTES.docs}#guias`}
                        onClick={() => setOpenDropdown(null)}
                        className="flex flex-col justify-between rounded-2xl bg-gradient-to-br from-[#0052ff] via-[#1264ff] to-[#001a6e] p-4 text-text-on-dark transition-transform duration-200 hover:scale-[1.01] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <span className="w-fit rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">
                          Documentação
                        </span>
                        <div className="mt-6">
                          <p className="text-[15px] font-semibold leading-snug text-white">
                            Central de Ajuda &amp; Tutoriais
                          </p>
                          <p className="mt-1 text-[12px] leading-relaxed text-white/80">
                            Passo a passo oficial Discord, Telegram e API v1.
                          </p>
                        </div>
                      </Link>

                      <div className="flex flex-col gap-1">
                        {NAVBAR_GUIDES_ITEMS.map((item) => {
                          const Icon = item.icon;
                          return (
                            <Link
                              key={item.title}
                              href={item.href}
                              onClick={() => setOpenDropdown(null)}
                              className="group flex items-center gap-3 rounded-2xl p-2.5 transition-colors hover:bg-secondary/80 focus-visible:bg-secondary/80 focus-visible:outline-none"
                            >
                              <div
                                className={cn(
                                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105",
                                  item.toneClass
                                )}
                              >
                                <Icon className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <p className="text-[13px] font-semibold text-text-primary">
                                  {item.title}
                                </p>
                                <p className="line-clamp-1 text-[12px] text-text-secondary">
                                  {item.description}
                                </p>
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-border-default/70 bg-surface/60 px-4 py-2.5 text-xs">
                      <span className="text-text-secondary">
                        Documentação técnica para times e integrações.
                      </span>
                      <Link
                        href={ROUTES.docs}
                        onClick={() => setOpenDropdown(null)}
                        className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
                      >
                        Abrir Docs
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                )}
              </li>

              {/* Links diretos existentes */}
              {PUBLIC_DIRECT_LINKS.map((item) => {
                const isActive = pathname.startsWith(item.href);
                return (
                  <li
                    key={item.href}
                    onMouseEnter={() => {
                      clearCloseTimer();
                      setOpenDropdown(null);
                      setHoveredKey(item.href);
                    }}
                  >
                    <Link
                      ref={(el) => {
                        triggerRefs.current[item.href] = el;
                      }}
                      href={item.href}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => setOpenDropdown(null)}
                      className={cn(
                        "relative z-10 inline-flex h-8 items-center rounded-full px-3.5 text-[13px] font-medium tracking-[-0.01em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                        isActive
                          ? "text-text-primary"
                          : "text-text-secondary hover:text-text-primary"
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* DIREITA: Tema + Entrar + Começar grátis / Ir para o painel + Botão Mobile */}
          <div className="flex shrink-0 items-center gap-2 lg:justify-self-end">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"
              }
              title={
                theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"
              }
              className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-[var(--nav-track-border)] bg-[var(--nav-track-bg)] text-text-secondary transition-colors hover:bg-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:h-9 lg:w-9"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {isAuthenticated ? (
              <Link href={ROUTES.painel} className="hidden sm:inline-flex">
                <Button
                  variant="primary"
                  size="sm"
                  className="h-9 px-4 text-[13px]"
                  rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                >
                  Ir para o painel
                </Button>
              </Link>
            ) : (
              <>
                <Link href={ROUTES.login} className="hidden sm:inline-flex">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="h-9 px-4 text-[13px]"
                  >
                    Entrar
                  </Button>
                </Link>
                <Link href={ROUTES.login} className="hidden md:inline-flex">
                  <Button
                    variant="primary"
                    size="sm"
                    className="h-9 px-4 text-[13px]"
                  >
                    Começar grátis
                  </Button>
                </Link>
              </>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? "Fechar menu" : "Abrir menu"}
              aria-expanded={mobileMenuOpen}
              aria-controls={`${navId}-mobile-sheet`}
              className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-[var(--nav-track-border)] bg-[var(--nav-track-bg)] text-text-primary transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:hidden"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Menu Mobile / Tablet expansível elegante */}
      {mobileMenuOpen && (
        <div
          id={`${navId}-mobile-sheet`}
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação móvel"
          className="fixed inset-x-0 top-[68px] bottom-0 z-50 overflow-y-auto border-t border-border-default bg-primary/95 px-4 py-5 backdrop-blur-2xl sm:top-[76px] sm:px-6 lg:hidden"
        >
          <div className="mx-auto max-w-lg space-y-3">
            {/* Dropdown Recursos (Toque amigável) */}
            <div className="overflow-hidden rounded-3xl border border-border-default bg-surface/80">
              <button
                type="button"
                aria-expanded={mobileAccordion === "recursos"}
                onClick={() =>
                  setMobileAccordion((prev) =>
                    prev === "recursos" ? null : "recursos"
                  )
                }
                className="flex min-h-[48px] w-full cursor-pointer items-center justify-between px-4 py-3 text-left text-sm font-semibold text-text-primary"
              >
                <span>Recursos</span>
                <ChevronDown
                  className={cn(
                    "h-4 w-4 text-text-secondary transition-transform duration-200",
                    mobileAccordion === "recursos" && "rotate-180"
                  )}
                />
              </button>
              {mobileAccordion === "recursos" && (
                <div className="grid gap-1 border-t border-border-default/70 p-2 sm:grid-cols-2">
                  {NAVBAR_RESOURCES_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.title}
                        href={item.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className="flex items-center gap-3 rounded-2xl p-2.5 text-left transition-colors hover:bg-primary"
                      >
                        <div
                          className={cn(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                            item.toneClass
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-text-primary">
                            {item.title}
                          </p>
                          <p className="line-clamp-2 text-[11px] leading-snug text-text-secondary">
                            {item.description}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                  <Link
                    href={ROUTES.recursos}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center justify-between rounded-2xl px-3 py-2 text-xs font-semibold text-accent hover:bg-primary sm:col-span-2"
                  >
                    <span>Ver página completa de recursos</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </div>

            {/* Dropdown Guias */}
            <div className="overflow-hidden rounded-3xl border border-border-default bg-surface/80">
              <button
                type="button"
                aria-expanded={mobileAccordion === "guias"}
                onClick={() =>
                  setMobileAccordion((prev) =>
                    prev === "guias" ? null : "guias"
                  )
                }
                className="flex min-h-[48px] w-full cursor-pointer items-center justify-between px-4 py-3 text-left text-sm font-semibold text-text-primary"
              >
                <span>Guias &amp; Documentação</span>
                <ChevronDown
                  className={cn(
                    "h-4 w-4 text-text-secondary transition-transform duration-200",
                    mobileAccordion === "guias" && "rotate-180"
                  )}
                />
              </button>
              {mobileAccordion === "guias" && (
                <div className="grid gap-1 border-t border-border-default/70 p-2">
                  {NAVBAR_GUIDES_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.title}
                        href={item.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className="flex items-center gap-3 rounded-2xl p-2.5 text-left transition-colors hover:bg-primary"
                      >
                        <div
                          className={cn(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                            item.toneClass
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-text-primary">
                            {item.title}
                          </p>
                          <p className="line-clamp-2 text-[11px] leading-snug text-text-secondary">
                            {item.description}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                  <Link
                    href={ROUTES.docs}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center justify-between rounded-2xl px-3 py-2 text-xs font-semibold text-accent hover:bg-primary"
                  >
                    <span>Central de Ajuda &amp; Docs</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </div>

            {/* Links diretos */}
            <div className="grid gap-2">
              {PUBLIC_DIRECT_LINKS.map((item) => {
                const isActive = pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "flex min-h-[48px] items-center justify-between rounded-3xl border px-4 py-3 text-sm font-medium transition-colors",
                      isActive
                        ? "border-accent/40 bg-accent-soft/50 text-text-primary"
                        : "border-border-default bg-surface/80 text-text-primary hover:bg-surface"
                    )}
                  >
                    <span>{item.label}</span>
                    <ArrowRight className="h-4 w-4 text-text-secondary" />
                  </Link>
                );
              })}
            </div>

            {/* Ações mobile */}
            <div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2">
              {isAuthenticated ? (
                <Link
                  href={ROUTES.painel}
                  onClick={() => setMobileMenuOpen(false)}
                  className="sm:col-span-2"
                >
                  <Button
                    variant="primary"
                    fullWidth
                    rightIcon={<ArrowRight className="h-4 w-4" />}
                  >
                    Ir para o painel
                  </Button>
                </Link>
              ) : (
                <>
                  <Link
                    href={ROUTES.login}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <Button variant="secondary" fullWidth>
                      Entrar
                    </Button>
                  </Link>
                  <Link
                    href={ROUTES.login}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <Button
                      variant="primary"
                      fullWidth
                      rightIcon={<ArrowRight className="h-4 w-4" />}
                    >
                      Começar grátis
                    </Button>
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
