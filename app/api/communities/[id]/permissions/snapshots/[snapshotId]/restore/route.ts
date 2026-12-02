import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeDiscordPermissionsRequest } from "@/lib/discord/community-access";
import {
  captureDiscordPermissionSnapshot,
  discordBotFetch,
} from "@/lib/discord/permissions-api";
import {
  computeSnapshotDiff,
  findDangerousPermissions,
  type DiscordChannelPermData,
  type DiscordRoleData,
} from "@/lib/discord/permissions";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const paramsSchema = z.object({
  id: z.string().uuid(),
  snapshotId: z.string().uuid(),
});

const restoreBodySchema = z.object({
  simulate: z.boolean().optional().default(true),
  queueApproval: z.boolean().optional().default(false),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; snapshotId: string }> }
) {
  const raw = await context.params;
  const parsedParams = paramsSchema.safeParse(raw);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Parâmetros inválidos." }, { status: 400 });
  }

  const auth = await authorizeDiscordPermissionsRequest(
    parsedParams.data.id,
    "admin"
  );
  if (!auth.ok) return auth.response;

  let json: unknown = {};
  try {
    json = await request.json();
  } catch {
    // corpo vazio usa defaults
  }
  const parsedBody = restoreBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const { data: snapshot } = await auth.admin
    .from("discord_permission_snapshots")
    .select("*")
    .eq("id", parsedParams.data.snapshotId)
    .eq("community_id", auth.community.id)
    .maybeSingle();

  if (!snapshot) {
    return NextResponse.json(
      { error: "Snapshot não encontrado." },
      { status: 404 }
    );
  }

  const meRes = await discordBotFetch("/users/@me", auth.botToken);
  if (!meRes.ok) {
    return NextResponse.json(
      { error: "Falha ao autenticar bot no Discord." },
      { status: 502 }
    );
  }
  const me = (await meRes.json()) as { id: string };

  const [guildRes, memberRes, rolesRes, channelsRes] = await Promise.all([
    discordBotFetch(`/guilds/${auth.community.external_id}`, auth.botToken),
    discordBotFetch(
      `/guilds/${auth.community.external_id}/members/${me.id}`,
      auth.botToken
    ),
    discordBotFetch(`/guilds/${auth.community.external_id}/roles`, auth.botToken),
    discordBotFetch(
      `/guilds/${auth.community.external_id}/channels`,
      auth.botToken
    ),
  ]);

  if (!guildRes.ok || !memberRes.ok || !rolesRes.ok || !channelsRes.ok) {
    return NextResponse.json(
      { error: "Não foi possível ler o estado ao vivo do servidor Discord." },
      { status: 502 }
    );
  }

  const guild = (await guildRes.json()) as { owner_id?: string };
  const member = (await memberRes.json()) as { roles?: string[] };
  const liveRoles = (await rolesRes.json()) as DiscordRoleData[];
  const liveChannels = (await channelsRes.json()) as DiscordChannelPermData[];

  const isOwner = guild.owner_id === me.id;
  const botSet = new Set([...(member.roles ?? []), auth.community.external_id]);
  let botHighest = 0;
  for (const r of liveRoles) {
    if (botSet.has(r.id) && r.position > botHighest) {
      botHighest = r.position;
    }
  }
  if (isOwner) botHighest = Number.MAX_SAFE_INTEGER;

  const snapRoles = (snapshot.roles_data ?? []) as DiscordRoleData[];
  const snapChannels = (snapshot.channels_data ?? []) as DiscordChannelPermData[];

  const diff = computeSnapshotDiff(
    snapRoles,
    liveRoles,
    snapChannels,
    liveChannels
  );

  const liveRoleMap = new Map(liveRoles.map((r) => [r.id, r]));
  const liveChanMap = new Map(liveChannels.map((c) => [c.id, c]));

  const compatibleChanges: string[] = [];
  const skippedItems: string[] = [];
  const dangerousWarnings: string[] = [];

  for (const sr of snapRoles) {
    const lr = liveRoleMap.get(sr.id);
    if (!lr) {
      skippedItems.push(
        `Cargo "${sr.name}" foi excluído no Discord (não é restaurado com o mesmo ID).`
      );
      continue;
    }
    if (lr.managed) {
      skippedItems.push(`Cargo gerenciado "${lr.name}" é controlado pelo Discord.`);
      continue;
    }
    if (
      lr.id !== auth.community.external_id &&
      !isOwner &&
      lr.position >= botHighest
    ) {
      skippedItems.push(
        `Cargo "${lr.name}" está acima ou na mesma posição do bot (não editável).`
      );
      continue;
    }

    const mod = diff.modifiedRoles.find((m) => m.id === sr.id);
    if (mod) {
      compatibleChanges.push(`Cargo "${sr.name}": ${mod.changes.join(", ")}`);
      const d = findDangerousPermissions(sr.permissions);
      if (d.length > 0 && lr.id === auth.community.external_id) {
        dangerousWarnings.push(
          `@everyone receberá permissões sensíveis: ${d.map((x) => x.label).join(", ")}`
        );
      }
    }
  }

  for (const sc of snapChannels) {
    const lc = liveChanMap.get(sc.id);
    if (!lc) {
      skippedItems.push(
        `Canal "${sc.name}" não existe mais no servidor (sobrescritas ignoradas).`
      );
      continue;
    }
    const mod = diff.modifiedChannels.find((m) => m.id === sc.id);
    if (mod?.overwritesChanged) {
      compatibleChanges.push(`Sobrescritas do canal #${sc.name}`);
    }
  }

  if (parsedBody.data.simulate) {
    return NextResponse.json({
      simulate: true,
      snapshotLabel: snapshot.label,
      compatibleChanges,
      skippedItems,
      dangerousWarnings,
      diff,
    });
  }

  if (parsedBody.data.queueApproval || dangerousWarnings.length > 0) {
    const { data: pending, error: pendErr } = await auth.admin
      .from("pending_actions")
      .insert({
        workspace_id: auth.community.workspace_id,
        tool_name: "discord_perm_change",
        params: {
          operation: "snapshot_restore",
          communityId: auth.community.id,
          guildId: auth.community.external_id,
          snapshotId: snapshot.id,
          snapshotLabel: snapshot.label,
        },
        summary: `Restaurar snapshot "${snapshot.label}" (${compatibleChanges.length} alteração(ões) compatível(is)).`,
        status: "pending",
      })
      .select("id")
      .single();

    if (pendErr || !pending) {
      return NextResponse.json(
        { error: "Falha ao enviar restauração para aprovação." },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        queuedForApproval: true,
        approvalId: pending.id,
        message:
          "Restauração enviada para Aprovações (/painel/aprovacoes) por envolver alterações críticas.",
      },
      { status: 202 }
    );
  }

  // Backup automático do estado atual antes de restaurar
  await captureDiscordPermissionSnapshot(auth.admin, {
    workspaceId: auth.community.workspace_id,
    communityId: auth.community.id,
    guildId: auth.community.external_id,
    botToken: auth.botToken,
    label: `Backup automático antes de restaurar "${snapshot.label}"`,
    triggerType: "restore_backup",
    createdBy: auth.userId,
  });

  let appliedCount = 0;
  const errors: string[] = [];

  for (const sr of snapRoles) {
    const lr = liveRoleMap.get(sr.id);
    if (!lr || lr.managed) continue;
    if (
      lr.id !== auth.community.external_id &&
      !isOwner &&
      lr.position >= botHighest
    ) {
      continue;
    }

    const mod = diff.modifiedRoles.find((m) => m.id === sr.id);
    if (!mod) continue;

    const rPatch = await discordBotFetch(
      `/guilds/${auth.community.external_id}/roles/${sr.id}`,
      auth.botToken,
      {
        method: "PATCH",
        body: JSON.stringify({
          name: sr.name,
          color: sr.color,
          permissions: sr.permissions,
          hoist: sr.hoist,
          mentionable: sr.mentionable,
        }),
      }
    );
    if (rPatch.ok) appliedCount += 1;
    else errors.push(`Cargo ${sr.name}: HTTP ${rPatch.status}`);
  }

  for (const sc of snapChannels) {
    const lc = liveChanMap.get(sc.id);
    if (!lc) continue;
    const mod = diff.modifiedChannels.find((m) => m.id === sc.id);
    if (!mod?.overwritesChanged) continue;

    const filteredOverwrites = (sc.permission_overwrites ?? []).filter((ow) =>
      ow.type === 0 ? liveRoleMap.has(ow.id) : true
    );

    const cPatch = await discordBotFetch(`/channels/${sc.id}`, auth.botToken, {
      method: "PATCH",
      body: JSON.stringify({ permission_overwrites: filteredOverwrites }),
    });
    if (cPatch.ok) appliedCount += 1;
    else errors.push(`Canal #${sc.name}: HTTP ${cPatch.status}`);
  }

  await recordAuditLog(auth.admin, {
    workspaceId: auth.community.workspace_id,
    actorId: auth.userId,
    actorType: "user",
    action: "discord_snapshot.restored",
    targetType: "community",
    targetId: auth.community.id,
    metadata: {
      snapshot_id: snapshot.id,
      snapshot_label: snapshot.label,
      applied_count: appliedCount,
      skipped_count: skippedItems.length,
      errors,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({
    ok: true,
    appliedCount,
    skippedItems,
    errors,
  });
}
