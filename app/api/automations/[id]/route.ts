import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  normalizeAutomationActionsList,
  reactiveAutomationActionSchema,
} from "@/lib/automations/actions";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";

const paramsSchema = z.object({ id: z.string().uuid() });

const updateSchema = z.object({
  enabled: z.boolean().optional(),
  name: z.string().trim().min(2).max(100).optional(),
  conditions: z.record(z.unknown()).optional(),
  actions: z.array(reactiveAutomationActionSchema).min(1).max(25).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Automação inválida." }, { status: 400 });
  }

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

  const parsed = updateSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const updatePatch: Record<string, unknown> = {
    ...parsed.data,
    updated_at: new Date().toISOString(),
  };
  if (parsed.data.actions) {
    updatePatch.actions = normalizeAutomationActionsList(
      parsed.data.actions as Array<Record<string, unknown>>
    );
  }

  const { data: automation, error } = await admin
    .from("automations")
    .update(updatePatch)
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .select("*")
    .maybeSingle();

  if (error || !automation) {
    return NextResponse.json(
      { error: "Automação não encontrada." },
      { status: 404 }
    );
  }

  return NextResponse.json({ automation });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Automação inválida." }, { status: 400 });
  }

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

  const admin = createAdminClient();
  await admin
    .from("automations")
    .delete()
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id);

  return NextResponse.json({ ok: true });
}
