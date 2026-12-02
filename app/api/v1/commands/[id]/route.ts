import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";
import { syncTelegramBotCommands } from "@/lib/adapters/telegram";

const paramsSchema = z.object({ id: z.string().uuid() });

const updateCommandSchema = z.object({
  trigger: z.string().trim().min(1).max(64).regex(/^\S+$/).optional(),
  response_text: z.string().trim().min(1).max(2000).optional(),
  platform_scope: z.enum(["all", "discord", "telegram"]).optional(),
  enabled: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiKey(request, ["commands:write"]);
  if (!auth.ok) return auth.response;

  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = updateCommandSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("commands")
    .select("id, community_id, communities!inner(workspace_id, platform)")
    .eq("id", parsedParams.data.id)
    .eq("communities.workspace_id", auth.context.workspaceId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: "Comando não encontrado." },
      { status: 404 }
    );
  }

  const updates: Record<string, unknown> = { ...parsed.data };
  if (typeof updates.trigger === "string") {
    updates.trigger = updates.trigger.toLowerCase();
  }

  const { data, error } = await admin
    .from("commands")
    .update(updates)
    .eq("id", existing.id)
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "Erro ao atualizar comando." },
      { status: 500 }
    );
  }

  const commRaw = existing.communities as
    | { platform?: string }
    | Array<{ platform?: string }>
    | null;
  const plat = (Array.isArray(commRaw) ? commRaw[0] : commRaw)?.platform;
  if (plat === "telegram") {
    void syncTelegramBotCommands(admin, existing.community_id).catch(
      () => undefined
    );
  }

  return NextResponse.json({ data });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiKey(request, ["commands:write"]);
  if (!auth.ok) return auth.response;

  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("commands")
    .select("id, community_id, communities!inner(workspace_id, platform)")
    .eq("id", parsedParams.data.id)
    .eq("communities.workspace_id", auth.context.workspaceId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: "Comando não encontrado." },
      { status: 404 }
    );
  }

  await admin.from("commands").delete().eq("id", existing.id);

  const commRawDel = existing.communities as
    | { platform?: string }
    | Array<{ platform?: string }>
    | null;
  const platDel = (Array.isArray(commRawDel) ? commRawDel[0] : commRawDel)
    ?.platform;
  if (platDel === "telegram") {
    void syncTelegramBotCommands(admin, existing.community_id).catch(
      () => undefined
    );
  }

  return NextResponse.json({ ok: true });
}
