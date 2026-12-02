"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  Info,
  Menu,
  Search,
  Settings,
} from "lucide-react";
import { APP_CONFIG } from "@/lib/config";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/Button";
import { PainefyLogo } from "@/components/ui/Logo";

interface TopbarNotificationItem {
  id: string;
  type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string;
  link_href: string | null;
  read_at: string | null;
  created_at: string;
}

export interface TopbarProps {
  notificationUnreadCount?: number;
  onOpenMobileMenu: () => void;
  onOpenCommandPalette?: () => void;
}

export function Topbar({
  notificationUnreadCount = 0,
  onOpenMobileMenu,
  onOpenCommandPalette,
}: TopbarProps) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [notifOpen, setNotifOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(notificationUnreadCount);
  const [notifications, setNotifications] = useState<TopbarNotificationItem[]>([]);
  const [loadingNotifs, setLoadingNotifs] = useState(false);

  useEffect(() => {
    setUnreadCount(notificationUnreadCount);
  }, [notificationUnreadCount]);

  async function loadNotifications() {
    try {
      setLoadingNotifs(true);
      const res = await fetch("/api/notifications");
      if (!res.ok) return;
      const data = (await res.json()) as {
        notifications?: TopbarNotificationItem[];
        unreadCount?: number;
      };
      setNotifications(data.notifications ?? []);
      if (typeof data.unreadCount === "number") {
        setUnreadCount(data.unreadCount);
      }
    } finally {
      setLoadingNotifs(false);
    }
  }

  function handleToggleNotif() {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next) {
      void loadNotifications();
    }
  }

  async function handleMarkAllRead() {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    });
    const nowIso = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? nowIso })));
    setUnreadCount(0);
  }

  async function handleClickNotification(item: TopbarNotificationItem) {
    if (!item.read_at) {
      void fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      });
      setNotifications((prev) =>
        prev.map((n) =>
          n.id === item.id ? { ...n, read_at: new Date().toISOString() } : n
        )
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    }
    setNotifOpen(false);
    if (item.link_href) {
      router.push(item.link_href);
    }
  }

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (onOpenCommandPalette) {
      onOpenCommandPalette();
      return;
    }
    const q = search.trim();
    if (!q) return;
    router.push(`${ROUTES.membros}?q=${encodeURIComponent(q)}`);
  }

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-border-default bg-primary px-4 sm:px-6 lg:px-8">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <IconButton
          size="sm"
          variant="secondary"
          label="Abrir menu"
          onClick={onOpenMobileMenu}
          className="lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </IconButton>

        <Link href={ROUTES.painel} className="flex items-center gap-2 lg:hidden">
          <PainefyLogo size="sm" />
          <span className="text-base font-semibold text-text-primary">
            {APP_CONFIG.name}
          </span>
        </Link>

        {/* Busca global em pílula cinza */}
        <form
          onSubmit={handleSearch}
          className="hidden max-w-md flex-1 sm:flex"
        >
          <div className="relative flex w-full items-center">
            <Search className="pointer-events-none absolute left-4 h-4 w-4 text-text-secondary" />
            <input
              type="search"
              value={search}
              onFocus={() => {
                if (onOpenCommandPalette) onOpenCommandPalette();
              }}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar membros, mensagens ou comandos (Ctrl+K)..."
              className="h-10 w-full rounded-full border border-transparent bg-secondary pl-10 pr-4 text-sm text-text-primary placeholder:text-text-secondary transition-colors focus:border-accent focus:bg-primary focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
          </div>
        </form>
      </div>

      {/* Apenas notificações à direita */}
      <div className="relative flex items-center">
        <IconButton
          size="sm"
          variant="secondary"
          label="Notificações"
          onClick={handleToggleNotif}
        >
          <Bell className="h-4 w-4" />
        </IconButton>
        {unreadCount > 0 && (
          <span className="pointer-events-none absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-text-on-dark ring-2 ring-primary">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}

        {notifOpen && (
          <div className="absolute right-0 top-12 w-80 sm:w-96 rounded-3xl border border-border-default bg-primary p-4 shadow-[var(--shadow-modal)]">
            <div className="flex items-center justify-between gap-2 border-b border-border-default pb-3">
              <p className="text-sm font-semibold text-text-primary">
                Notificações
              </p>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline cursor-pointer"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    Ler todas
                  </button>
                )}
                <Link
                  href={ROUTES.configuracoesNotificacoes}
                  onClick={() => setNotifOpen(false)}
                  className="text-text-secondary hover:text-text-primary"
                  aria-label="Preferências de notificações"
                >
                  <Settings className="h-4 w-4" />
                </Link>
              </div>
            </div>

            <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
              {loadingNotifs ? (
                <p className="py-6 text-center text-xs text-text-secondary">
                  Carregando alertas...
                </p>
              ) : notifications.length === 0 ? (
                <p className="py-6 text-center text-xs text-text-secondary">
                  Tudo em dia por aqui. Nenhum alerta recente.
                </p>
              ) : (
                notifications.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => handleClickNotification(n)}
                    className={cn(
                      "w-full rounded-2xl border p-3 text-left transition-colors cursor-pointer",
                      n.read_at
                        ? "border-border-default bg-surface/60 opacity-80 hover:opacity-100"
                        : "border-accent/30 bg-accent-soft/30 hover:bg-accent-soft/50"
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      {n.severity === "critical" || n.severity === "warning" ? (
                        <AlertTriangle
                          className={cn(
                            "mt-0.5 h-4 w-4 shrink-0",
                            n.severity === "critical"
                              ? "text-error"
                              : "text-warning"
                          )}
                        />
                      ) : (
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-text-primary">
                          {n.title}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-xs text-text-secondary">
                          {n.body}
                        </p>
                        <span className="mt-1 block text-[10px] text-text-secondary">
                          {new Date(n.created_at).toLocaleString("pt-BR")}
                        </span>
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className="mt-3 border-t border-border-default pt-2.5 text-center">
              <Link
                href={ROUTES.configuracoesNotificacoes}
                onClick={() => setNotifOpen(false)}
                className="text-xs font-medium text-accent hover:underline"
              >
                Configurar preferências de alerta →
              </Link>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
