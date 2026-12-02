import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { validateFlowDefinition } from "@/lib/flows/schema";

const paramsSchema = z.object({ id: z.string().uuid() });

const updateFlowSchema = z.object({
  communityId: z.string().uuid().nullable().optional(),
  nome: z.string().trim().min(2).max(120).optional(),
  descricao: z.string().trim().max(400).optional(),
  gatilho: z.record(z.unknown()).optional(),
  passos: z.array(z.record(z.unknown())).min(1).max(35).optional(),
  config: z.record(z.unknown()).optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:read"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const [{ data: flow }, { data: versions }, { data: logs }] =
    await Promise.all([
      admin
        .from("flows")
        .select("*")
        .eq("id", parsedParams.data.id)
        .eq("workspace_id", ctx.workspace.id)
        .maybeSingle(),
      admin
        .from("flow_versions")
        .select("id, versao, created_at")
        .eq("flow_id", parsedParams.data.id)
        .eq("workspace_id", ctx.workspace.id)
        .order("versao", { ascending: false })
        .limit(10),
      admin
        .from("flow_session_log")
        .select("passo, status, criado_em")
        .eq("workspace_id", ctx.workspace.id)
        .order("criado_em", { ascending: false })
        .limit(200),
    ]);

  if (!flow) {
    return NextResponse.json({ error: "Fluxo não encontrado." }, { status: 404 });
  }

  return NextResponse.json({
    flow,
    versions: versions ?? [],
    recentStepsCount: (logs ?? []).length,
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:manage"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = updateFlowSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const [{ data: existing }, { data: settings }] = await Promise.all([
    admin
      .from("flows")
      .select("*")
      .eq("id", parsedParams.data.id)
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle(),
    admin
      .from("workspace_flow_settings")
      .select("dominios_permitidos")
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle(),
  ]);

  if (!existing) {
    return NextResponse.json({ error: "Fluxo não encontrado." }, { status: 404 });
  }

  const candidateDef = {
    nome: parsed.data.nome ?? existing.nome,
    descricao: parsed.data.descricao ?? existing.descricao,
    gatilho: parsed.data.gatilho ?? existing.gatilho,
    passos: parsed.data.passos ?? existing.passos,
    config: parsed.data.config ?? existing.config,
  };

  const validation = validateFlowDefinition(candidateDef, {
    allowedDomains:
      (settings?.dominios_permitidos as string[] | undefined) ?? [],
  });

  if (!validation.valid || !validation.definition) {
    return NextResponse.json(
      {
        error: validation.errors[0] ?? "Fluxo contém erros de validação.",
        validation,
      },
      { status: 422 }
    );
  }

  const { data: updated, error } = await admin
    .from("flows")
    .update({
      community_id:
        parsed.data.communityId !== undefined
          ? parsed.data.communityId
          : existing.community_id,
      nome: candidateDef.nome,
      descricao: candidateDef.descricao,
      gatilho: validation.definition.gatilho,
      passos: validation.definition.passos,
      config: validation.definition.config,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existing.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: "Falha ao atualizar fluxo." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "flow.updated",
    targetType: "flow",
    targetId: updated.id,
    metadata: { nome: updated.nome },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ flow: updated, validation });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:manage"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("flows")
    .select("id, nome")
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Fluxo não encontrado." }, { status: 404 });
  }

  await admin.from("flows").delete().eq("id", existing.id);

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "flow.deleted",
    targetType: "flow",
    targetId: existing.id,
    metadata: { nome: existing.nome },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}
