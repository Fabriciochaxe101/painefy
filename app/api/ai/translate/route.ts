import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import {
  getOrCreateAiSettings,
  runWorkspaceAiCompletion,
  wrapUntrusted,
} from "@/lib/ai/provider";

const translateSchema = z.object({
  text: z.string().trim().min(1).max(3000),
});

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = translateSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Texto inválido." }, { status: 400 });
  }

  const admin = createAdminClient();
  const settings = await getOrCreateAiSettings(admin, ctx.workspace.id);
  if (!settings.translate_enabled) {
    return NextResponse.json(
      { error: "Tradução por IA está desligada em Configurações → IA." },
      { status: 403 }
    );
  }

  const ai = await runWorkspaceAiCompletion(admin, ctx.workspace.id, {
    system:
      "Traduza a mensagem a seguir para português do Brasil natural, preservando emojis, gírias equivalentes e formatação simples. Retorne apenas a tradução.",
    userPrompt: wrapUntrusted(parsed.data.text),
    maxTokens: 500,
    temperature: 0.2,
  });

  if (!ai.ok) {
    return NextResponse.json(
      {
        error: ai.error || "Falha ao traduzir mensagem.",
        code: ai.code ?? "erro_provedor",
      },
      { status: ai.code === "ia_nao_configurada" ? 400 : 422 }
    );
  }

  return NextResponse.json({ translation: ai.text });
}
