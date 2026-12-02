import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiKey } from "@/lib/api/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { inspectAndSimulateForCommunity } from "@/lib/server-builder/runner";
import { ROUTES } from "@/lib/routes";

const proposeBodySchema = z.object({
  community_id: z.string().uuid(),
  titulo: z.string().trim().min(2).max(140).optional(),
  blueprint: z.record(z.unknown()),
  simulate_only: z.boolean().optional().default(false),
});

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["messages:read"]);
  if (!auth.ok) return auth.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("server_blueprints")
    .select("id, community_id, titulo, origem, hash, status, created_at, updated_at")
    .eq("workspace_id", auth.context.workspaceId)
    .order("created_at", { ascending: false })
    .limit(30);

  if (error) {
    return NextResponse.json(
      { error: "Erro ao listar blueprints." },
      { status: 500 }
    );
  }

  return NextResponse.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await requireApiKey(request, ["serverbuilder:write"]);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const parsed = proposeBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Payload inválido." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: comm } = await admin
    .from("communities")
    .select("id, name, platform, external_id")
    .eq("id", parsed.data.community_id)
    .eq("workspace_id", auth.context.workspaceId)
    .maybeSingle();

  if (
    !comm ||
    (comm.platform !== "discord" && comm.platform !== "telegram")
  ) {
    return NextResponse.json(
      { error: "Comunidade não encontrada neste workspace." },
      { status: 404 }
    );
  }

  let validation;
  try {
    validation = await inspectAndSimulateForCommunity(
      admin,
      comm,
      parsed.data.blueprint
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erro ao consultar comunidade para simulação.",
      },
      { status: 502 }
    );
  }

  if (parsed.data.simulate_only) {
    return NextResponse.json({ validation });
  }

  if (
    !validation.valid ||
    !validation.blueprint ||
    !validation.hash ||
    !validation.simulation
  ) {
    return NextResponse.json(
      {
        error: validation.errors[0] ?? "Blueprint inválido na simulação.",
        validation,
      },
      { status: 422 }
    );
  }

  const titulo =
    parsed.data.titulo ||
    validation.blueprint.titulo ||
    `Proposta API · ${comm.name}`;

  const { data: blueprintRow, error: bpErr } = await admin
    .from("server_blueprints")
    .insert({
      workspace_id: auth.context.workspaceId,
      community_id: comm.id,
      titulo,
      origem: "mcp",
      blueprint: validation.blueprint,
      hash: validation.hash,
      status: "aguardando_aprovacao",
      tipo_autor: "api",
    })
    .select("id, community_id, titulo, hash, status, created_at")
    .single();

  if (bpErr || !blueprintRow) {
    return NextResponse.json(
      { error: "Erro ao registrar proposta de blueprint." },
      { status: 500 }
    );
  }

  const counts = validation.simulation.counts;
  const summaryText = `Proposta via API v1 em ${comm.name} (${comm.platform}): ${counts.create} criações, ${counts.update} configurações, ${counts.skip} mantidos${counts.destructive > 0 ? `, ${counts.destructive} destrutivas` : ""}.`;

  const { data: pendingAction, error: paErr } = await admin
    .from("pending_actions")
    .insert({
      workspace_id: auth.context.workspaceId,
      api_key_id: auth.context.apiKeyId,
      tool_name: "apply_blueprint",
      params: {
        blueprint_id: blueprintRow.id,
        community_id: comm.id,
        community_name: comm.name,
        platform: comm.platform,
        titulo: blueprintRow.titulo,
        hash: blueprintRow.hash,
        requires_team_confirmation: validation.requiresTeamConfirmation,
        requires_destructive_confirmation:
          validation.requiresDestructiveConfirmation,
        counts,
      },
      summary: summaryText,
      status: "pending",
    })
    .select("id")
    .single();

  if (paErr || !pendingAction) {
    return NextResponse.json(
      { error: "Falha ao enfileirar aprovação humana." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: auth.context.workspaceId,
    actorType: "system",
    action: "server_builder.proposed_api",
    targetType: "server_blueprint",
    targetId: blueprintRow.id,
    metadata: {
      api_key_id: auth.context.apiKeyId,
      pending_action_id: pendingAction.id,
      hash: blueprintRow.hash,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json(
    {
      status: "pending_approval",
      blueprint: blueprintRow,
      pending_action_id: pendingAction.id,
      approval_path: `${ROUTES.servidor}?blueprint=${blueprintRow.id}`,
      approvals_queue_path: ROUTES.aprovacoes,
      validation,
    },
    { status: 202 }
  );
}
