import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";

export async function GET(
  _request: Request,
  context: { params: Promise<{ runId: string }> }
) {
  const { runId } = await context.params;
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "serverbuilder:plan"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const [{ data: run }, { data: items }] = await Promise.all([
    admin
      .from("blueprint_runs")
      .select("*")
      .eq("id", runId)
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle(),
    admin
      .from("blueprint_run_items")
      .select("*")
      .eq("run_id", runId)
      .order("seq", { ascending: true }),
  ]);

  if (!run) {
    return NextResponse.json(
      { error: "Execução não encontrada." },
      { status: 404 }
    );
  }

  return NextResponse.json({ run, items: items ?? [] });
}
