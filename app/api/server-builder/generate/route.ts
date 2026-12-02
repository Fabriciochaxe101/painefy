import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { fetchDiscordGuildSnapshot } from "@/lib/server-builder/engine";
import { fetchTelegramChatSnapshot } from "@/lib/server-builder/telegram-engine";
import { generateBlueprintWithAi } from "@/lib/server-builder/ai-generator";
import { inspectAndSimulateForCommunity } from "@/lib/server-builder/runner";
import type { BlueprintV1 } from "@/lib/server-builder/schema";

const generateSchema = z.object({
  communityId: z.string().uuid(),
  prompt: z
    .string()
    .trim()
    .min(6, "Descreva em mais detalhes como deseja montar a comunidade.")
    .max(2000),
  baseBlueprintId: z.string().uuid().optional(),
  titulo: z.string().trim().max(140).optional(),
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
      { error: "Sem permissão para criar planos com IA." },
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
      { error: "Comunidade Discord ou Telegram não encontrada." },
      { status: 404 }
    );
  }

  let baseBlueprint: BlueprintV1 | null = null;
  if (parsed.data.baseBlueprintId) {
    const { data: existingBp } = await admin
      .from("server_blueprints")
      .select("blueprint")
      .eq("id", parsed.data.baseBlueprintId)
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle();
    if (existingBp?.blueprint) {
      baseBlueprint = existingBp.blueprint as BlueprintV1;
    }
  }

  let structureSummary: Record<string, unknown> = {
    platform: community.platform,
    name: community.name,
  };

  try {
    if (community.platform === "discord") {
      const { resolveDiscordBotForCommunity } = await import(
        "@/lib/discord/bot-token"
      );
      const resolvedBot = await resolveDiscordBotForCommunity(
        admin,
        community.id,
        ctx.workspace.id
      );
      if (resolvedBot.ok) {
        const snap = await fetchDiscordGuildSnapshot(
          community.external_id,
          resolvedBot.token
        );
        structureSummary = {
          platform: "discord",
          guildName: snap.guildName,
          roles: snap.roles.slice(0, 40).map((r) => r.name),
          channels: snap.channels
            .slice(0, 80)
            .map((c) => ({ name: c.name, type: c.type })),
        };
      }
    } else {
      const snap = await fetchTelegramChatSnapshot(
        admin,
        community.id,
        community.external_id
      );
      structureSummary = {
        platform: "telegram",
        title: snap.title,
        isForum: snap.isForum,
        topics: snap.existingTopics.map((t) => t.name),
        commands: snap.existingCommands,
      };
    }
  } catch {
    // Continua com resumo mínimo se não conseguir ler snapshot antes
  }

  const gen = await generateBlueprintWithAi(admin, {
    workspaceId: ctx.workspace.id,
    communityName: community.name,
    platform: community.platform,
    userInstruction: parsed.data.prompt,
    existingStructureSummary: structureSummary,
    baseBlueprint,
  });

  if (!gen.ok) {
    return NextResponse.json({ error: gen.error }, { status: 422 });
  }

  const validation = await inspectAndSimulateForCommunity(
    admin,
    community,
    gen.blueprint
  );

  if (!validation.blueprint || !validation.hash || !validation.simulation) {
    return NextResponse.json(
      {
        error:
          validation.errors[0] ??
          "O plano gerado pela IA não passou na simulação do servidor.",
        validation,
      },
      { status: 422 }
    );
  }

  const titulo =
    parsed.data.titulo ||
    validation.blueprint.titulo ||
    `Plano IA · ${community.name}`;

  const { data: blueprintRow, error: insertErr } = await admin
    .from("server_blueprints")
    .insert({
      workspace_id: ctx.workspace.id,
      community_id: community.id,
      titulo,
      origem: "painel_ia",
      blueprint: validation.blueprint,
      hash: validation.hash,
      status: validation.valid ? "validado" : "rascunho",
      criado_por: ctx.userId,
      tipo_autor: "usuario",
    })
    .select("*")
    .single();

  if (insertErr || !blueprintRow) {
    return NextResponse.json(
      { error: "Erro ao salvar plano gerado." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "server_builder.generated_ai",
    targetType: "server_blueprint",
    targetId: blueprintRow.id,
    metadata: {
      community_id: community.id,
      platform: community.platform,
      provider: gen.provider,
      model: gen.model,
      hash: validation.hash,
      counts: validation.simulation.counts,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({
    ok: true,
    blueprintRow,
    validation,
    provider: gen.provider,
    model: gen.model,
  });
}
