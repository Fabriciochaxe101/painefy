import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { getWorkspaceSubscriptionSummary } from "@/lib/billing/saas";
import { buildUniversalServerPrompt } from "@/lib/server-builder/prompt-universal";
import { resolveWorkspaceAiCredentials } from "@/lib/server-builder/ai-generator";
import { SERVER_BUILDER_TEMPLATES } from "@/lib/server-builder/templates";

export async function GET() {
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
      { error: "Sem permissão para acessar o Montador de Servidor." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const [
    { data: communities },
    { data: blueprints },
    { data: runs },
    billing,
    aiCreds,
  ] = await Promise.all([
      admin
        .from("communities")
        .select("id, name, platform, external_id, bot_status")
        .eq("workspace_id", ctx.workspace.id)
        .in("platform", ["discord", "telegram"])
        .order("created_at", { ascending: true }),
      admin
        .from("server_blueprints")
        .select("*")
        .eq("workspace_id", ctx.workspace.id)
        .order("created_at", { ascending: false })
        .limit(30),
      admin
        .from("blueprint_runs")
        .select("*")
        .eq("workspace_id", ctx.workspace.id)
        .order("created_at", { ascending: false })
        .limit(20),
      getWorkspaceSubscriptionSummary(admin, ctx.workspace.id),
      resolveWorkspaceAiCredentials(admin, ctx.workspace.id),
    ]);

  const commList = communities ?? [];
  const defaultComm = commList[0];

  return NextResponse.json({
    communities: commList,
    blueprints: blueprints ?? [],
    runs: runs ?? [],
    quota: {
      used: billing.usage.blueprintAppliesMonth,
      limit: billing.effectivePlan.maxBlueprintAppliesMonth,
      planName: billing.effectivePlan.name,
    },
    universalPrompt: buildUniversalServerPrompt({
      communityName: defaultComm?.name,
      platform: defaultComm?.platform === "telegram" ? "telegram" : "discord",
    }),
    universalPromptDiscord: buildUniversalServerPrompt({
      communityName: commList.find((c) => c.platform === "discord")?.name,
      platform: "discord",
    }),
    universalPromptTelegram: buildUniversalServerPrompt({
      communityName: commList.find((c) => c.platform === "telegram")?.name,
      platform: "telegram",
    }),
    aiConnection: aiCreds.summary,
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
