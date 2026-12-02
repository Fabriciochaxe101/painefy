import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { hasPermission, normalizeRole, type Permission } from "@/lib/permissions";
import type { Community, Workspace, WorkspaceRole } from "@/lib/types/database";

export const ACTIVE_WORKSPACE_COOKIE = "painefy_workspace_id";

const ROLE_WEIGHT: Record<WorkspaceRole, number> = {
  member: 1,
  viewer: 1,
  attendant: 2,
  moderator: 3,
  admin: 4,
  owner: 5,
};

export interface WorkspaceSummary {
  id: string;
  name: string;
  role: WorkspaceRole;
}

export interface ActiveWorkspaceContext {
  userId: string;
  userEmail: string | null;
  workspace: Workspace;
  role: WorkspaceRole;
  workspaces: WorkspaceSummary[];
}

export interface OnboardingState {
  authenticated: boolean;
  userId: string | null;
  userEmail: string | null;
  workspace: Workspace | null;
  role: WorkspaceRole | null;
  workspaces: WorkspaceSummary[];
  communities: Community[];
  hasWorkspace: boolean;
  hasCommunities: boolean;
  onboardingCompleted: boolean;
  needsOnboarding: boolean;
}

async function acceptPendingInvites(
  userId: string,
  userEmail?: string | null,
  emailVerified = false
) {
  if (!userEmail || !emailVerified) return;
  const admin = createAdminClient();
  const nowMs = Date.now();
  const { data: pendingInvites } = await admin
    .from("workspace_invites")
    .select("id, workspace_id, role, expires_at")
    .ilike("email", userEmail)
    .eq("status", "pending");

  if (!pendingInvites || pendingInvites.length === 0) return;

  for (const inv of pendingInvites) {
    if (inv.expires_at && new Date(inv.expires_at).getTime() < nowMs) {
      await admin
        .from("workspace_invites")
        .update({ status: "expired" })
        .eq("id", inv.id);
      continue;
    }

    await admin.from("workspace_members").upsert(
      {
        workspace_id: inv.workspace_id,
        user_id: userId,
        role: inv.role,
      },
      { onConflict: "workspace_id,user_id" }
    );
    await admin
      .from("workspace_invites")
      .update({ status: "accepted", accepted_at: new Date().toISOString() })
      .eq("id", inv.id);
  }
}

export async function getActiveWorkspaceContext(): Promise<ActiveWorkspaceContext | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const emailVerified = Boolean(
    user.email_confirmed_at ||
      (user as { confirmed_at?: string | null }).confirmed_at
  );
  await acceptPendingInvites(user.id, user.email, emailVerified);

  const { data: memberships } = await supabase
    .from("workspace_members")
    .select("role, workspaces(*)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true });

  if (!memberships || memberships.length === 0) return null;

  const list: Array<{ workspace: Workspace; role: WorkspaceRole }> = [];
  for (const m of memberships) {
    const wsRaw = m.workspaces as Workspace | Workspace[] | null;
    const ws = Array.isArray(wsRaw) ? wsRaw[0] : wsRaw;
    if (ws) {
      list.push({ workspace: ws, role: m.role as WorkspaceRole });
    }
  }

  if (list.length === 0) return null;

  let preferredId: string | undefined;
  try {
    const cookieStore = await cookies();
    preferredId = cookieStore.get(ACTIVE_WORKSPACE_COOKIE)?.value;
  } catch {
    preferredId = undefined;
  }

  const chosen =
    (preferredId && list.find((item) => item.workspace.id === preferredId)) ||
    list[0];

  return {
    userId: user.id,
    userEmail: user.email ?? null,
    workspace: chosen.workspace,
    role: chosen.role,
    workspaces: list.map((item) => ({
      id: item.workspace.id,
      name: item.workspace.name,
      role: item.role,
    })),
  };
}

/**
 * Única fonte de verdade para decidir se o usuário deve passar pelo onboarding inicial.
 * Regra: precisa de onboarding SOMENTE se não tem workspace,
 * OU tem workspace com onboarding_completed_at nulo E zero comunidades.
 */
export async function getOnboardingState(): Promise<OnboardingState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      authenticated: false,
      userId: null,
      userEmail: null,
      workspace: null,
      role: null,
      workspaces: [],
      communities: [],
      hasWorkspace: false,
      hasCommunities: false,
      onboardingCompleted: false,
      needsOnboarding: false,
    };
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return {
      authenticated: true,
      userId: user.id,
      userEmail: user.email ?? null,
      workspace: null,
      role: null,
      workspaces: [],
      communities: [],
      hasWorkspace: false,
      hasCommunities: false,
      onboardingCompleted: false,
      needsOnboarding: true,
    };
  }

  const admin = createAdminClient();
  const { data: commRows } = await admin
    .from("communities")
    .select("*")
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: true });

  const communities = (commRows ?? []) as Community[];
  const hasCommunities = communities.length > 0;
  const onboardingCompleted =
    Boolean(ctx.workspace.onboarding_completed_at) || hasCommunities;

  // Backfill silencioso caso já possua comunidade sem timestamp gravado
  if (hasCommunities && !ctx.workspace.onboarding_completed_at) {
    void markWorkspaceOnboardingCompleted(admin, ctx.workspace.id);
  }

  return {
    authenticated: true,
    userId: ctx.userId,
    userEmail: ctx.userEmail,
    workspace: ctx.workspace,
    role: ctx.role,
    workspaces: ctx.workspaces,
    communities,
    hasWorkspace: true,
    hasCommunities,
    onboardingCompleted,
    needsOnboarding: !onboardingCompleted,
  };
}

export async function markWorkspaceOnboardingCompleted(
  admin: SupabaseClient,
  workspaceId: string
): Promise<void> {
  await admin
    .from("workspaces")
    .update({ onboarding_completed_at: new Date().toISOString() })
    .eq("id", workspaceId)
    .is("onboarding_completed_at", null);
}

export async function verifyWorkspaceRole(
  workspaceId: string,
  userId: string,
  minRole: WorkspaceRole
): Promise<WorkspaceRole | null> {
  const admin = createAdminClient();
  const { data: member } = await admin
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!member) return null;

  const role = normalizeRole(member.role as WorkspaceRole);
  if (ROLE_WEIGHT[role] < ROLE_WEIGHT[normalizeRole(minRole)]) {
    return null;
  }

  return role;
}

export async function verifyWorkspacePermission(
  workspaceId: string,
  userId: string,
  permission: Permission
): Promise<WorkspaceRole | null> {
  const admin = createAdminClient();
  const { data: member } = await admin
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!member) return null;
  const role = normalizeRole(member.role as WorkspaceRole);
  if (!hasPermission(role, permission)) return null;
  return role;
}
