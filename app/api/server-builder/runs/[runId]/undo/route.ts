import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { undoTelegramRun } from "@/lib/server-builder/telegram-executor";

const undoSchema = z.object({
  confirmUndo: z.literal(true),
});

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
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem desfazer execuções." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = undoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Confirmação explícita obrigatória para desfazer." },
      { status: 400 }
    );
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

  if (run.status !== "aplicado" && run.status !== "falhou") {
    return NextResponse.json(
      { error: "Esta execução não pode ser desfeita no status atual." },
      { status: 409 }
    );
  }

  await admin
    .from("blueprint_runs")
    .update({
      status: "desfazendo",
      desfeito_por: ctx.userId,
      erro: null,
    })
    .eq("id", run.id);

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "server_builder.undo_requested",
    targetType: "blueprint_run",
    targetId: run.id,
    metadata: { blueprint_id: run.blueprint_id },
    ip: extractRequestIp(request),
  });

  if ((run as { platform?: string }).platform === "telegram") {
    void undoTelegramRun(admin, run.id);
  }

  return NextResponse.json({ ok: true });
}
