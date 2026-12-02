import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import {
  getOrCreateAiSettings,
  runWorkspaceAiCompletion,
  wrapUntrusted,
} from "@/lib/ai/provider";

const generateSchema = z.object({
  period: z.enum(["daily", "weekly"]).default("daily"),
  communityId: z.string().uuid().nullable().optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: summaries } = await admin
    .from("summaries")
    .select("*, communities(name, platform)")
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: false })
    .limit(10);

  return NextResponse.json({ summaries: summaries ?? [] });
}

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(
    ctx.workspace.id,
    ctx.userId,
    "moderator"
  );
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  let json: unknown = {};
  try {
    json = await request.json();
  } catch {
    json = {};
  }

  const parsed = generateSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Parâmetros inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const settings = await getOrCreateAiSettings(admin, ctx.workspace.id);
  if (!settings.summary_enabled) {
    return NextResponse.json(
      { error: "Resumos por IA estão desligados em Configurações → IA." },
      { status: 403 }
    );
  }

  const hours = parsed.data.period === "weekly" ? 24 * 7 : 24;
  const sinceIso = new Date(Date.now() - hours * 3600 * 1000).toISOString();

  let commQuery = admin
    .from("communities")
    .select("id, name, ai_enabled")
    .eq("workspace_id", ctx.workspace.id);

  if (parsed.data.communityId) {
    commQuery = commQuery.eq("id", parsed.data.communityId);
  }

  const { data: comms } = await commQuery;
  const enabledComms = (comms ?? []).filter((c) => Boolean(c.ai_enabled));
  const commIds = enabledComms.map((c) => c.id);

  if (commIds.length === 0) {
    return NextResponse.json(
      {
        error:
          "Nenhuma comunidade com IA habilitada neste workspace. Ative em Configurações → Privacidade.",
      },
      { status: 400 }
    );
  }

  const { data: msgs } = await admin
    .from("messages")
    .select(
      "created_at, content, direction, channels(name), identities(username, people(display_name))"
    )
    .in("community_id", commIds)
    .is("deleted_at", null)
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: false })
    .limit(120);

  const list = (msgs ?? []).reverse();
  if (list.length === 0) {
    return NextResponse.json(
      {
        error: `Nenhuma mensagem registrada nas últimas ${hours}h para resumir.`,
      },
      { status: 400 }
    );
  }

  const transcript = list
    .map((m) => {
      const chRaw = m.channels as { name?: string } | Array<{ name?: string }> | null;
      const chName = (Array.isArray(chRaw) ? chRaw[0] : chRaw)?.name ?? "canal";
      const idRaw = m.identities as
        | { username?: string | null; people?: { display_name?: string } | null }
        | Array<{ username?: string | null; people?: { display_name?: string } | null }>
        | null;
      const idObj = Array.isArray(idRaw) ? idRaw[0] : idRaw;
      const author =
        m.direction === "out"
          ? "Equipe"
          : idObj?.people?.display_name || idObj?.username || "Membro";
      return `[#${chName}] ${author}: ${m.content.slice(0, 260)}`;
    })
    .join("\n")
    .slice(0, 14000);

  const ai = await runWorkspaceAiCompletion(admin, ctx.workspace.id, {
    system:
      "Você gera resumos executivos objetivos para criadores de conteúdo brasileiros. Estruture em 3 tópicos curtos em português: 1) Assuntos mais quentes, 2) Dúvidas recorrentes ou reclamações, 3) Clima/sentimento geral. Use bullets simples.",
    userPrompt: `Resuma as ${list.length} mensagens do período (${parsed.data.period === "weekly" ? "últimos 7 dias" : "últimas 24 horas"}):\n${wrapUntrusted(transcript)}`,
    maxTokens: 650,
    temperature: 0.25,
  });

  if (!ai.ok) {
    return NextResponse.json(
      {
        error: ai.error || "Não foi possível gerar o resumo.",
        code: ai.code ?? "erro_provedor",
      },
      { status: ai.code === "ia_nao_configurada" ? 400 : 422 }
    );
  }

  const { data: saved, error } = await admin
    .from("summaries")
    .insert({
      workspace_id: ctx.workspace.id,
      community_id: parsed.data.communityId ?? null,
      period: parsed.data.period,
      content: ai.text,
      messages_count: list.length,
    })
    .select("*, communities(name, platform)")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ summary: saved }, { status: 201 });
}
