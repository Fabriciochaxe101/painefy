import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { inspectAndSimulateForCommunity } from "@/lib/server-builder/runner";
import {
  getServerBuilderTemplateById,
  SERVER_BUILDER_TEMPLATES,
} from "@/lib/server-builder/templates";

const instantiateSchema = z.object({
  templateId: z.string().trim().min(2).max(60),
  communityId: z.string().uuid(),
  titulo: z.string().trim().max(140).optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  return NextResponse.json({
    templates: SERVER_BUILDER_TEMPLATES.map((t) => ({
      id: t.id,
      nome: t.nome,
      categoria: t.categoria,
      descricao: t.descricao,
      platforms: t.platforms,
      highlights: t.highlights,
      stats: {
        roles: t.blueprint.discord?.roles.length ?? 0,
        categories: t.blueprint.discord?.categorias.length ?? 0,
        channels:
          t.blueprint.discord?.categorias.reduce(
            (sum, c) => sum + c.canais.length,
            0
          ) ?? 0,
        telegramTopics: t.blueprint.telegram?.chat.topicos.length ?? 0,
      },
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
    "serverbuilder:plan"
  );
  if (!allowed) {
    return NextResponse.json(
      { error: "Sem permissão para usar modelos de servidor." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = instantiateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const template = getServerBuilderTemplateById(parsed.data.templateId);
  if (!template) {
    return NextResponse.json(
      { error: "Modelo por nicho não encontrado." },
      { status: 404 }
    );
  }

  const admin = createAdminClient();
  const { data: community } = await admin
    .from("communities")
    .select("id, name, platform, external_id")
    .eq("id", parsed.data.communityId)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (
    !community ||
    (community.platform !== "discord" && community.platform !== "telegram")
  ) {
    return NextResponse.json(
      { error: "Comunidade não encontrada." },
      { status: 404 }
    );
  }

  // Para Telegram, ajusta título sugerido caso deseje
  const clonedBlueprint = JSON.parse(
    JSON.stringify(template.blueprint)
  ) as typeof template.blueprint;

  let validation;
  try {
    validation = await inspectAndSimulateForCommunity(
      admin,
      community,
      clonedBlueprint
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Não foi possível simular o modelo na comunidade.",
      },
      { status: 502 }
    );
  }

  if (!validation.blueprint || !validation.hash || !validation.simulation) {
    return NextResponse.json(
      {
        error: validation.errors[0] ?? "Modelo inválido para esta comunidade.",
        validation,
      },
      { status: 422 }
    );
  }

  const titulo =
    parsed.data.titulo || `${template.nome} · ${community.name}`;

  const { data: blueprintRow, error: bpErr } = await admin
    .from("server_blueprints")
    .insert({
      workspace_id: ctx.workspace.id,
      community_id: community.id,
      titulo,
      origem: "template",
      blueprint: validation.blueprint,
      hash: validation.hash,
      status: validation.valid ? "validado" : "rascunho",
      criado_por: ctx.userId,
      tipo_autor: "usuario",
    })
    .select("*")
    .single();

  if (bpErr || !blueprintRow) {
    return NextResponse.json(
      { error: "Erro ao salvar modelo selecionado." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "server_builder.template_selected",
    targetType: "server_blueprint",
    targetId: blueprintRow.id,
    metadata: {
      template_id: template.id,
      community_id: community.id,
      platform: community.platform,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({
    ok: true,
    blueprintRow,
    validation,
  });
}
