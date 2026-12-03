import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  markWorkspaceOnboardingCompleted,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { signDiscordOAuthState } from "@/lib/discord/state";
import { syncDiscordChannelsAndHealthRest } from "@/lib/adapters/discord-health";
import { enforcePlanQuota } from "@/lib/billing/saas";
import { saveCustomDiscordBotToken } from "@/lib/discord/bot-token";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { ROUTES } from "@/lib/routes";

// Permissões oficiais necessárias no Discord:
// CreateInstantInvite (1) + KickMembers (2) + BanMembers (4) +
// ManageChannels (16) + ManageGuild (32) + ViewAuditLog (128) +
// ViewChannel (1024) + SendMessages (2048) + ManageMessages (8192) +
// EmbedLinks (16384) + ReadMessageHistory (65536) + ManageRoles (268435456) +
// SendMessagesInThreads (274877906944) + ModerateMembers (1099511627776)
const DISCORD_PERMISSIONS = (
  BigInt(1) |
  BigInt(2) |
  BigInt(4) |
  BigInt(16) |
  BigInt(32) |
  BigInt(128) |
  BigInt(1024) |
  BigInt(2048) |
  BigInt(8192) |
  BigInt(16384) |
  BigInt(65536) |
  BigInt(268435456) |
  BigInt(274877906944) |
  BigInt(1099511627776)
).toString();

const linkGuildSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  guildId: z
    .string()
    .trim()
    .regex(/^\d{15,22}$/, "ID do servidor Discord inválido (apenas números)."),
  customBotToken: z
    .string()
    .trim()
    .min(20, "Token de bot Discord inválido.")
    .max(200, "Token de bot Discord inválido.")
    .optional(),
});

export async function GET(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const requestedWorkspaceId = searchParams.get("workspaceId");
  const returnTo = searchParams.get("returnTo") || ROUTES.comunidades;

  let workspaceId = ctx.workspace.id;
  if (requestedWorkspaceId && requestedWorkspaceId !== workspaceId) {
    const allowed = ctx.workspaces.some((w) => w.id === requestedWorkspaceId);
    if (allowed) {
      workspaceId = requestedWorkspaceId;
    }
  }

  const clientId = process.env.DISCORD_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json(
      {
        inviteUrl: null,
        error: "Variável DISCORD_CLIENT_ID não configurada no servidor.",
      },
      { status: 200 }
    );
  }

  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin
  ).replace(/\/+$/, "");

  const signedState = signDiscordOAuthState({
    workspaceId,
    returnTo,
  });

  const inviteUrl = new URL("https://discord.com/oauth2/authorize");
  inviteUrl.searchParams.set("client_id", clientId);
  inviteUrl.searchParams.set("permissions", DISCORD_PERMISSIONS);
  inviteUrl.searchParams.set("scope", "bot applications.commands");
  inviteUrl.searchParams.set("response_type", "code");
  inviteUrl.searchParams.set("redirect_uri", `${appUrl}${ROUTES.discordCallback}`);
  inviteUrl.searchParams.set("state", signedState);

  return NextResponse.json({ inviteUrl: inviteUrl.toString() });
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

  const parsed = linkGuildSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.flatten().fieldErrors.guildId?.[0] ??
          "ID do servidor Discord inválido.",
      },
      { status: 400 }
    );
  }

  const role = await verifyWorkspaceRole(
    parsed.data.workspaceId,
    user.id,
    "admin"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Sem permissão neste workspace." },
      { status: 403 }
    );
  }

  const isCustomBot = Boolean(parsed.data.customBotToken);
  const botToken = parsed.data.customBotToken || process.env.DISCORD_BOT_TOKEN;
  if (!botToken) {
    return NextResponse.json(
      { error: "Variável DISCORD_BOT_TOKEN não configurada no servidor." },
      { status: 500 }
    );
  }

  let customBotMe: { id: string; username?: string; bot?: boolean } | null = null;
  if (isCustomBot) {
    const meRes = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bot ${botToken}` },
      cache: "no-store",
    });
    if (!meRes.ok) {
      return NextResponse.json(
        {
          error:
            "Token do bot próprio recusado pelo Discord. Confira o token na aba Bot do Developer Portal.",
        },
        { status: 400 }
      );
    }
    const meJson = (await meRes.json()) as {
      id: string;
      username?: string;
      bot?: boolean;
    };
    if (!meJson.bot) {
      return NextResponse.json(
        {
          error:
            "Use apenas tokens de Bot oficial do Discord. Tokens de contas pessoais são proibidos.",
        },
        { status: 400 }
      );
    }
    customBotMe = meJson;
  }

  const guildRes = await fetch(
    `https://discord.com/api/v10/guilds/${parsed.data.guildId}`,
    {
      headers: { Authorization: `Bot ${botToken}` },
      cache: "no-store",
    }
  );

  if (!guildRes.ok) {
    return NextResponse.json(
      {
        error:
          "O bot não está nesse servidor ou o ID está incorreto. Convide o bot primeiro usando o link oficial.",
      },
      { status: 400 }
    );
  }

  const guild = (await guildRes.json()) as {
    id: string;
    name: string;
    icon: string | null;
  };

  const iconUrl = guild.icon
    ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png`
    : null;

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("platform", "discord")
    .eq("external_id", guild.id)
    .maybeSingle();

  if (existing && existing.workspace_id !== parsed.data.workspaceId) {
    return NextResponse.json(
      { error: "Este servidor do Discord já está conectado a outro workspace." },
      { status: 409 }
    );
  }

  if (isCustomBot && customBotMe?.id) {
    const { data: otherWsBot } = await admin
      .from("communities")
      .select("id, workspace_id")
      .eq("platform", "discord")
      .eq("discord_bot_mode", "custom")
      .eq("bot_application_id", customBotMe.id)
      .neq("workspace_id", parsed.data.workspaceId)
      .limit(1)
      .maybeSingle();

    if (otherWsBot) {
      return NextResponse.json(
        {
          error:
            "Este bot próprio do Discord já está vinculado a outro workspace no Painefy.",
        },
        { status: 409 }
      );
    }
  }

  if (!existing) {
    const quota = await enforcePlanQuota(
      admin,
      parsed.data.workspaceId,
      "community"
    );
    if (!quota.allowed) {
      return NextResponse.json({ error: quota.error }, { status: 403 });
    }
  }

  const baseCommunityPayload = {
    workspace_id: parsed.data.workspaceId,
    platform: "discord" as const,
    external_id: guild.id,
    name: guild.name,
    icon_url: iconUrl,
    bot_status: "connecting" as const,
    ...(customBotMe?.username ? { bot_username: customBotMe.username } : {}),
  };

  let { data: community, error } = await admin
    .from("communities")
    .upsert(
      {
        ...baseCommunityPayload,
        discord_bot_mode: isCustomBot ? "custom" : "official",
        bot_application_id: customBotMe?.id ?? null,
      },
      { onConflict: "platform,external_id" }
    )
    .select("*")
    .single();

  if (error && /discord_bot_mode|bot_application_id/i.test(error.message)) {
    const fallback = await admin
      .from("communities")
      .upsert(baseCommunityPayload, { onConflict: "platform,external_id" })
      .select("*")
      .single();
    community = fallback.data;
    error = fallback.error;
  }

  if (error || !community) {
    return NextResponse.json(
      { error: "Erro ao salvar servidor do Discord." },
      { status: 500 }
    );
  }

  if (isCustomBot && parsed.data.customBotToken) {
    await saveCustomDiscordBotToken(
      admin,
      community.id,
      parsed.data.customBotToken
    );
  }

  // Sincroniza canais (texto, anúncio, fórum, threads ativas) e permissões do bot
  await syncDiscordChannelsAndHealthRest(
    admin,
    community.id,
    guild.id,
    botToken
  );

  try {
    await admin.from("bot_health_metrics").upsert(
      {
        community_id: community.id,
        workspace_id: parsed.data.workspaceId,
        platform: "discord",
        bot_mode: isCustomBot ? "custom" : "official",
        bot_name: customBotMe?.username ?? null,
        bot_application_id: customBotMe?.id ?? null,
        connection_status: "reconnecting",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "community_id" }
    );
  } catch {
    // Migration 0033 opcional antes da aplicação no ambiente
  }

  await recordAuditLog(admin, {
    workspaceId: parsed.data.workspaceId,
    actorId: user.id,
    actorType: "user",
    action: isCustomBot
      ? "community.discord_custom_bot_connected"
      : "community.discord_connected",
    targetType: "community",
    targetId: community.id,
    metadata: {
      guild_id: guild.id,
      discord_bot_mode: isCustomBot ? "custom" : "official",
    },
    ip: extractRequestIp(request),
  });

  await markWorkspaceOnboardingCompleted(admin, parsed.data.workspaceId);

  return NextResponse.json({ community }, { status: 201 });
}
