import { redirect } from "next/navigation";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { getOnboardingState } from "@/lib/workspaces/server";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import { ROUTES } from "@/lib/routes";
import { DashboardShell } from "@/components/ui/DashboardShell";

export const dynamic = "force-dynamic";

export default async function PainelLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const state = await getOnboardingState();

  if (!state.authenticated) {
    redirect(ROUTES.login);
  }

  if (state.needsOnboarding || !state.workspace) {
    redirect(ROUTES.onboarding);
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let unreadCount = 0;
  let criticalAlerts: string[] = [];
  const communityIds = state.communities.map((c) => c.id);
  const admin = createAdminClient();

  if (communityIds.length > 0) {
    const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count } = await admin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .in("community_id", communityIds)
      .eq("direction", "in")
      .gte("created_at", sinceIso);
    unreadCount = count ?? 0;

    criticalAlerts = state.communities
      .filter((c) => {
        const hasCritical = (c.health_issues ?? []).some(
          (i) => i.severity === "critical"
        );
        return (
          c.bot_status === "error" || c.bot_status === "offline" || hasCritical
        );
      })
      .map((c) => c.name);
  }

  const [{ count: notifUnreadCount }, { data: acceptanceRow }, { data: appAdminRow }] =
    await Promise.all([
      admin
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", state.workspace.id)
        .is("read_at", null),
      user
        ? admin
            .from("terms_acceptances")
            .select("id")
            .eq("user_id", user.id)
            .eq("version", LEGAL_CONFIG.termsVersion)
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      user
        ? admin
            .from("app_admins")
            .select("role")
            .eq("user_id", user.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

  const meta = user?.user_metadata as
    | { full_name?: string; name?: string; avatar_url?: string }
    | undefined;
  const userName = meta?.full_name || meta?.name || null;
  const userAvatarUrl = meta?.avatar_url || null;

  return (
    <DashboardShell
      userName={userName}
      userEmail={state.userEmail}
      userAvatarUrl={userAvatarUrl}
      workspaceId={state.workspace.id}
      workspaceName={state.workspace.name}
      workspaces={state.workspaces}
      unreadCount={unreadCount}
      notificationUnreadCount={notifUnreadCount ?? 0}
      criticalAlerts={criticalAlerts}
      requiresTermsAcceptance={Boolean(user && !acceptanceRow)}
      isSuperAdmin={Boolean(appAdminRow)}
    >
      {children}
    </DashboardShell>
  );
}
