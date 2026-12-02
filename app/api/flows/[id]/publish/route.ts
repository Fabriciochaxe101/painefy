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

export async function POST(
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
  const [{ data: flow }, { data: settings }] = await Promise.all([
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

  if (!flow) {
    return NextResponse.json({ error: "Fluxo não encontrado." }, { status: 404 });
  }

  const validation = validateFlowDefinition(
    {
      nome: flow.nome,
      descricao: flow.descricao,
      gatilho: flow.gatilho,
      passos: flow.passos,
      config: flow.config,
    },
    {
      allowedDomains:
        (settings?.dominios_permitidos as string[] | undefined) ?? [],
    }
  );

  if (!validation.valid || !validation.definition) {
    return NextResponse.json(
      {
        error: validation.errors[0] ?? "Corrija os erros do fluxo antes de publicar.",
        validation,
      },
      { status: 422 }
    );
  }

  const { data: latestVersion } = await admin
    .from("flow_versions")
    .select("versao")
    .eq("flow_id", flow.id)
    .order("versao", { ascending: false })
    .limit(1)
    .maybeSingle();

  const nextVersion = latestVersion ? Number(latestVersion.versao) + 1 : 1;

  const { error: verErr } = await admin.from("flow_versions").insert({
    workspace_id: ctx.workspace.id,
    flow_id: flow.id,
    versao: nextVersion,
    definicao: validation.definition,
    criado_por: ctx.userId,
  });

  if (verErr) {
    return NextResponse.json(
      { error: "Erro ao criar versão imutável publicada." },
      { status: 500 }
    );
  }

  const { data: updated } = await admin
    .from("flows")
    .update({
      versao: nextVersion,
      updated_at: new Date().toISOString(),
    })
    .eq("id", flow.id)
    .select("*")
    .single();

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "flow.published",
    targetType: "flow",
    targetId: flow.id,
    metadata: { versao: nextVersion },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({
    ok: true,
    flow: updated,
    versao: nextVersion,
    validation,
  });
}
