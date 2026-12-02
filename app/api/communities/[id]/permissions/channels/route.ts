import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeDiscordPermissionsRequest } from "@/lib/discord/community-access";
import {
  captureDiscordPermissionSnapshot,
  discordBotFetch,
} from "@/lib/discord/permissions-api";
import type { DiscordChannelPermData } from "@/lib/discord/permissions";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { formatPlatformError } from "@/lib/security/errors";

const paramsSchema = z.object({ id: z.string().uuid() });

const overwriteSchema = z.object({
  channelId: z.string().regex(/^\d{15,22}$/),
  targetId: z.string().regex(/^\d{15,22}$/),
  targetType: z.union([z.literal(0), z.literal(1)]),
  allow: z.string().regex(/^\d+$/),
  deny: z.string().regex(/^\d+$/),
});

const syncCategorySchema = z.object({
  action: z.literal("sync_category"),
  channelId: z.string().regex(/^\d{15,22}$/),
});

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const raw = await context.params;
  const parsedId = paramsSchema.safeParse(raw);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const auth = await authorizeDiscordPermissionsRequest(parsedId.data.id, "admin");
  if (!auth.ok) return auth.response;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = overwriteSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Sobrescrita inválida." },
      { status: 400 }
    );
  }

  await captureDiscordPermissionSnapshot(auth.admin, {
    workspaceId: auth.community.workspace_id,
    communityId: auth.community.id,
    guildId: auth.community.external_id,
    botToken: auth.botToken,
    label: `Antes de alterar sobrescrita do canal ${parsed.data.channelId}`,
    triggerType: "pre_change",
    createdBy: auth.userId,
  });

  const res = await discordBotFetch(
    `/channels/${parsed.data.channelId}/permissions/${parsed.data.targetId}`,
    auth.botToken,
    {
      method: "PUT",
      body: JSON.stringify({
        type: parsed.data.targetType,
        allow: parsed.data.allow,
        deny: parsed.data.deny,
      }),
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return NextResponse.json(
      { error: formatPlatformError("discord", errText || `HTTP ${res.status}`) },
      { status: res.status === 403 ? 403 : 400 }
    );
  }

  await recordAuditLog(auth.admin, {
    workspaceId: auth.community.workspace_id,
    actorId: auth.userId,
    actorType: "user",
    action: "discord_channel_overwrite.updated",
    targetType: "community",
    targetId: auth.community.id,
    metadata: {
      channel_id: parsed.data.channelId,
      target_id: parsed.data.targetId,
      target_type: parsed.data.targetType,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const raw = await context.params;
  const parsedId = paramsSchema.safeParse(raw);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const auth = await authorizeDiscordPermissionsRequest(parsedId.data.id, "admin");
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const channelId = searchParams.get("channelId");
  const targetId = searchParams.get("targetId");

  if (
    !channelId ||
    !/^\d{15,22}$/.test(channelId) ||
    !targetId ||
    !/^\d{15,22}$/.test(targetId)
  ) {
    return NextResponse.json({ error: "Parâmetros inválidos." }, { status: 400 });
  }

  await captureDiscordPermissionSnapshot(auth.admin, {
    workspaceId: auth.community.workspace_id,
    communityId: auth.community.id,
    guildId: auth.community.external_id,
    botToken: auth.botToken,
    label: `Antes de remover sobrescrita do canal ${channelId}`,
    triggerType: "pre_change",
    createdBy: auth.userId,
  });

  const res = await discordBotFetch(
    `/channels/${channelId}/permissions/${targetId}`,
    auth.botToken,
    { method: "DELETE" }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return NextResponse.json(
      { error: formatPlatformError("discord", errText || `HTTP ${res.status}`) },
      { status: res.status === 403 ? 403 : 400 }
    );
  }

  await recordAuditLog(auth.admin, {
    workspaceId: auth.community.workspace_id,
    actorId: auth.userId,
    actorType: "user",
    action: "discord_channel_overwrite.deleted",
    targetType: "community",
    targetId: auth.community.id,
    metadata: { channel_id: channelId, target_id: targetId },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const raw = await context.params;
  const parsedId = paramsSchema.safeParse(raw);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const auth = await authorizeDiscordPermissionsRequest(parsedId.data.id, "admin");
  if (!auth.ok) return auth.response;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = syncCategorySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
  }

  const channelsRes = await discordBotFetch(
    `/guilds/${auth.community.external_id}/channels`,
    auth.botToken
  );
  if (!channelsRes.ok) {
    return NextResponse.json(
      { error: "Não foi possível consultar canais do servidor." },
      { status: 502 }
    );
  }

  const allChannels = (await channelsRes.json()) as DiscordChannelPermData[];
  const child = allChannels.find((c) => c.id === parsed.data.channelId);
  if (!child || !child.parent_id) {
    return NextResponse.json(
      { error: "Este canal não pertence a nenhuma categoria." },
      { status: 400 }
    );
  }

  const category = allChannels.find(
    (c) => c.id === child.parent_id && c.type === 4
  );
  if (!category) {
    return NextResponse.json(
      { error: "Categoria pai não encontrada." },
      { status: 404 }
    );
  }

  await captureDiscordPermissionSnapshot(auth.admin, {
    workspaceId: auth.community.workspace_id,
    communityId: auth.community.id,
    guildId: auth.community.external_id,
    botToken: auth.botToken,
    label: `Antes de sincronizar #${child.name} com categoria ${category.name}`,
    triggerType: "pre_change",
    createdBy: auth.userId,
  });

  const patchRes = await discordBotFetch(
    `/channels/${child.id}`,
    auth.botToken,
    {
      method: "PATCH",
      body: JSON.stringify({
        permission_overwrites: category.permission_overwrites ?? [],
      }),
    }
  );

  if (!patchRes.ok) {
    const errText = await patchRes.text().catch(() => "");
    return NextResponse.json(
      { error: formatPlatformError("discord", errText || `HTTP ${patchRes.status}`) },
      { status: patchRes.status === 403 ? 403 : 400 }
    );
  }

  await recordAuditLog(auth.admin, {
    workspaceId: auth.community.workspace_id,
    actorId: auth.userId,
    actorType: "user",
    action: "discord_channel_overwrite.synced_category",
    targetType: "community",
    targetId: auth.community.id,
    metadata: {
      channel_id: child.id,
      channel_name: child.name,
      category_id: category.id,
      category_name: category.name,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}
