import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeDiscordPermissionsRequest } from "@/lib/discord/community-access";
import {
  captureDiscordPermissionSnapshot,
  discordBotFetch,
} from "@/lib/discord/permissions-api";
import {
  DISCORD_ADMIN_BIT,
  findDangerousPermissions,
  hasRawPermBit,
  type DiscordRoleData,
} from "@/lib/discord/permissions";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { formatPlatformError } from "@/lib/security/errors";

const paramsSchema = z.object({ id: z.string().uuid() });

const createRoleSchema = z.object({
  name: z.string().trim().min(1).max(100),
  color: z.number().int().min(0).max(0xffffff).optional().default(0),
  permissions: z.string().regex(/^\d+$/).optional().default("0"),
  hoist: z.boolean().optional().default(false),
  mentionable: z.boolean().optional().default(false),
  queueApproval: z.boolean().optional().default(false),
});

const patchRoleSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    roleId: z.string().regex(/^\d{15,22}$/),
    name: z.string().trim().min(1).max(100).optional(),
    color: z.number().int().min(0).max(0xffffff).optional(),
    permissions: z.string().regex(/^\d+$/).optional(),
    hoist: z.boolean().optional(),
    mentionable: z.boolean().optional(),
    queueApproval: z.boolean().optional().default(false),
  }),
  z.object({
    action: z.literal("reorder"),
    positions: z
      .array(
        z.object({
          id: z.string().regex(/^\d{15,22}$/),
          position: z.number().int().min(1),
        })
      )
      .min(1)
      .max(100),
  }),
]);

async function getBotHighestPosition(
  guildId: string,
  botToken: string
): Promise<{ botHighest: number; isOwner: boolean; roles: DiscordRoleData[] } | null> {
  const meRes = await discordBotFetch("/users/@me", botToken);
  if (!meRes.ok) return null;
  const me = (await meRes.json()) as { id: string };

  const [guildRes, memberRes, rolesRes] = await Promise.all([
    discordBotFetch(`/guilds/${guildId}`, botToken),
    discordBotFetch(`/guilds/${guildId}/members/${me.id}`, botToken),
    discordBotFetch(`/guilds/${guildId}/roles`, botToken),
  ]);
  if (!guildRes.ok || !memberRes.ok || !rolesRes.ok) return null;

  const guild = (await guildRes.json()) as { owner_id?: string };
  const member = (await memberRes.json()) as { roles?: string[] };
  const roles = (await rolesRes.json()) as DiscordRoleData[];
  const isOwner = guild.owner_id === me.id;
  if (isOwner) {
    return { botHighest: Number.MAX_SAFE_INTEGER, isOwner: true, roles };
  }

  const botSet = new Set([...(member.roles ?? []), guildId]);
  let botHighest = 0;
  for (const r of roles) {
    if (botSet.has(r.id) && r.position > botHighest) {
      botHighest = r.position;
    }
  }
  return { botHighest, isOwner: false, roles };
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

  const parsed = createRoleSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos para cargo." },
      { status: 400 }
    );
  }

  const hasAdmin = hasRawPermBit(parsed.data.permissions, DISCORD_ADMIN_BIT);
  if (hasAdmin || parsed.data.queueApproval) {
    const { data: pending, error: pendErr } = await auth.admin
      .from("pending_actions")
      .insert({
        workspace_id: auth.community.workspace_id,
        tool_name: "discord_perm_change",
        params: {
          operation: "role_create",
          communityId: auth.community.id,
          guildId: auth.community.external_id,
          payload: parsed.data,
        },
        summary: `Criar cargo "${parsed.data.name}" no Discord (${hasAdmin ? "com permissão Administrador" : "alto risco"}).`,
        status: "pending",
      })
      .select("id")
      .single();

    if (pendErr || !pending) {
      return NextResponse.json(
        { error: "Falha ao enviar operação para aprovação." },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        queuedForApproval: true,
        approvalId: pending.id,
        message:
          "Operação de alto risco enviada para Aprovações (/painel/aprovacoes) antes de aplicar no Discord.",
      },
      { status: 202 }
    );
  }

  await captureDiscordPermissionSnapshot(auth.admin, {
    workspaceId: auth.community.workspace_id,
    communityId: auth.community.id,
    guildId: auth.community.external_id,
    botToken: auth.botToken,
    label: `Antes de criar cargo "${parsed.data.name}"`,
    triggerType: "pre_change",
    createdBy: auth.userId,
  });

  const res = await discordBotFetch(
    `/guilds/${auth.community.external_id}/roles`,
    auth.botToken,
    {
      method: "POST",
      body: JSON.stringify({
        name: parsed.data.name,
        color: parsed.data.color,
        permissions: parsed.data.permissions,
        hoist: parsed.data.hoist,
        mentionable: parsed.data.mentionable,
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

  const roleCreated = (await res.json()) as DiscordRoleData;
  const dangerous = findDangerousPermissions(parsed.data.permissions);

  await recordAuditLog(auth.admin, {
    workspaceId: auth.community.workspace_id,
    actorId: auth.userId,
    actorType: "user",
    action: "discord_role.created",
    targetType: "community",
    targetId: auth.community.id,
    metadata: {
      role_id: roleCreated.id,
      role_name: roleCreated.name,
      dangerous_perms: dangerous.map((d) => d.key),
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ role: roleCreated }, { status: 201 });
}

export async function PATCH(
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

  const parsed = patchRoleSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const hierarchy = await getBotHighestPosition(
    auth.community.external_id,
    auth.botToken
  );
  if (!hierarchy) {
    return NextResponse.json(
      { error: "Não foi possível consultar a hierarquia do servidor no Discord." },
      { status: 502 }
    );
  }

  if (parsed.data.action === "update") {
    const updateData = parsed.data;
    const target = hierarchy.roles.find((r) => r.id === updateData.roleId);
    if (!target) {
      return NextResponse.json(
        { error: "Cargo não encontrado neste servidor." },
        { status: 404 }
      );
    }

    if (
      target.id !== auth.community.external_id &&
      !hierarchy.isOwner &&
      target.position >= hierarchy.botHighest
    ) {
      return NextResponse.json(
        {
          error: `Não é possível editar "${target.name}" porque ele está acima ou na mesma posição do cargo do bot.`,
        },
        { status: 403 }
      );
    }

    const grantsAdmin =
      parsed.data.permissions !== undefined &&
      hasRawPermBit(parsed.data.permissions, DISCORD_ADMIN_BIT) &&
      !hasRawPermBit(target.permissions, DISCORD_ADMIN_BIT);

    if (grantsAdmin || parsed.data.queueApproval) {
      const { data: pending, error: pendErr } = await auth.admin
        .from("pending_actions")
        .insert({
          workspace_id: auth.community.workspace_id,
          tool_name: "discord_perm_change",
          params: {
            operation: "role_update",
            communityId: auth.community.id,
            guildId: auth.community.external_id,
            roleId: target.id,
            roleName: target.name,
            payload: {
              name: parsed.data.name,
              color: parsed.data.color,
              permissions: parsed.data.permissions,
              hoist: parsed.data.hoist,
              mentionable: parsed.data.mentionable,
            },
          },
          summary: `Alterar cargo "${target.name}" no Discord${grantsAdmin ? " (concedendo Administrador)" : ""}.`,
          status: "pending",
        })
        .select("id")
        .single();

      if (pendErr || !pending) {
        return NextResponse.json(
          { error: "Falha ao enviar alteração para aprovação." },
          { status: 500 }
        );
      }

      return NextResponse.json(
        {
          queuedForApproval: true,
          approvalId: pending.id,
          message:
            "Alteração de alto risco enviada para Aprovações (/painel/aprovacoes).",
        },
        { status: 202 }
      );
    }

    await captureDiscordPermissionSnapshot(auth.admin, {
      workspaceId: auth.community.workspace_id,
      communityId: auth.community.id,
      guildId: auth.community.external_id,
      botToken: auth.botToken,
      label: `Antes de editar cargo "${target.name}"`,
      triggerType: "pre_change",
      createdBy: auth.userId,
    });

    const patchBody: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) patchBody.name = parsed.data.name;
    if (parsed.data.color !== undefined) patchBody.color = parsed.data.color;
    if (parsed.data.permissions !== undefined)
      patchBody.permissions = parsed.data.permissions;
    if (parsed.data.hoist !== undefined) patchBody.hoist = parsed.data.hoist;
    if (parsed.data.mentionable !== undefined)
      patchBody.mentionable = parsed.data.mentionable;

    const res = await discordBotFetch(
      `/guilds/${auth.community.external_id}/roles/${target.id}`,
      auth.botToken,
      { method: "PATCH", body: JSON.stringify(patchBody) }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return NextResponse.json(
        { error: formatPlatformError("discord", errText || `HTTP ${res.status}`) },
        { status: res.status === 403 ? 403 : 400 }
      );
    }

    const updatedRole = (await res.json()) as DiscordRoleData;
    await recordAuditLog(auth.admin, {
      workspaceId: auth.community.workspace_id,
      actorId: auth.userId,
      actorType: "user",
      action: "discord_role.updated",
      targetType: "community",
      targetId: auth.community.id,
      metadata: {
        role_id: updatedRole.id,
        role_name: updatedRole.name,
        fields: Object.keys(patchBody),
      },
      ip: extractRequestIp(request),
    });

    return NextResponse.json({ role: updatedRole });
  }

  // Reordenar cargos (respeitando estritamente a hierarquia do bot)
  for (const item of parsed.data.positions) {
    const r = hierarchy.roles.find((x) => x.id === item.id);
    if (!r) continue;
    if (
      !hierarchy.isOwner &&
      (r.position >= hierarchy.botHighest || item.position >= hierarchy.botHighest)
    ) {
      return NextResponse.json(
        {
          error: `Reordenação bloqueada: "${r.name}" ou a posição de destino (${item.position}) está igual ou acima do cargo do bot (${hierarchy.botHighest}).`,
        },
        { status: 403 }
      );
    }
  }

  await captureDiscordPermissionSnapshot(auth.admin, {
    workspaceId: auth.community.workspace_id,
    communityId: auth.community.id,
    guildId: auth.community.external_id,
    botToken: auth.botToken,
    label: "Antes de reorganizar hierarquia de cargos",
    triggerType: "pre_change",
    createdBy: auth.userId,
  });

  const res = await discordBotFetch(
    `/guilds/${auth.community.external_id}/roles`,
    auth.botToken,
    { method: "PATCH", body: JSON.stringify(parsed.data.positions) }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return NextResponse.json(
      { error: formatPlatformError("discord", errText || `HTTP ${res.status}`) },
      { status: res.status === 403 ? 403 : 400 }
    );
  }

  const updatedRoles = (await res.json()) as DiscordRoleData[];
  await recordAuditLog(auth.admin, {
    workspaceId: auth.community.workspace_id,
    actorId: auth.userId,
    actorType: "user",
    action: "discord_role.reordered",
    targetType: "community",
    targetId: auth.community.id,
    metadata: { count: parsed.data.positions.length },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ roles: updatedRoles });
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
  const roleId = searchParams.get("roleId");
  const queueApproval = searchParams.get("queueApproval") === "1";

  if (!roleId || !/^\d{15,22}$/.test(roleId)) {
    return NextResponse.json({ error: "ID de cargo inválido." }, { status: 400 });
  }

  if (roleId === auth.community.external_id) {
    return NextResponse.json(
      { error: "O cargo @everyone não pode ser excluído." },
      { status: 400 }
    );
  }

  const hierarchy = await getBotHighestPosition(
    auth.community.external_id,
    auth.botToken
  );
  const target = hierarchy?.roles.find((r) => r.id === roleId);
  if (!target) {
    return NextResponse.json({ error: "Cargo não encontrado." }, { status: 404 });
  }

  if (target.managed) {
    return NextResponse.json(
      { error: "Cargos gerenciados por integrações do Discord não podem ser excluídos manualmente." },
      { status: 400 }
    );
  }

  if (hierarchy && !hierarchy.isOwner && target.position >= hierarchy.botHighest) {
    return NextResponse.json(
      {
        error: `Não é possível excluir "${target.name}" porque está acima do cargo do bot.`,
      },
      { status: 403 }
    );
  }

  if (queueApproval) {
    const { data: pending, error: pendErr } = await auth.admin
      .from("pending_actions")
      .insert({
        workspace_id: auth.community.workspace_id,
        tool_name: "discord_perm_change",
        params: {
          operation: "role_delete",
          communityId: auth.community.id,
          guildId: auth.community.external_id,
          roleId: target.id,
          roleName: target.name,
        },
        summary: `Excluir cargo "${target.name}" do servidor Discord.`,
        status: "pending",
      })
      .select("id")
      .single();

    if (pendErr || !pending) {
      return NextResponse.json(
        { error: "Falha ao enviar exclusão para aprovação." },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        queuedForApproval: true,
        approvalId: pending.id,
        message: "Exclusão enviada para Aprovações (/painel/aprovacoes).",
      },
      { status: 202 }
    );
  }

  await captureDiscordPermissionSnapshot(auth.admin, {
    workspaceId: auth.community.workspace_id,
    communityId: auth.community.id,
    guildId: auth.community.external_id,
    botToken: auth.botToken,
    label: `Antes de excluir cargo "${target.name}"`,
    triggerType: "pre_change",
    createdBy: auth.userId,
  });

  const res = await discordBotFetch(
    `/guilds/${auth.community.external_id}/roles/${roleId}`,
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
    action: "discord_role.deleted",
    targetType: "community",
    targetId: auth.community.id,
    metadata: { role_id: roleId, role_name: target.name },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}
