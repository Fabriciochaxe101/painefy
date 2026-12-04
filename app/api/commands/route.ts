import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { syncTelegramBotCommands } from "@/lib/adapters/telegram";
import { syncDiscordGuildSlashCommandsRest } from "@/lib/discord/commands";
import {
  commandComponentsConfigSchema,
  commandEmbedConfigSchema,
} from "@/lib/commands/schema";

const createCommandSchema = z.object({
  communityId: z.string().uuid("Selecione uma comunidade válida."),
  trigger: z
    .string()
    .trim()
    .min(1, "Informe o gatilho do comando.")
    .max(64, "Gatilho muito longo.")
    .regex(/^\S+$/, "O gatilho não pode conter espaços (ex.: /regras)."),
  responseText: z
    .string()
    .trim()
    .min(1, "Informe a resposta do comando.")
    .max(2000, "A resposta pode ter no máximo 2000 caracteres."),
  platformScope: z.enum(["all", "discord", "telegram"]).default("all"),
  enabled: z.boolean().default(true),
  description: z.string().trim().max(100).nullable().optional(),
  ephemeral: z.boolean().optional(),
  allowDm: z.boolean().optional(),
  cooldownSeconds: z.number().int().min(0).max(86400).optional(),
  aliases: z.array(z.string().trim().min(2).max(32)).max(15).optional(),
  allowedRoleIds: z.array(z.string().trim().max(64)).max(30).optional(),
  allowedChannelIds: z.array(z.string().trim().max(64)).max(50).optional(),
  embedConfig: commandEmbedConfigSchema.nullable().optional(),
  componentsConfig: commandComponentsConfigSchema.nullable().optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: communities } = await admin
    .from("communities")
    .select("id, name, platform")
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: true });

  const communityIds = (communities ?? []).map((c) => c.id);

  if (communityIds.length === 0) {
    return NextResponse.json({ commands: [], communities: [] });
  }

  const { data: commands, error } = await admin
    .from("commands")
    .select("*")
    .in("community_id", communityIds)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: "Erro ao carregar comandos." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    commands: commands ?? [],
    communities: communities ?? [],
  });
}

export async function POST(request: Request) {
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

  const parsed = createCommandSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Dados inválidos para comando.",
      },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id, platform")
    .eq("id", parsed.data.communityId)
    .maybeSingle();

  if (!community) {
    return NextResponse.json(
      { error: "Comunidade não encontrada." },
      { status: 404 }
    );
  }

  const role = await verifyWorkspaceRole(
    community.workspace_id,
    user.id,
    "moderator"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Sem permissão para criar comandos." },
      { status: 403 }
    );
  }

  let normalizedTrigger = parsed.data.trigger.toLowerCase();
  if (
    community.platform === "telegram" &&
    !normalizedTrigger.startsWith("/") &&
    !normalizedTrigger.startsWith("!")
  ) {
    normalizedTrigger = `/${normalizedTrigger}`;
  }

  const insertPayload: Record<string, unknown> = {
    community_id: community.id,
    trigger: normalizedTrigger,
    response_text: parsed.data.responseText,
    platform_scope: parsed.data.platformScope,
    enabled: parsed.data.enabled,
  };
  if (parsed.data.description) insertPayload.description = parsed.data.description;
  if (parsed.data.ephemeral) insertPayload.ephemeral = true;
  if (parsed.data.allowDm === false) insertPayload.allow_dm = false;
  if (parsed.data.cooldownSeconds && parsed.data.cooldownSeconds > 0) {
    insertPayload.cooldown_seconds = parsed.data.cooldownSeconds;
  }
  if (parsed.data.aliases?.length) {
    insertPayload.aliases = parsed.data.aliases.map((a) => a.toLowerCase());
  }
  if (parsed.data.allowedRoleIds?.length) {
    insertPayload.allowed_role_ids = parsed.data.allowedRoleIds;
  }
  if (parsed.data.allowedChannelIds?.length) {
    insertPayload.allowed_channel_ids = parsed.data.allowedChannelIds;
  }
  if (parsed.data.embedConfig) insertPayload.embed_config = parsed.data.embedConfig;
  if (parsed.data.componentsConfig) {
    insertPayload.components_config = parsed.data.componentsConfig;
  }

  const { data: command, error } = await admin
    .from("commands")
    .insert(insertPayload)
    .select("*")
    .single();

  if (error) {
    if (error.code === "42703" || error.code === "PGRST204") {
      return NextResponse.json(
        {
          error:
            "Aplique a migration 0037_rich_commands.sql no Supabase para salvar recursos avançados (embeds, botões, ephemeral, aliases ou cooldown).",
        },
        { status: 400 }
      );
    }
    const duplicate = error.code === "23505";
    return NextResponse.json(
      {
        error: duplicate
          ? `Já existe um comando "${normalizedTrigger}" nesta comunidade.`
          : "Erro ao criar comando.",
      },
      { status: duplicate ? 409 : 500 }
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

  if (community.platform === "telegram") {
    telegramSync = await syncTelegramBotCommands(admin, community.id).catch(
      () => null
    );
  } else if (community.platform === "discord" && normalizedTrigger.startsWith("/")) {
    discordSlashSync = await syncDiscordGuildSlashCommandsRest(
      admin,
      community.id,
      community.workspace_id
    ).catch(() => null);
  }

  return NextResponse.json(
    { command, telegramSync, discordSlashSync },
    { status: 201 }
  );
}
