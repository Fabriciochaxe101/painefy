import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";
import { syncTelegramBotCommands } from "@/lib/adapters/telegram";
import { syncDiscordGuildSlashCommandsRest } from "@/lib/discord/commands";
import {
  commandComponentsConfigSchema,
  commandEmbedConfigSchema,
} from "@/lib/commands/schema";

const createCommandSchema = z.object({
  community_id: z.string().uuid(),
  trigger: z.string().trim().min(1).max(64).regex(/^\S+$/),
  response_text: z.string().trim().min(1).max(2000),
  platform_scope: z.enum(["all", "discord", "telegram"]).default("all"),
  enabled: z.boolean().default(true),
  description: z.string().trim().max(100).nullable().optional(),
  ephemeral: z.boolean().optional(),
  allow_dm: z.boolean().optional(),
  cooldown_seconds: z.number().int().min(0).max(86400).optional(),
  aliases: z.array(z.string().trim().min(2).max(32)).max(15).optional(),
  allowed_role_ids: z.array(z.string().trim().max(64)).max(30).optional(),
  allowed_channel_ids: z.array(z.string().trim().max(64)).max(50).optional(),
  embed_config: commandEmbedConfigSchema.nullable().optional(),
  components_config: commandComponentsConfigSchema.nullable().optional(),
});

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["commands:write"]);
  if (!auth.ok) return auth.response;

  const admin = createAdminClient();
  const { data: comms } = await admin
    .from("communities")
    .select("id")
    .eq("workspace_id", auth.context.workspaceId);

  const commIds = (comms ?? []).map((c) => c.id);
  if (commIds.length === 0) {
    return NextResponse.json({ data: [] });
  }

  const { data, error } = await admin
    .from("commands")
    .select("*")
    .in("community_id", commIds)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await requireApiKey(request, ["commands:write"]);
  if (!auth.ok) return auth.response;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = createCommandSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: comm } = await admin
    .from("communities")
    .select("id, platform")
    .eq("id", parsed.data.community_id)
    .eq("workspace_id", auth.context.workspaceId)
    .maybeSingle();

  if (!comm) {
    return NextResponse.json(
      { error: "Comunidade não encontrada." },
      { status: 404 }
    );
  }

  let normalizedTrigger = parsed.data.trigger.toLowerCase();
  if (
    comm.platform === "telegram" &&
    !normalizedTrigger.startsWith("/") &&
    !normalizedTrigger.startsWith("!")
  ) {
    normalizedTrigger = `/${normalizedTrigger}`;
  }

  const insertPayload: Record<string, unknown> = {
    community_id: comm.id,
    trigger: normalizedTrigger,
    response_text: parsed.data.response_text,
    platform_scope: parsed.data.platform_scope,
    enabled: parsed.data.enabled,
  };
  if (parsed.data.description) insertPayload.description = parsed.data.description;
  if (parsed.data.ephemeral) insertPayload.ephemeral = true;
  if (parsed.data.allow_dm === false) insertPayload.allow_dm = false;
  if (parsed.data.cooldown_seconds && parsed.data.cooldown_seconds > 0) {
    insertPayload.cooldown_seconds = parsed.data.cooldown_seconds;
  }
  if (parsed.data.aliases?.length) {
    insertPayload.aliases = parsed.data.aliases.map((a) => a.toLowerCase());
  }
  if (parsed.data.allowed_role_ids?.length) {
    insertPayload.allowed_role_ids = parsed.data.allowed_role_ids;
  }
  if (parsed.data.allowed_channel_ids?.length) {
    insertPayload.allowed_channel_ids = parsed.data.allowed_channel_ids;
  }
  if (parsed.data.embed_config) insertPayload.embed_config = parsed.data.embed_config;
  if (parsed.data.components_config) {
    insertPayload.components_config = parsed.data.components_config;
  }

  const { data: cmd, error } = await admin
    .from("commands")
    .insert(insertPayload)
    .select("*")
    .single();

  if (error || !cmd) {
    return NextResponse.json(
      { error: error?.message ?? "Erro ao criar comando." },
      { status: error?.code === "23505" ? 409 : 500 }
    );
  }

  let nativeSlashSync: Record<string, unknown> | null = null;
  if (comm.platform === "telegram") {
    try {
      const tg = await syncTelegramBotCommands(admin, comm.id);
      nativeSlashSync = { platform: "telegram", ok: true, ...tg };
    } catch (syncErr) {
      nativeSlashSync = {
        platform: "telegram",
        ok: false,
        error: syncErr instanceof Error ? syncErr.message : "Erro ao sincronizar no Telegram.",
      };
    }
  } else if (comm.platform === "discord" && normalizedTrigger.startsWith("/")) {
    const dc = await syncDiscordGuildSlashCommandsRest(
      admin,
      comm.id,
      auth.context.workspaceId
    ).catch(() => null);
    if (dc) {
      nativeSlashSync = { platform: "discord", ...dc };
    }
  }

  return NextResponse.json({ data: cmd, nativeSlashSync }, { status: 201 });
}
