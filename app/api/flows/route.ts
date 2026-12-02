import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { getWorkspaceSubscriptionSummary } from "@/lib/billing/saas";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { validateFlowDefinition } from "@/lib/flows/schema";
import { FLOW_TEMPLATES } from "@/lib/flows/templates";

const createFlowSchema = z.object({
  communityId: z.string().uuid().nullable().optional(),
  nome: z.string().trim().min(2).max(120),
  descricao: z.string().trim().max(400).optional().default(""),
  gatilho: z.record(z.unknown()).optional(),
  passos: z.array(z.record(z.unknown())).min(1).max(35),
  config: z.record(z.unknown()).optional(),
});

export async function GET() {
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
  const [
    { data: flows },
    { data: communities },
    { data: channels },
    { data: sessions },
    billing,
  ] = await Promise.all([
    admin
      .from("flows")
      .select("*")
      .eq("workspace_id", ctx.workspace.id)
      .order("updated_at", { ascending: false }),
    admin
      .from("communities")
      .select("id, name, platform, external_id, bot_status")
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: true }),
    admin
      .from("channels")
      .select("id, community_id, name, type, communities!inner(workspace_id)")
      .eq("communities.workspace_id", ctx.workspace.id)
      .limit(300),
    admin
      .from("flow_sessions")
      .select("flow_id, estado, passo_atual, criado_em, concluido_em")
      .eq("workspace_id", ctx.workspace.id)
      .order("criado_em", { ascending: false })
      .limit(1000),
    getWorkspaceSubscriptionSummary(admin, ctx.workspace.id),
  ]);

  // Agrega somente contagens anônimas por fluxo e abandono por passo (zero PII)
  const metricsByFlow: Record<
    string,
    {
      starts: number;
      completed: number;
      expired: number;
      active: number;
      avgDurationSec: number;
      abandonByStep: Record<string, number>;
    }
  > = {};
  const durationAcc: Record<string, { sum: number; count: number }> = {};

  for (const s of sessions ?? []) {
    const fId = String(s.flow_id);
    if (!metricsByFlow[fId]) {
      metricsByFlow[fId] = {
        starts: 0,
        completed: 0,
        expired: 0,
        active: 0,
        avgDurationSec: 0,
        abandonByStep: {},
      };
      durationAcc[fId] = { sum: 0, count: 0 };
    }
    metricsByFlow[fId].starts += 1;
    if (s.estado === "concluida") {
      metricsByFlow[fId].completed += 1;
      if (s.concluido_em && s.criado_em) {
        const secs = Math.max(
          1,
          Math.round(
            (new Date(s.concluido_em).getTime() -
              new Date(s.criado_em).getTime()) /
              1000
          )
        );
        durationAcc[fId].sum += secs;
        durationAcc[fId].count += 1;
      }
    } else if (s.estado === "expirada" || s.estado === "cancelada") {
      metricsByFlow[fId].expired += 1;
      const stepKey = String(s.passo_atual || "desconhecido");
      metricsByFlow[fId].abandonByStep[stepKey] =
        (metricsByFlow[fId].abandonByStep[stepKey] ?? 0) + 1;
    } else if (s.estado === "ativa" || s.estado === "aguardando_evento") {
      metricsByFlow[fId].active += 1;
    }
  }

  for (const fId of Object.keys(metricsByFlow)) {
    const acc = durationAcc[fId];
    if (acc && acc.count > 0) {
      metricsByFlow[fId].avgDurationSec = Math.round(acc.sum / acc.count);
    }
  }

  return NextResponse.json({
    flows: flows ?? [],
    communities: communities ?? [],
    channels: (channels ?? []).map((ch) => ({
      id: ch.id,
      community_id: ch.community_id,
      name: ch.name,
      type: ch.type,
    })),
    metricsByFlow,
    templates: FLOW_TEMPLATES.map((t) => ({
      id: t.id,
      nome: t.nome,
      categoria: t.categoria,
      descricao: t.descricao,
      stepsCount: t.definition.passos.length,
    })),
    quota: {
      activeFlows: billing.usage.activeFlows,
      maxActiveFlows: billing.effectivePlan.maxActiveFlows,
      sessionsMonth: billing.usage.flowSessionsMonth,
      maxSessionsMonth: billing.effectivePlan.maxFlowSessionsMonth,
      planName: billing.effectivePlan.name,
    },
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
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem criar fluxos." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = createFlowSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: settings } = await admin
    .from("workspace_flow_settings")
    .select("dominios_permitidos")
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  const validation = validateFlowDefinition(
    {
      nome: parsed.data.nome,
      descricao: parsed.data.descricao,
      gatilho: parsed.data.gatilho,
      passos: parsed.data.passos,
      config: parsed.data.config,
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
      workspace_id: ctx.workspace.id,
      community_id: parsed.data.communityId ?? null,
      nome: parsed.data.nome,
      descricao: parsed.data.descricao,
      status: "rascunho",
      gatilho: validation.definition.gatilho,
      passos: validation.definition.passos,
      config: validation.definition.config,
      versao: 1,
      criado_por: ctx.userId,
    })
    .select("*")
    .single();

  if (error || !created) {
    return NextResponse.json(
      { error: "Erro ao salvar fluxo no banco de dados." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "flow.created",
    targetType: "flow",
    targetId: created.id,
    metadata: {
      nome: created.nome,
      steps_count: validation.definition.passos.length,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ flow: created, validation }, { status: 201 });
}
