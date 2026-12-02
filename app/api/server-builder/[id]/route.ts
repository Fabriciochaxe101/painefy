import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { inspectAndSimulateForCommunity } from "@/lib/server-builder/runner";

const updateSchema = z.object({
  titulo: z.string().trim().min(1).max(140).optional(),
  rawJson: z.string().trim().min(2).max(150_000).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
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

  const body = await request.json().catch(() => null);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: bp } = await admin
    .from("server_blueprints")
    .select("*, communities!inner(id, external_id, platform, name)")
    .eq("id", id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!bp) {
    return NextResponse.json({ error: "Plano não encontrado." }, { status: 404 });
  }

  if (bp.status === "aplicando") {
    return NextResponse.json(
      { error: "Não é possível editar um plano em aplicação." },
      { status: 409 }
    );
  }

  const commRaw = bp.communities as
    | { id: string; external_id: string; platform: string; name: string }
    | Array<{ id: string; external_id: string; platform: string; name: string }>;
  const comm = Array.isArray(commRaw) ? commRaw[0] : commRaw;

  const rawSource = parsed.data.rawJson ?? bp.blueprint;
  const validation = await inspectAndSimulateForCommunity(admin, comm, rawSource);

  if (!validation.valid || !validation.blueprint || !validation.hash) {
    return NextResponse.json(
      {
        error: validation.errors[0] ?? "Plano contém erros de validação.",
        validation,
      },
      { status: 422 }
    );
  }

  const { data: updated, error } = await admin
    .from("server_blueprints")
    .update({
      titulo: parsed.data.titulo || validation.blueprint.titulo || bp.titulo,
      blueprint: validation.blueprint,
      hash: validation.hash,
      status: "validado",
      updated_at: new Date().toISOString(),
    })
    .eq("id", bp.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: "Falha ao atualizar plano." },
      { status: 500 }
    );
  }

  return NextResponse.json({ blueprintRow: updated, validation });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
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
  const { data: bp } = await admin
    .from("server_blueprints")
    .select("id, status")
    .eq("id", id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!bp) {
    return NextResponse.json({ error: "Plano não encontrado." }, { status: 404 });
  }
  if (bp.status === "aplicando") {
    return NextResponse.json(
      { error: "Não é possível descartar um plano enquanto ele está sendo aplicado." },
      { status: 409 }
    );
  }

  await admin.from("server_blueprints").delete().eq("id", bp.id);

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "server_builder.discarded",
    targetType: "server_blueprint",
    targetId: bp.id,
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}
