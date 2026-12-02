import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(
    ctx.workspace.id,
    ctx.userId,
    "moderator"
  );
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const [{ data: actions }, { data: auditLogs }] = await Promise.all([
    admin
      .from("pending_actions")
      .select("*, api_keys(name, prefix)")
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: false })
      .limit(100),
    admin
      .from("mcp_audit_logs")
      .select("*, api_keys(name, prefix)")
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  return NextResponse.json({
    actions: actions ?? [],
    auditLogs: auditLogs ?? [],
  });
}
