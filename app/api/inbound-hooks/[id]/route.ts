import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";

const paramsSchema = z.object({ id: z.string().uuid() });

const updateHookSchema = z.object({
  enabled: z.boolean().optional(),
  name: z.string().trim().min(2).max(80).optional(),
});

export async function PATCH(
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

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = updateHookSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: hook, error } = await admin
    .from("inbound_hooks")
    .update(parsed.data)
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .select(
      "id, name, token_prefix, action, enabled, calls_count, last_called_at, created_at"
    )
    .maybeSingle();

  if (error || !hook) {
    return NextResponse.json(
      { error: "Hook não encontrado." },
      { status: 404 }
    );
  }

  return NextResponse.json({ hook });
}

export async function DELETE(
  _request: Request,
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

  const admin = createAdminClient();
  const { error } = await admin
    .from("inbound_hooks")
    .delete()
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id);

  if (error) {
    return NextResponse.json(
      { error: "Erro ao remover hook." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
