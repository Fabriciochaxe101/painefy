import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { syncTelegramBotCommands } from "@/lib/adapters/telegram";
import { syncDiscordGuildSlashCommandsRest } from "@/lib/discord/commands";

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

  const { data: command, error } = await admin
    .from("commands")
    .insert({
      community_id: community.id,
      trigger: normalizedTrigger,
      response_text: parsed.data.responseText,
      platform_scope: parsed.data.platformScope,
      enabled: parsed.data.enabled,
    })
    .select("*")
    .single();

  if (error) {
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
