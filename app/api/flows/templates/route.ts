import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { validateFlowDefinition } from "@/lib/flows/schema";
import {
  FLOW_TEMPLATES,
  getFlowTemplateById,
} from "@/lib/flows/templates";

const createFromTemplateSchema = z.object({
  templateId: z.string().trim().min(2).max(60),
  communityId: z.string().uuid().nullable().optional(),
  nome: z.string().trim().max(120).optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  return NextResponse.json({
    templates: FLOW_TEMPLATES.map((t) => ({
      id: t.id,
      nome: t.nome,
      categoria: t.categoria,
      descricao: t.descricao,
      stepsCount: t.definition.passos.length,
    })),
  });
}

export async function POST(request: Request) {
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
  const parsed = createFromTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const tpl = getFlowTemplateById(parsed.data.templateId);
  if (!tpl) {
    return NextResponse.json({ error: "Modelo não encontrado." }, { status: 404 });
  }

  const admin = createAdminClient();
  const { data: settings } = await admin
    .from("workspace_flow_settings")
    .select("dominios_permitidos, aviso_privacidade_padrao")
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  const cloned = JSON.parse(JSON.stringify(tpl.definition)) as typeof tpl.definition;
  if (settings?.aviso_privacidade_padrao) {
    cloned.config = {
      ...(cloned.config ?? {}),
      aviso_privacidade: settings.aviso_privacidade_padrao,
    };
  }

  const validation = validateFlowDefinition(cloned, {
    allowedDomains:
      (settings?.dominios_permitidos as string[] | undefined) ?? [],
  });

  const nome = parsed.data.nome?.trim() || tpl.nome;
  const { data: created, error } = await admin
    .from("flows")
    .insert({
      workspace_id: ctx.workspace.id,
      community_id: parsed.data.communityId ?? null,
      nome,
      descricao: tpl.descricao,
      status: "rascunho",
      gatilho: cloned.gatilho,
      passos: cloned.passos,
      config: cloned.config,
      versao: 1,
      criado_por: ctx.userId,
    })
    .select("*")
    .single();

  if (error || !created) {
    return NextResponse.json(
      { error: "Erro ao criar fluxo a partir do modelo." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "flow.created_from_template",
    targetType: "flow",
    targetId: created.id,
    metadata: { template_id: tpl.id },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ flow: created, validation }, { status: 201 });
}
