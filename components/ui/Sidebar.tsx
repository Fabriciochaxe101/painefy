"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Home,
  Inbox,
  Layers,
  Users,
  Terminal,
  Ticket,
  Plus,
  Radio,
  Settings,
  ShieldAlert,
  ShieldCheck,
  LogOut,
  X,
  Moon,
  Sun,
  Zap,
} from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { APP_CONFIG } from "@/lib/config";
import { useTheme } from "@/components/theme/ThemeProvider";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/components/ui/Toast";
import { Button, IconButton } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { PainefyLogo } from "@/components/ui/Logo";
import { invalidatePanelCache, setPanelCacheWorkspace } from "@/lib/client/panel-cache";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export interface SidebarWorkspaceItem {
  id: string;
  name: string;
  role: string;
}

export interface SidebarProps {
  userName?: string | null;
  userEmail?: string | null;
  userAvatarUrl?: string | null;
  workspaceId?: string | null;
  workspaceName?: string | null;
  workspaces?: SidebarWorkspaceItem[];
  unreadCount?: number;
  isSuperAdmin?: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  userName,
  userEmail,
  userAvatarUrl,
  workspaceId,
  workspaceName,
  workspaces = [],
  unreadCount = 0,
  isSuperAdmin = false,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const [signingOut, setSigningOut] = useState(false);

  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [createWsOpen, setCreateWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState("");
  const [creatingWs, setCreatingWs] = useState(false);

  const navItems: NavItem[] = [
    { href: ROUTES.painel, label: "Início", icon: Home },
    {
      href: ROUTES.inbox,
      label: "Inbox",
      icon: Inbox,
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
    { href: ROUTES.membros, label: "Membros", icon: Users },
    { href: ROUTES.comandos, label: "Comandos", icon: Terminal },
    { href: ROUTES.automacoes, label: "Automações", icon: Zap },
    { href: ROUTES.fluxos, label: "Fluxos", icon: GitBranch },
    { href: ROUTES.tickets, label: "Tickets", icon: Ticket },
    { href: ROUTES.servidor, label: "Montador IA", icon: Layers },
    { href: ROUTES.aprovacoes, label: "Aprovações", icon: ShieldCheck },
    { href: ROUTES.comunidades, label: "Comunidades", icon: Radio },
    { href: ROUTES.configuracoes, label: "Configurações", icon: Settings },
    ...(isSuperAdmin
      ? [{ href: ROUTES.admin, label: "Super Admin", icon: ShieldAlert }]
      : []),
  ];

  async function handleSignOut() {
    try {
      setSigningOut(true);
      const supabase = createClient();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      invalidatePanelCache();
      router.push(ROUTES.login);
      router.refresh();
    } catch {
      toast({
        type: "error",
        title: "Erro ao sair",
        description: "Tente novamente em alguns segundos.",
      });
    } finally {
      setSigningOut(false);
    }
  }

  async function handleSwitchWorkspace(targetId: string) {
    setWsMenuOpen(false);
    if (targetId === workspaceId) return;
    try {
      const res = await fetch("/api/workspaces", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: targetId }),
      });
      if (!res.ok) throw new Error("Falha ao alternar workspace.");
      invalidatePanelCache();
      setPanelCacheWorkspace(targetId);
      onCloseMobile();
      router.refresh();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao trocar workspace",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleCreateWorkspace(e: FormEvent) {
    e.preventDefault();
    const clean = newWsName.trim();
    if (clean.length < 2) return;
    try {
      setCreatingWs(true);
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao criar workspace.");

      toast({
        type: "success",
        title: "Workspace criado",
        description: `"${clean}" agora está ativo.`,
      });
      setCreateWsOpen(false);
      setNewWsName("");
      setWsMenuOpen(false);
      router.push(ROUTES.comunidades);
      router.refresh();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao criar workspace",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreatingWs(false);
    }
  }

  const displayName = userName || userEmail?.split("@")[0] || "Criador";
  const displayEmail = userEmail || "Conta conectada";
  const initials = displayName.slice(0, 2).toUpperCase();
  const wsName = workspaceName || "Meu workspace";
  const wsInitials = wsName.slice(0, 2).toUpperCase();
  const hasMultipleWorkspaces = workspaces.length > 1;

  function renderNavContent(isMobileDrawer = false) {
    const isCollapsed = !isMobileDrawer && collapsed;

    return (
      <div className="flex h-full flex-col justify-between bg-primary">
        <div className="scrollbar-none flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-5">
          {/* Logo levando a /painel + botão recolher */}
          <div
            className={cn(
              "flex items-center",
              isCollapsed ? "justify-center" : "justify-between"
            )}
          >
            <Link
              href={ROUTES.painel}
              onClick={onCloseMobile}
              className="flex min-w-0 items-center gap-3"
            >
              <PainefyLogo size="lg" />
              {!isCollapsed && (
                <span className="truncate text-[20px] font-semibold tracking-tight text-text-primary">
                  {APP_CONFIG.name}
                </span>
              )}
            </Link>

            {isMobileDrawer ? (
              <IconButton
                size="sm"
                variant="secondary"
                label="Fechar menu"
                onClick={onCloseMobile}
              >
                <X className="h-4 w-4" />
              </IconButton>
            ) : (
              !isCollapsed && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  label="Recolher barra lateral"
                  onClick={onToggleCollapse}
                >
                  <ChevronLeft className="h-4 w-4" />
                </IconButton>
              )
            )}
          </div>

          {!isMobileDrawer && isCollapsed && (
            <div className="flex justify-center">
              <IconButton
                size="sm"
                variant="secondary"
                label="Expandir barra lateral"
                onClick={onToggleCollapse}
              >
                <ChevronRight className="h-4 w-4" />
              </IconButton>
            </div>
          )}

          {/* Seletor de Workspace */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (isCollapsed) {
                  router.push(ROUTES.configuracoes);
                  onCloseMobile();
                } else {
                  setWsMenuOpen((prev) => !prev);
                }
              }}
              title={wsName}
              className={cn(
                "flex w-full items-center gap-3 rounded-2xl border border-border-default bg-surface text-left transition-colors hover:border-border-strong cursor-pointer",
                isCollapsed ? "justify-center p-2" : "px-3.5 py-3"
              )}
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-xs font-semibold text-accent-soft-text">
                {wsInitials}
              </div>
              {!isCollapsed && (
                <>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-medium text-text-primary">
                      {wsName}
                    </p>
                    <p className="truncate text-xs text-text-secondary">
                      Plano Criador
                    </p>
                  </div>
                  <ChevronDown
                    className={cn(
                      "h-4 w-4 shrink-0 text-text-secondary transition-transform",
                      wsMenuOpen && "rotate-180"
                    )}
                  />
                </>
              )}
            </button>

            {wsMenuOpen && !isCollapsed && (
              <div className="mt-2 space-y-1 rounded-2xl border border-border-default bg-primary p-2 shadow-[var(--shadow-modal)]">
                {hasMultipleWorkspaces &&
                  workspaces.map((ws) => (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => void handleSwitchWorkspace(ws.id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors cursor-pointer",
                        ws.id === workspaceId
                          ? "bg-accent-soft text-accent-soft-text font-medium"
                          : "text-text-primary hover:bg-secondary"
                      )}
                    >
                      <span className="truncate">{ws.name}</span>
                      {ws.id === workspaceId && (
                        <Check className="h-3.5 w-3.5 shrink-0" />
                      )}
                    </button>
                  ))}

                <Link
                  href={ROUTES.configuracoes}
                  onClick={() => {
                    setWsMenuOpen(false);
                    onCloseMobile();
                  }}
                  className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-text-secondary hover:bg-secondary hover:text-text-primary"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Configurações do workspace
                </Link>

                {hasMultipleWorkspaces && (
                  <button
                    type="button"
                    onClick={() => {
                      setWsMenuOpen(false);
                      setCreateWsOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-accent hover:bg-accent-soft cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Criar novo workspace
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Menu */}
          <nav className="flex flex-col gap-1.5" aria-label="Menu principal">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === ROUTES.painel
                  ? pathname === ROUTES.painel
                  : pathname === item.href ||
                    pathname.startsWith(`${item.href}/`);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onCloseMobile}
                  title={isCollapsed ? item.label : undefined}
                  className={cn(
                    "relative flex h-[48px] items-center rounded-2xl text-[15px] font-medium transition-colors",
                    isCollapsed
                      ? "justify-center px-0"
                      : "gap-[14px] px-4",
                    active
                      ? "bg-accent-soft text-accent-soft-text"
                      : "text-text-secondary hover:bg-secondary hover:text-text-primary"
                  )}
                >
                  <Icon
                    className={cn(
                      "h-5 w-5 shrink-0",
                      active ? "text-accent-soft-text" : "text-text-secondary"
                    )}
                  />
                  {!isCollapsed && (
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  )}

                  {item.badge !== undefined && !isCollapsed && (
                    <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-text-on-dark">
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  )}

                  {item.badge !== undefined && isCollapsed && (
                    <span className="absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full bg-accent" />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Rodapé */}
        <div className="flex flex-col gap-3 border-t border-border-default p-4">
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === "dark" ? "Modo claro" : "Modo escuro"}
            className={cn(
              "flex h-11 w-full items-center rounded-2xl text-sm font-medium text-text-secondary transition-colors hover:bg-secondary hover:text-text-primary cursor-pointer",
              isCollapsed ? "justify-center px-0" : "gap-3 px-3.5"
            )}
          >
            {theme === "dark" ? (
              <Sun className="h-5 w-5 shrink-0" />
            ) : (
              <Moon className="h-5 w-5 shrink-0" />
            )}
            {!isCollapsed && (
              <span>{theme === "dark" ? "Modo claro" : "Modo escuro"}</span>
            )}
          </button>

          <div
            className={cn(
              "flex items-center rounded-2xl border border-border-default bg-surface",
              isCollapsed
                ? "flex-col justify-center gap-2 p-2"
                : "justify-between gap-3 p-3"
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent-soft text-sm font-medium text-accent-soft-text">
                {userAvatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={userAvatarUrl}
                    alt={displayName}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  initials
                )}
              </div>

              {!isCollapsed && (
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-text-primary">
                    {displayName}
                  </p>
                  <p className="truncate text-sm text-text-secondary">
                    {displayEmail}
                  </p>
                </div>
              )}
            </div>

            <IconButton
              size="sm"
              variant="secondary"
              label="Sair da conta"
              disabled={signingOut}
              onClick={handleSignOut}
              className="hover:text-error"
            >
              <LogOut className="h-4 w-4" />
            </IconButton>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Drawer mobile */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-overlay"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-72 border-r border-border-default bg-primary">
            {renderNavContent(true)}
          </aside>
        </div>
      )}

      {/* Sidebar fixa desktop (288px expandida / 80px recolhida) */}
      <aside
        className={cn(
          "hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:flex-col lg:border-r lg:border-border-default lg:bg-primary lg:transition-[width] lg:duration-200",
          collapsed ? "lg:w-20" : "lg:w-72"
        )}
      >
        {renderNavContent(false)}
      </aside>

      {/* Modal simples para criar novo workspace (nunca redireciona pro onboarding) */}
      <Modal
        open={createWsOpen}
        onClose={() => setCreateWsOpen(false)}
        title="Criar novo workspace"
        description="Separe comunidades de projetos ou canais diferentes."
        size="sm"
      >
        <form onSubmit={handleCreateWorkspace} className="space-y-4">
          <Input
            label="Nome do workspace"
            placeholder="Ex.: Canal Secundário"
            value={newWsName}
            onChange={(e) => setNewWsName(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateWsOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" loading={creatingWs}>
              Criar workspace
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
