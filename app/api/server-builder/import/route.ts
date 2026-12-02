import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { inspectAndSimulateForCommunity } from "@/lib/server-builder/runner";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const importSchema = z.object({
  communityId: z.string().uuid(),
  titulo: z.string().trim().min(1).max(140).optional(),
  rawJson: z.string().trim().min(2, "Cole o JSON do plano gerado pela IA.").max(150_000),
});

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
      { error: "Sem permissão para importar planos de servidor." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = importSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: community } = await admin
    .from("communities")
    .select("id, name, platform, external_id")
    .eq("id", parsed.data.communityId)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!community || (community.platform !== "discord" && community.platform !== "telegram")) {
    return NextResponse.json(
      { error: "Comunidade Discord ou Telegram não encontrada neste workspace." },
      { status: 404 }
    );
  }

  let result;
  try {
    result = await inspectAndSimulateForCommunity(
      admin,
      community,
      parsed.data.rawJson
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Não foi possível consultar a comunidade.",
      },
      { status: 502 }
    );
  }

  if (!result.valid || !result.blueprint || !result.hash || !result.simulation) {
    return NextResponse.json(
      {
        error: result.errors[0] ?? "O plano contém erros de validação.",
        validation: result,
      },
      { status: 422 }
    );
  }

  const titulo =
    parsed.data.titulo ||
    result.blueprint.titulo ||
    `Plano para ${community.name}`;

  const { data: blueprintRow, error: insertErr } = await admin
    .from("server_blueprints")
    .insert({
      workspace_id: ctx.workspace.id,
      community_id: community.id,
      titulo,
      origem: "importado",
      blueprint: result.blueprint,
      hash: result.hash,
      status: "validado",
      criado_por: ctx.userId,
      tipo_autor: "usuario",
    })
    .select("*")
    .single();

  if (insertErr || !blueprintRow) {
    return NextResponse.json(
      { error: "Erro ao salvar plano no banco de dados." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "server_builder.imported",
    targetType: "server_blueprint",
    targetId: blueprintRow.id,
    metadata: {
      community_id: community.id,
      hash: result.hash,
      counts: result.simulation.counts,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({
    valid: true,
    blueprintRow,
    validation: result,
  });
}
