"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { HelpProvider } from "@/components/help/HelpContext";
import { TermsAcceptanceGate } from "@/components/legal/TermsAcceptanceGate";
import { Sidebar, type SidebarWorkspaceItem } from "@/components/ui/Sidebar";
import { Topbar } from "@/components/ui/Topbar";
import { setPanelCacheWorkspace } from "@/lib/client/panel-cache";

export interface DashboardShellProps {
  userName?: string | null;
  userEmail?: string | null;
  userAvatarUrl?: string | null;
  workspaceId?: string | null;
  workspaceName?: string | null;
  workspaces?: SidebarWorkspaceItem[];
  unreadCount?: number;
  notificationUnreadCount?: number;
  criticalAlerts?: string[];
  requiresTermsAcceptance?: boolean;
  isSuperAdmin?: boolean;
  children: ReactNode;
}

export function DashboardShell({
  userName,
  userEmail,
  userAvatarUrl,
  workspaceId,
  workspaceName,
  workspaces = [],
  unreadCount = 0,
  notificationUnreadCount = 0,
  criticalAlerts = [],
  requiresTermsAcceptance = false,
  isSuperAdmin = false,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const isInbox =
    pathname === ROUTES.inbox || pathname.startsWith(`${ROUTES.inbox}/`);

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  setPanelCacheWorkspace(workspaceId);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <HelpProvider>
    <div className="min-h-dvh bg-surface">
      <Sidebar
        userName={userName}
        userEmail={userEmail}
        userAvatarUrl={userAvatarUrl}
        workspaceId={workspaceId}
        workspaceName={workspaceName}
        workspaces={workspaces}
        unreadCount={unreadCount}
        isSuperAdmin={isSuperAdmin}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((prev) => !prev)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div
        className={cn(
          "flex min-h-dvh flex-col transition-[padding] duration-200",
          collapsed ? "lg:pl-20" : "lg:pl-72"
        )}
      >
        <Topbar
          notificationUnreadCount={notificationUnreadCount}
          onOpenMobileMenu={() => setMobileOpen(true)}
          onOpenCommandPalette={() => setPaletteOpen(true)}
        />

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
        />

        <TermsAcceptanceGate requiresAcceptance={requiresTermsAcceptance} />

        {criticalAlerts.length > 0 && !isInbox && (
          <div className="border-b border-error/25 bg-error-soft px-4 py-2.5 sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-text-primary">
                <AlertTriangle className="h-4 w-4 shrink-0 text-error" />
                <span>
                  <strong>Atenção nas integrações:</strong>{" "}
                  {criticalAlerts.join(", ")} apresentando problema crítico ou offline.
                </span>
              </div>
              <Link
                href={ROUTES.comunidades}
                className="font-semibold text-error hover:underline"
              >
                Verificar agora →
              </Link>
            </div>
          </div>
        )}

        <main className="flex-1 min-h-0">
          {isInbox ? (
            <div className="h-[calc(100dvh-4rem)] w-full overflow-hidden p-4 sm:p-5 lg:p-6">
              {children}
            </div>
          ) : (
            <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-10">
              {children}
            </div>
          )}
        </main>
      </div>
    </div>
    </HelpProvider>
  );
}
