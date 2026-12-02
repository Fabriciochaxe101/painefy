import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyWorkspacePermission } from "@/lib/workspaces/server";
import { getTelegramBotForCommunity } from "@/lib/adapters/telegram";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { reportError } from "@/lib/observability/sentry";

const paramsSchema = z.object({ id: z.string().uuid() });

async function removeCommunityStoragePrefix(
  admin: ReturnType<typeof createAdminClient>,
  bucket: string,
  prefix: string
) {
  try {
    const { data: files } = await admin.storage
      .from(bucket)
      .list(prefix, { limit: 1000 });
    if (!files || files.length === 0) return;

    const paths: string[] = [];
    for (const item of files) {
      if (item.id) {
        paths.push(`${prefix}/${item.name}`);
      } else {
        // Subpasta (ex.: messageId)
        const { data: nested } = await admin.storage
          .from(bucket)
          .list(`${prefix}/${item.name}`, { limit: 500 });
        for (const child of nested ?? []) {
          if (child.name) {
            paths.push(`${prefix}/${item.name}/${child.name}`);
          }
        }
      }
    }

    if (paths.length > 0) {
      await admin.storage.from(bucket).remove(paths);
    }
  } catch (err) {
    console.warn(`[Storage Cleanup][${bucket}]`, err);
  }
}

export async function DELETE(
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
    .select("id, workspace_id, platform, external_id, name")
    .eq("id", parsed.data.id)
    .maybeSingle();

  if (!community) {
    return NextResponse.json(
      { error: "Comunidade não encontrada." },
      { status: 404 }
    );
  }

  const role = await verifyWorkspacePermission(
    community.workspace_id,
    user.id,
    "communities:manage"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem remover comunidades." },
      { status: 403 }
    );
  }

  const url = new URL(request.url);
  const body = (await request.json().catch(() => ({}))) as {
    leaveDiscordGuild?: boolean;
  };
  const leaveDiscordGuild =
    Boolean(body?.leaveDiscordGuild) ||
    url.searchParams.get("leaveDiscordGuild") === "true";

  // 1. Telegram: remove webhook com drop_pending_updates=true; em falha, registra erro e segue
  if (community.platform === "telegram") {
    try {
      const bot = await getTelegramBotForCommunity(admin, community.id);
      await bot.api.deleteWebhook({ drop_pending_updates: true });
    } catch (err) {
      await reportError(
        {
          source: "web",
          workspaceId: community.workspace_id,
          communityId: community.id,
          message: "Falha ao chamar deleteWebhook ao remover comunidade Telegram",
          error: err,
        },
        admin
      );
    }
  }

  // 2. Discord: se o usuário marcou "Também remover o bot do servidor", sai da guild via REST
  if (community.platform === "discord" && leaveDiscordGuild) {
    const { resolveDiscordBotTokenForCommunity } = await import(
      "@/lib/discord/bot-token"
    );
    const resolvedBot = await resolveDiscordBotTokenForCommunity(
      admin,
      community.id,
      community.workspace_id
    );
    const botToken = resolvedBot?.token;
    if (botToken) {
      try {
        const leaveRes = await fetch(
          `https://discord.com/api/v10/users/@me/guilds/${community.external_id}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bot ${botToken}` },
          }
        );
        if (!leaveRes.ok && leaveRes.status !== 404) {
          throw new Error(`HTTP ${leaveRes.status}`);
        }
      } catch (err) {
        await reportError(
          {
            source: "web",
            workspaceId: community.workspace_id,
            communityId: community.id,
            message: "Falha ao sair do servidor Discord durante remoção",
            error: err,
          },
          admin
        );
      }
    }
  }

  // 3. Limpa arquivos de mídia da comunidade nos buckets do Storage
  const storagePrefix = `${community.workspace_id}/${community.id}`;
  await Promise.all([
    removeCommunityStoragePrefix(admin, "community-media", storagePrefix),
    removeCommunityStoragePrefix(admin, "message-media", storagePrefix),
  ]);

  const { error } = await admin
    .from("communities")
    .delete()
    .eq("id", community.id);

  if (error) {
    return NextResponse.json(
      { error: "Erro ao desconectar comunidade." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: community.workspace_id,
    actorId: user.id,
    actorType: "user",
    action: "community.deleted",
    targetType: "community",
    targetId: community.id,
    metadata: {
      name: community.name,
      platform: community.platform,
      leave_discord_guild: leaveDiscordGuild,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}
