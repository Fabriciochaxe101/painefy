import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { enforcePlanQuota } from "@/lib/billing/saas";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { validateFlowDefinition } from "@/lib/flows/schema";

const paramsSchema = z.object({ id: z.string().uuid() });
const statusBodySchema = z.object({
  status: z.enum(["ativo", "pausado"]),
});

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

  const body = await request.json().catch(() => null);
  const parsed = statusBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Status inválido." }, { status: 400 });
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

  if (parsed.data.status === "ativo" && flow.status !== "ativo") {
    const quota = await enforcePlanQuota(admin, ctx.workspace.id, "flow_active");
    if (!quota.allowed) {
      return NextResponse.json({ error: quota.error }, { status: 402 });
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
          error:
            validation.errors[0] ?? "Fluxo inválido não pode ser ativado.",
          validation,
        },
        { status: 422 }
      );
    }

    // Garante existência da versão publicada para flow.versao
    const { data: hasVersion } = await admin
      .from("flow_versions")
      .select("id")
      .eq("flow_id", flow.id)
      .eq("versao", flow.versao)
      .maybeSingle();

    if (!hasVersion) {
      await admin.from("flow_versions").insert({
        workspace_id: ctx.workspace.id,
        flow_id: flow.id,
        versao: flow.versao,
        definicao: validation.definition,
        criado_por: ctx.userId,
      });
    }
  }

  const { data: updated, error } = await admin
    .from("flows")
    .update({
      status: parsed.data.status,
      updated_at: new Date().toISOString(),
    })
    .eq("id", flow.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: "Erro ao alterar status do fluxo." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: parsed.data.status === "ativo" ? "flow.activated" : "flow.paused",
    targetType: "flow",
    targetId: flow.id,
    metadata: { versao: updated.versao },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true, flow: updated });
}
