import { NextResponse } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

async function requireSuperAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const admin = createAdminClient();
  const { data: adminRow } = await admin
    .from("app_admins")
    .select("user_id, role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!adminRow) return null;
  return { user, admin, adminRole: adminRow.role as string };
}

export async function GET(request: Request) {
  const ctx = await requireSuperAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "Acesso restrito." }, { status: 403 });
  }

  const { admin, user } = ctx;
  const url = new URL(request.url);
  const inspectWorkspaceId = url.searchParams.get("inspectWorkspaceId")?.trim();

  // Modo "ver como cliente" somente leitura com trilha obrigatória em audit_logs
  if (inspectWorkspaceId) {
    const [{ data: workspace }, { data: communities }, { count: peopleCount }, { count: messagesCount }, { data: sub }] =
      await Promise.all([
        admin
          .from("workspaces")
          .select("*")
          .eq("id", inspectWorkspaceId)
          .maybeSingle(),
        admin
          .from("communities")
          .select("id, name, platform, bot_status, health_issues, last_event_at")
          .eq("workspace_id", inspectWorkspaceId),
        admin
          .from("people")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", inspectWorkspaceId),
        admin
          .from("audit_logs")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", inspectWorkspaceId),
        admin
          .from("workspace_subscriptions")
          .select("*")
          .eq("workspace_id", inspectWorkspaceId)
          .maybeSingle(),
      ]);

    if (!workspace) {
      return NextResponse.json(
        { error: "Workspace não encontrado." },
        { status: 404 }
      );
    }

    await recordAuditLog(admin, {
      workspaceId: inspectWorkspaceId,
      actorId: user.id,
      actorType: "user",
      action: "admin.impersonate_view",
      targetType: "workspace",
      targetId: inspectWorkspaceId,
      metadata: { readonly: true, super_admin_role: ctx.adminRole },
      ip: extractRequestIp(request),
    });

    return NextResponse.json({
      inspection: {
        workspace,
        subscription: sub ?? { plan: "free", status: "active" },
        communities: communities ?? [],
        peopleCount: peopleCount ?? 0,
        auditEventsCount: messagesCount ?? 0,
      },
    });
  }

  const [{ data: workspaces }, { data: subs }, { data: communities }, { data: errors }, { data: heartbeat }] =
    await Promise.all([
      admin
        .from("workspaces")
        .select("id, name, owner_id, created_at")
        .order("created_at", { ascending: false })
        .limit(100),
      admin
        .from("workspace_subscriptions")
        .select("workspace_id, plan, status"),
      admin
        .from("communities")
        .select("id, workspace_id, name, platform, bot_status, health_issues"),
      admin
        .from("system_error_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(30),
      admin
        .from("worker_heartbeats")
        .select("*")
        .eq("id", "discord-main")
        .maybeSingle(),
    ]);

  const subByWs = new Map(
    (subs ?? []).map((s) => [s.workspace_id as string, s])
  );
  const commByWs = new Map<string, Array<Record<string, unknown>>>();
  for (const c of communities ?? []) {
    const arr = commByWs.get(c.workspace_id as string) ?? [];
    arr.push(c);
    commByWs.set(c.workspace_id as string, arr);
  }

  const enriched = (workspaces ?? []).map((ws) => ({
    ...ws,
    subscription: subByWs.get(ws.id) ?? { plan: "free", status: "active" },
    communities: commByWs.get(ws.id) ?? [],
  }));

  return NextResponse.json({
    workspaces: enriched,
    errors: errors ?? [],
    workerHeartbeat: heartbeat ?? null,
  });
}
