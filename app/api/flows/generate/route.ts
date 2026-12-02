import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { generateFlowDraftWithAi } from "@/lib/flows/ai-generator";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const generateSchema = z.object({
  prompt: z.string().trim().min(10, "Descreva o fluxo com pelo menos 10 caracteres.").max(2000),
  communityId: z.string().uuid().nullable().optional(),
});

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
    return NextResponse.json(
      { error: "Sem permissão para criar fluxos." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = generateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  let communityName: string | null = null;
  if (parsed.data.communityId) {
    const { data: comm } = await admin
      .from("communities")
      .select("id, name")
      .eq("id", parsed.data.communityId)
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle();
    if (!comm) {
      return NextResponse.json(
        { error: "Comunidade não encontrada." },
        { status: 404 }
      );
    }
    communityName = comm.name;
  }

  const { data: settings } = await admin
    .from("workspace_flow_settings")
    .select("dominios_permitidos, aviso_privacidade_padrao")
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  const generated = await generateFlowDraftWithAi(admin, {
    workspaceId: ctx.workspace.id,
    prompt: parsed.data.prompt,
    communityName,
    allowedDomains:
      (settings?.dominios_permitidos as string[] | undefined) ?? [],
  });

  if (!generated.ok) {
    return NextResponse.json(
      { error: generated.error },
      { status: generated.statusCode ?? 422 }
    );
  }

  const { data: created, error } = await admin
    .from("flows")
    .insert({
      workspace_id: ctx.workspace.id,
      community_id: parsed.data.communityId ?? null,
      nome: generated.flow.nome ?? "Fluxo gerado por IA",
      descricao: generated.flow.descricao || parsed.data.prompt.slice(0, 140),
      status: "rascunho",
      gatilho: generated.flow.gatilho,
      passos: generated.flow.passos,
      config: {
        ...generated.flow.config,
        aviso_privacidade:
          generated.flow.config.aviso_privacidade ||
          settings?.aviso_privacidade_padrao,
      },
      versao: 1,
      criado_por: ctx.userId,
    })
    .select("*")
    .single();

  if (error || !created) {
    return NextResponse.json(
      { error: "Erro ao salvar rascunho gerado." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "flow.ai_draft_created",
    targetType: "flow",
    targetId: created.id,
    metadata: {
      provider: generated.provider,
      model: generated.model,
      steps: generated.flow.passos.length,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json(
    {
      flow: created,
      warnings: generated.warnings,
      provider: generated.provider,
      model: generated.model,
    },
    { status: 201 }
  );
}
