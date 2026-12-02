import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { executeInboundHookAction } from "@/lib/hooks/inbound";

const paramsSchema = z.object({ id: z.string().uuid() });

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Hook inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  let samplePayload: Record<string, unknown> = {
    nome: "Criador Teste",
    valor: "R$ 49,90",
    evento: "teste_manual",
  };

  try {
    const body = await request.json();
    if (body && typeof body === "object" && "payload" in body && typeof body.payload === "object") {
      samplePayload = body.payload as Record<string, unknown>;
    }
  } catch {
    // Usa payload de exemplo padrão
  }

  const admin = createAdminClient();
  const { data: hook } = await admin
    .from("inbound_hooks")
    .select("id, workspace_id, action, calls_count")
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!hook) {
    return NextResponse.json(
      { error: "Hook não encontrado." },
      { status: 404 }
    );
  }

  const res = await executeInboundHookAction(admin, hook, samplePayload);
  if (!res.ok) {
    return NextResponse.json(
      { error: res.error ?? "Falha ao testar hook." },
      { status: 422 }
    );
  }

  return NextResponse.json({ ok: true, result: res.result });
}
