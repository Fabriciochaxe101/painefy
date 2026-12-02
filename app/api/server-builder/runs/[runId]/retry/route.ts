import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { applyTelegramRun } from "@/lib/server-builder/telegram-executor";

export async function POST(
  request: Request,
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
    "serverbuilder:apply"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: run } = await admin
    .from("blueprint_runs")
    .select("*")
    .eq("id", runId)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!run) {
    return NextResponse.json(
      { error: "Execução não encontrada." },
      { status: 404 }
    );
  }

  if (run.status !== "falhou") {
    return NextResponse.json(
      { error: "Somente execuções que falharam podem ser retomadas." },
      { status: 400 }
    );
  }

  await Promise.all([
    admin
      .from("blueprint_run_items")
      .update({ status: "pendente", erro: null, updated_at: new Date().toISOString() })
      .eq("run_id", run.id)
      .eq("status", "falhou"),
    admin
      .from("blueprint_runs")
      .update({ status: "pendente", erro: null })
      .eq("id", run.id),
    admin
      .from("server_blueprints")
      .update({ status: "aguardando_aprovacao", updated_at: new Date().toISOString() })
      .eq("id", run.blueprint_id),
  ]);

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "server_builder.retried",
    targetType: "blueprint_run",
    targetId: run.id,
    ip: extractRequestIp(request),
  });

  if ((run as { platform?: string }).platform === "telegram") {
    void applyTelegramRun(admin, run.id);
  }

  return NextResponse.json({ ok: true });
}
