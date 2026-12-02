import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { timingSafeEqualStr } from "@/lib/security/crypto";
import { runWorkspaceAiCompletion } from "@/lib/ai/provider";

const internalAiSchema = z.object({
  workspaceId: z.string().uuid(),
  system: z.string().min(1).max(10_000),
  userPrompt: z.string().min(1).max(20_000),
  maxTokens: z.number().int().min(16).max(4000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxPromptChars: z.number().int().min(100).max(20_000).optional(),
});

export async function POST(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!cronSecret || !token || !timingSafeEqualStr(token, cronSecret)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = internalAiSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Payload inválido." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const res = await runWorkspaceAiCompletion(admin, parsed.data.workspaceId, {
    system: parsed.data.system,
    userPrompt: parsed.data.userPrompt,
    maxTokens: parsed.data.maxTokens,
    temperature: parsed.data.temperature,
    maxPromptChars: parsed.data.maxPromptChars,
  });

  if (!res.ok) {
    return NextResponse.json(
      {
        ok: false,
        code: res.code ?? "erro_provedor",
        error: res.error ?? "Falha ao executar IA.",
      },
      { status: res.code === "ia_nao_configurada" ? 400 : 422 }
    );
  }

  return NextResponse.json({
    ok: true,
    text: res.text,
    provider: res.provider,
    model: res.model,
  });
}
