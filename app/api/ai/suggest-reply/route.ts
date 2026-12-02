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

const suggestSchema = z.object({
  channelId: z.string().uuid(),
});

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

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = suggestSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Canal inválido." }, { status: 400 });
  }

  const admin = createAdminClient();
  const [settings, { data: channel }] = await Promise.all([
    getOrCreateAiSettings(admin, ctx.workspace.id),
    admin
      .from("channels")
      .select("id, name, communities!inner(workspace_id, name, ai_enabled)")
      .eq("id", parsed.data.channelId)
      .eq("communities.workspace_id", ctx.workspace.id)
      .maybeSingle(),
  ]);

  if (!channel) {
    return NextResponse.json(
      { error: "Canal não encontrado." },
      { status: 404 }
    );
  }

  const commRaw = channel.communities as
    | { ai_enabled?: boolean }
    | Array<{ ai_enabled?: boolean }>
    | null;
  const commObj = Array.isArray(commRaw) ? commRaw[0] : commRaw;

  if (!settings.reply_suggest_enabled) {
    return NextResponse.json(
      { error: "Sugestões de resposta por IA estão desligadas em Configurações → IA." },
      { status: 403 }
    );
  }
  if (!commObj?.ai_enabled) {
    return NextResponse.json(
      {
        error:
          "A IA está desligada para esta comunidade. Habilite em Configurações → Privacidade.",
      },
      { status: 403 }
    );
  }

  const [{ data: msgs }, { data: docs }] = await Promise.all([
    admin
      .from("messages")
      .select("content, direction, identities(username, people(display_name))")
      .eq("channel_id", channel.id)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(12),
    admin
      .from("knowledge_docs")
      .select("title, content")
      .eq("workspace_id", ctx.workspace.id)
      .eq("enabled", true)
      .limit(6),
  ]);

  const ordered = (msgs ?? []).reverse();
  const thread = ordered
    .map((m) => {
      const idRaw = m.identities as
        | { username?: string | null; people?: { display_name?: string } | null }
        | Array<{ username?: string | null; people?: { display_name?: string } | null }>
        | null;
      const idObj = Array.isArray(idRaw) ? idRaw[0] : idRaw;
      const author =
        m.direction === "out"
          ? "Equipe"
          : idObj?.people?.display_name || idObj?.username || "Membro";
      return `${author}: ${m.content.slice(0, 300)}`;
    })
    .join("\n");

  const faqText = (docs ?? [])
    .map((d) => `${d.title}: ${d.content.slice(0, 600)}`)
    .join("\n---\n");

  const ai = await runWorkspaceAiCompletion(admin, ctx.workspace.id, {
    system:
      'Você ajuda moderadores e criadores brasileiros a responder mensagens de comunidade no Discord/Telegram. Gere exatamente 3 opções curtas, educadas e naturais de resposta em português do Brasil. Retorne APENAS JSON válido no formato {"suggestions": ["opcao1", "opcao2", "opcao3"]}.',
    userPrompt: `${faqText ? `BASE DE CONHECIMENTO:\n${faqText}\n\n` : ""}ÚLTIMAS MENSAGENS EM #${channel.name}:\n${wrapUntrusted(thread || "(conversa vazia)")}`,
    maxTokens: 450,
    temperature: 0.4,
    jsonMode: true,
  });

  if (!ai.ok) {
    return NextResponse.json(
      {
        error: ai.error || "Falha ao sugerir resposta.",
        code: ai.code ?? "erro_provedor",
      },
      { status: ai.code === "ia_nao_configurada" ? 400 : 422 }
    );
  }

  let suggestions: string[] = [];
  try {
    const clean = ai.text.replace(/```json|```/g, "").trim();
    const parsedJson = JSON.parse(clean) as { suggestions?: string[] };
    if (Array.isArray(parsedJson.suggestions)) {
      suggestions = parsedJson.suggestions
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .slice(0, 3);
    }
  } catch {
    if (ai.text.trim()) {
      suggestions = [ai.text.trim()];
    }
  }

  return NextResponse.json({ suggestions });
}
