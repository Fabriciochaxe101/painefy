import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeDiscordPermissionsRequest } from "@/lib/discord/community-access";
import {
  captureDiscordPermissionSnapshot,
  discordBotFetch,
} from "@/lib/discord/permissions-api";
import {
  computeSnapshotDiff,
  type DiscordChannelPermData,
  type DiscordRoleData,
} from "@/lib/discord/permissions";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const paramsSchema = z.object({ id: z.string().uuid() });

const postSnapshotSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    label: z.string().trim().min(1).max(120).optional(),
  }),
  z.object({
    action: z.literal("compare"),
    snapshotId: z.string().uuid(),
    compareWithSnapshotId: z.string().uuid().optional().nullable(),
  }),
]);

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const raw = await context.params;
  const parsed = paramsSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const auth = await authorizeDiscordPermissionsRequest(
    parsed.data.id,
    "moderator"
  );
  if (!auth.ok) return auth.response;

  const { data: snapshots, error } = await auth.admin
    .from("discord_permission_snapshots")
    .select("id, label, trigger_type, summary, created_at")
    .eq("community_id", auth.community.id)
    .order("created_at", { ascending: false })
    .limit(30);

  if (error) {
    return NextResponse.json({ snapshots: [] });
  }

  return NextResponse.json({ snapshots: snapshots ?? [] });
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

  const parsed = postSnapshotSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
  }

  if (parsed.data.action === "create") {
    const label =
      parsed.data.label ||
      `Backup manual (${new Date().toLocaleString("pt-BR")})`;
    const created = await captureDiscordPermissionSnapshot(auth.admin, {
      workspaceId: auth.community.workspace_id,
      communityId: auth.community.id,
      guildId: auth.community.external_id,
      botToken: auth.botToken,
      label,
      triggerType: "manual",
      createdBy: auth.userId,
    });

    if (!created) {
      return NextResponse.json(
        { error: "Não foi possível capturar o snapshot do servidor Discord." },
        { status: 502 }
      );
    }

    await recordAuditLog(auth.admin, {
      workspaceId: auth.community.workspace_id,
      actorId: auth.userId,
      actorType: "user",
      action: "discord_snapshot.created",
      targetType: "community",
      targetId: auth.community.id,
      metadata: { snapshot_id: created.id, label },
      ip: extractRequestIp(request),
    });

    return NextResponse.json({ snapshotId: created.id }, { status: 201 });
  }

  const { data: snapA } = await auth.admin
    .from("discord_permission_snapshots")
    .select("*")
    .eq("id", parsed.data.snapshotId)
    .eq("community_id", auth.community.id)
    .maybeSingle();

  if (!snapA) {
    return NextResponse.json(
      { error: "Snapshot não encontrado." },
      { status: 404 }
    );
  }

  let targetRoles: DiscordRoleData[] = [];
  let targetChannels: DiscordChannelPermData[] = [];
  let targetLabel = "Estado atual ao vivo no Discord";

  if (parsed.data.compareWithSnapshotId) {
    const { data: snapB } = await auth.admin
      .from("discord_permission_snapshots")
      .select("*")
      .eq("id", parsed.data.compareWithSnapshotId)
      .eq("community_id", auth.community.id)
      .maybeSingle();
    if (!snapB) {
      return NextResponse.json(
        { error: "Segundo snapshot não encontrado." },
        { status: 404 }
      );
    }
    targetRoles = (snapB.roles_data ?? []) as DiscordRoleData[];
    targetChannels = (snapB.channels_data ?? []) as DiscordChannelPermData[];
    targetLabel = snapB.label as string;
  } else {
    const [rRes, cRes] = await Promise.all([
      discordBotFetch(
        `/guilds/${auth.community.external_id}/roles`,
        auth.botToken
      ),
      discordBotFetch(
        `/guilds/${auth.community.external_id}/channels`,
        auth.botToken
      ),
    ]);
    if (!rRes.ok || !cRes.ok) {
      return NextResponse.json(
        { error: "Não foi possível obter o estado ao vivo do Discord." },
        { status: 502 }
      );
    }
    targetRoles = (await rRes.json()) as DiscordRoleData[];
    targetChannels = (await cRes.json()) as DiscordChannelPermData[];
  }

  const diff = computeSnapshotDiff(
    (snapA.roles_data ?? []) as DiscordRoleData[],
    targetRoles,
    (snapA.channels_data ?? []) as DiscordChannelPermData[],
    targetChannels
  );

  return NextResponse.json({
    sourceLabel: snapA.label,
    targetLabel,
    diff,
  });
}
