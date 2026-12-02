import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiKey } from "@/lib/api/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { validateFlowDefinition } from "@/lib/flows/schema";
import { ROUTES } from "@/lib/routes";

const proposeFlowBodySchema = z.object({
  nome: z.string().trim().min(2).max(120),
  descricao: z.string().trim().max(400).optional(),
  community_id: z.string().uuid().nullable().optional(),
  flow: z.record(z.unknown()),
});

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["messages:read"]);
  if (!auth.ok) return auth.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("flows")
    .select(
      "id, community_id, nome, descricao, status, gatilho, versao, created_at, updated_at"
    )
    .eq("workspace_id", auth.context.workspaceId)
    .order("updated_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json(
      { error: "Erro ao listar fluxos." },
      { status: 500 }
    );
  }

  return NextResponse.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await requireApiKey(request, ["flows:write"]);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const parsed = proposeFlowBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Payload inválido." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  if (parsed.data.community_id) {
    const { data: comm } = await admin
      .from("communities")
      .select("id")
      .eq("id", parsed.data.community_id)
      .eq("workspace_id", auth.context.workspaceId)
      .maybeSingle();
    if (!comm) {
      return NextResponse.json(
        { error: "Comunidade não encontrada neste workspace." },
        { status: 404 }
      );
    }
  }

  const { data: settings } = await admin
    .from("workspace_flow_settings")
    .select("dominios_permitidos, aviso_privacidade_padrao")
    .eq("workspace_id", auth.context.workspaceId)
    .maybeSingle();

  const validation = validateFlowDefinition(
    {
      ...parsed.data.flow,
      nome: parsed.data.nome,
      descricao:
        parsed.data.descricao ??
        (parsed.data.flow.descricao as string | undefined) ??
        "",
    },
    {
      allowedDomains:
        (settings?.dominios_permitidos as string[] | undefined) ?? [],
    }
  );

  if (!validation.valid || !validation.definition) {
    return NextResponse.json(
      {
        error: validation.errors[0] ?? "Definição de fluxo inválida.",
        validation,
      },
      { status: 422 }
    );
  }

  const { data: created, error } = await admin
    .from("flows")
    .insert({
      workspace_id: auth.context.workspaceId,
      community_id: parsed.data.community_id ?? null,
      nome: validation.definition.nome ?? parsed.data.nome,
      descricao: validation.definition.descricao,
      status: "rascunho",
      gatilho: validation.definition.gatilho,
      passos: validation.definition.passos,
      config: {
        ...validation.definition.config,
        aviso_privacidade:
          validation.definition.config.aviso_privacidade ||
          settings?.aviso_privacidade_padrao,
      },
      versao: 1,
    })
    .select("id, nome, status, versao")
    .single();

  if (error || !created) {
    return NextResponse.json(
      { error: "Não foi possível gravar o rascunho do fluxo." },
      { status: 500 }
    );
  }

  const summary = `Ativar fluxo proposto via API v1 "${created.nome}" (${validation.definition.passos.length} passos)`;
  const { data: pendingAction } = await admin
    .from("pending_actions")
    .insert({
      workspace_id: auth.context.workspaceId,
      api_key_id: auth.context.apiKeyId,
      tool_name: "activate_flow",
      params: { flow_id: created.id, versao: 1 },
      summary,
      status: "pending",
    })
    .select("id")
    .single();

  await recordAuditLog(admin, {
    workspaceId: auth.context.workspaceId,
    actorType: "system",
    action: "flow.proposed_api",
    targetType: "flow",
    targetId: created.id,
    metadata: {
      api_key_id: auth.context.apiKeyId,
      pending_action_id: pendingAction?.id ?? null,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json(
    {
      status: "pending_approval",
      flow_id: created.id,
      flow_status: created.status,
      pending_action_id: pendingAction?.id ?? null,
      editor_path: ROUTES.fluxos,
      approvals_queue_path: ROUTES.aprovacoes,
      warnings: validation.warnings,
    },
    { status: 202 }
  );
}
