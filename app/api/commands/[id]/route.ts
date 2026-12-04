import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyWorkspaceRole } from "@/lib/workspaces/server";
import { syncTelegramBotCommands } from "@/lib/adapters/telegram";
import { syncDiscordGuildSlashCommandsRest } from "@/lib/discord/commands";

const paramsSchema = z.object({ id: z.string().uuid() });

const updateCommandSchema = z.object({
  trigger: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^\S+$/, "O gatilho não pode conter espaços.")
    .optional(),
  responseText: z.string().trim().min(1).max(2000).optional(),
  platformScope: z.enum(["all", "discord", "telegram"]).optional(),
  enabled: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Comando inválido." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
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
    .select("id, community_id, communities(workspace_id, platform)")
    .eq("id", parsedParams.data.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: "Comando não encontrado." },
      { status: 404 }
    );
  }

  const commRaw = existing.communities as
    | { workspace_id?: string }
    | Array<{ workspace_id?: string }>
    | null;
  const workspaceId = Array.isArray(commRaw)
    ? commRaw[0]?.workspace_id
    : commRaw?.workspace_id;

  if (!workspaceId) {
    return NextResponse.json(
      { error: "Workspace não encontrado." },
      { status: 404 }
    );
  }

  const role = await verifyWorkspaceRole(workspaceId, user.id, "moderator");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.trigger !== undefined) {
    updates.trigger = parsed.data.trigger.toLowerCase();
  }
  if (parsed.data.responseText !== undefined) {
    updates.response_text = parsed.data.responseText;
  }
  if (parsed.data.platformScope !== undefined) {
    updates.platform_scope = parsed.data.platformScope;
  }
  if (parsed.data.enabled !== undefined) {
    updates.enabled = parsed.data.enabled;
  }

  const { data: command, error } = await admin
    .from("commands")
    .update(updates)
    .eq("id", existing.id)
    .select("*")
    .single();

  if (error || !command) {
    return NextResponse.json(
      { error: "Erro ao atualizar comando." },
      { status: error?.code === "23505" ? 409 : 500 }
    );
  }

  let telegramSync: {
    synced: number;
    registered: string[];
    skipped: Array<{ trigger: string; reason: string }>;
  } | null = null;
  let discordSlashSync: Awaited<
    ReturnType<typeof syncDiscordGuildSlashCommandsRest>
  > | null = null;
  const commObj = Array.isArray(commRaw) ? commRaw[0] : commRaw;
  const commPlatform =
    commObj && "platform" in commObj
      ? (commObj as { platform?: string }).platform
      : undefined;
  if (commPlatform === "telegram") {
    telegramSync = await syncTelegramBotCommands(
      admin,
      existing.community_id
    ).catch(() => null);
  } else if (commPlatform === "discord") {
    discordSlashSync = await syncDiscordGuildSlashCommandsRest(
      admin,
      existing.community_id,
      workspaceId
    ).catch(() => null);
  }

  return NextResponse.json({ command, telegramSync, discordSlashSync });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Comando inválido." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("commands")
    .select("id, community_id, communities(workspace_id, platform)")
    .eq("id", parsedParams.data.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: "Comando não encontrado." },
      { status: 404 }
    );
  }

  const commRaw = existing.communities as
    | { workspace_id?: string }
    | Array<{ workspace_id?: string }>
    | null;
  const workspaceId = Array.isArray(commRaw)
    ? commRaw[0]?.workspace_id
    : commRaw?.workspace_id;

  if (!workspaceId) {
    return NextResponse.json(
      { error: "Workspace não encontrado." },
      { status: 404 }
    );
  }

  const role = await verifyWorkspaceRole(workspaceId, user.id, "moderator");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const { error } = await admin
    .from("commands")
    .delete()
    .eq("id", existing.id);

  if (error) {
    return NextResponse.json(
      { error: "Erro ao excluir comando." },
      { status: 500 }
    );
  }

  const delCommObj = Array.isArray(commRaw) ? commRaw[0] : commRaw;
  const delPlatform =
    delCommObj && "platform" in delCommObj
      ? (delCommObj as { platform?: string }).platform
      : undefined;
  if (delPlatform === "telegram") {
    void syncTelegramBotCommands(admin, existing.community_id).catch(
      () => undefined
    );
  } else if (delPlatform === "discord") {
    void syncDiscordGuildSlashCommandsRest(
      admin,
      existing.community_id,
      workspaceId
    ).catch(() => undefined);
  }

  return NextResponse.json({ ok: true });
}
