import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyWorkspaceRole } from "@/lib/workspaces/server";
import {
  getTelegramBotForCommunity,
  inspectTelegramCommunityHealth,
  syncTelegramBotCommands,
  TELEGRAM_ALLOWED_UPDATES,
} from "@/lib/adapters/telegram";
import { syncDiscordChannelsAndHealthRest } from "@/lib/adapters/discord-health";
import { rotateTelegramWebhookSecret } from "@/lib/adapters/telegram-webhook";
import { resolveDiscordBotTokenForCommunity } from "@/lib/discord/bot-token";

const paramsSchema = z.object({ id: z.string().uuid() });

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: community } = await admin
    .from("communities")
    .select("*")
    .eq("id", parsed.data.id)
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
    "admin"
  );
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  if (community.platform === "telegram") {
    try {
      const bot = await getTelegramBotForCommunity(admin, community.id);
      await bot.api.getMe();

      const appUrl = (
        process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin
      ).replace(/\/+$/, "");
      const webhookUrl = `${appUrl}/api/telegram/${community.id}`;

      if (!webhookUrl.startsWith("https://")) {
        await admin
          .from("communities")
          .update({ bot_status: "offline" })
          .eq("id", community.id);
        return NextResponse.json({
          bot_status: "offline",
          warning:
            "Bot validado, mas a URL pública precisa ser HTTPS para registrar o webhook.",
        });
      }

      await rotateTelegramWebhookSecret({
        botApi: bot.api,
        admin: admin as never,
        communityId: community.id,
        webhookUrl,
        allowedUpdates: TELEGRAM_ALLOWED_UPDATES,
      });

      const health = await inspectTelegramCommunityHealth(admin, community.id);
      await syncTelegramBotCommands(admin, community.id).catch(() => undefined);

      return NextResponse.json({
        bot_status: health.bot_status,
        health_issues: health.health_issues,
        channelCount: health.channelCount,
        diagnosticMessage: health.diagnosticMessage,
      });
    } catch (err) {
      await admin
        .from("communities")
        .update({ bot_status: "error" })
        .eq("id", community.id);
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Falha ao reconectar bot do Telegram.",
        },
        { status: 400 }
      );
    }
  }

  // Discord: valida acesso ao servidor, ressincroniza canais (texto, anúncio, fórum e threads ativas) e permissões
  const resolvedToken = await resolveDiscordBotTokenForCommunity(
    admin,
    community.id
  );
  const botToken = resolvedToken?.token;
  if (!botToken) {
    return NextResponse.json(
      {
        error:
          "Token do bot Discord não encontrado (DISCORD_BOT_TOKEN ou token próprio).",
      },
      { status: 500 }
    );
  }

  const guildRes = await fetch(
    `https://discord.com/api/v10/guilds/${community.external_id}`,
    {
      headers: { Authorization: `Bot ${botToken}` },
      cache: "no-store",
    }
  );

  if (!guildRes.ok) {
    await admin
      .from("communities")
      .update({ bot_status: "error" })
      .eq("id", community.id);
    return NextResponse.json(
      {
        error:
          "O bot não está presente neste servidor ou perdeu acesso. Use o botão de convite do Discord.",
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

  const { healthIssues } = await syncDiscordChannelsAndHealthRest(
    admin,
    community.id,
    guild.id,
    botToken
  );

  await admin
    .from("communities")
    .update({
      name: guild.name,
      icon_url: iconUrl,
      health_issues: healthIssues,
      ...(community.bot_status !== "online" ? { bot_status: "connecting" } : {}),
    })
    .eq("id", community.id);

  const { count: channelCount } = await admin
    .from("channels")
    .select("id", { count: "exact", head: true })
    .eq("community_id", community.id);

  return NextResponse.json({
    bot_status: community.bot_status,
    channelCount: channelCount ?? 0,
    health_issues: healthIssues,
  });
}
