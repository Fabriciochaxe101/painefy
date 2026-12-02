import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  markWorkspaceOnboardingCompleted,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { verifyDiscordOAuthState } from "@/lib/discord/state";
import { syncDiscordChannelsAndHealthRest } from "@/lib/adapters/discord-health";
import { enforcePlanQuota } from "@/lib/billing/saas";
import { ROUTES } from "@/lib/routes";

const guildIdSchema = z.string().regex(/^\d{15,22}$/);

function buildRedirectUrl(
  origin: string,
  targetPath: string,
  params: Record<string, string>
): string {
  const url = new URL(targetPath, origin);
  for (const [key, val] of Object.entries(params)) {
    url.searchParams.set(key, val);
  }
  return url.toString();
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const oauthError = searchParams.get("error");
  const verifiedState = verifyDiscordOAuthState(searchParams.get("state"));

  const fallbackTarget = verifiedState?.returnTo || ROUTES.comunidades;

  // Caso o usuário cancele o convite no Discord (access_denied)
  if (oauthError) {
    const code =
      oauthError === "access_denied"
        ? "discord_cancelado"
        : "discord_callback_invalido";
    return NextResponse.redirect(
      buildRedirectUrl(origin, fallbackTarget, { erro: code })
    );
  }

  const parsedGuild = guildIdSchema.safeParse(searchParams.get("guild_id"));
  if (!parsedGuild.success || !verifiedState) {
    return NextResponse.redirect(
      buildRedirectUrl(origin, fallbackTarget, {
        erro: "discord_callback_invalido",
      })
    );
  }

  const { workspaceId, returnTo } = verifiedState;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(`${origin}${ROUTES.login}`);
  }

  const role = await verifyWorkspaceRole(workspaceId, user.id, "admin");
  if (!role) {
    return NextResponse.redirect(
      buildRedirectUrl(origin, returnTo, { erro: "sem_permissao" })
    );
  }

  const botToken = process.env.DISCORD_BOT_TOKEN;
  if (!botToken) {
    return NextResponse.redirect(
      buildRedirectUrl(origin, returnTo, { erro: "bot_token_ausente" })
    );
  }

  const guildRes = await fetch(
    `https://discord.com/api/v10/guilds/${parsedGuild.data}`,
    {
      headers: { Authorization: `Bot ${botToken}` },
      cache: "no-store",
    }
  );

  if (!guildRes.ok) {
    return NextResponse.redirect(
      buildRedirectUrl(origin, returnTo, {
        erro: "discord_servidor_nao_encontrado",
      })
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
  const [{ data: existing }, { data: wsRow }, { count: existingCount }] =
    await Promise.all([
      admin
        .from("communities")
        .select("id, workspace_id")
        .eq("platform", "discord")
        .eq("external_id", guild.id)
        .maybeSingle(),
      admin
        .from("workspaces")
        .select("onboarding_completed_at")
        .eq("id", workspaceId)
        .maybeSingle(),
      admin
        .from("communities")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId),
    ]);

  if (existing && existing.workspace_id !== workspaceId) {
    return NextResponse.redirect(
      buildRedirectUrl(origin, returnTo, { erro: "servidor_em_outro_workspace" })
    );
  }

  if (!existing) {
    const quota = await enforcePlanQuota(admin, workspaceId, "community");
    if (!quota.allowed) {
      return NextResponse.redirect(
        buildRedirectUrl(origin, ROUTES.comunidades, {
          erro: "limite_plano",
        })
      );
    }
  }

  const wasAlreadyOnboarded =
    Boolean(wsRow?.onboarding_completed_at) || (existingCount ?? 0) > 0;

  const { data: community } = await admin
    .from("communities")
    .upsert(
      {
        workspace_id: workspaceId,
        platform: "discord",
        external_id: guild.id,
        name: guild.name,
        icon_url: iconUrl,
        bot_status: "connecting",
      },
      { onConflict: "platform,external_id" }
    )
    .select("id")
    .single();

  if (community) {
    await syncDiscordChannelsAndHealthRest(
      admin,
      community.id,
      guild.id,
      botToken
    );

    await markWorkspaceOnboardingCompleted(admin, workspaceId);
  }

  // Se o workspace já tinha comunidade ou onboarding concluído, ou veio do painel:
  // volta para /painel/comunidades?conectado=discord; se era primeiro uso no onboarding, volta para /onboarding?passo=2
  const finalTarget =
    wasAlreadyOnboarded || returnTo !== ROUTES.onboarding
      ? ROUTES.comunidades
      : ROUTES.onboarding;

  const redirectParams: Record<string, string> =
    finalTarget === ROUTES.onboarding
      ? { passo: "2", conectado: "discord" }
      : { conectado: "discord" };

  return NextResponse.redirect(
    buildRedirectUrl(origin, finalTarget, redirectParams)
  );
}
