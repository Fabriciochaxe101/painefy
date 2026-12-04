import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { executeSensitiveAction } from "@/lib/mcp/executor";
import { enqueueAndStartBlueprintRun } from "@/lib/server-builder/runner";
import { enforcePlanQuota } from "@/lib/billing/saas";
import { validateFlowDefinition } from "@/lib/flows/schema";
import { syncTelegramBotCommands } from "@/lib/adapters/telegram";
import { syncDiscordGuildSlashCommandsRest } from "@/lib/discord/commands";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { resolveDiscordBotTokenForCommunity } from "@/lib/discord/bot-token";
import {
  captureDiscordPermissionSnapshot,
  discordBotFetch,
} from "@/lib/discord/permissions-api";

const paramsSchema = z.object({ id: z.string().uuid() });
const decideSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  confirmTeamRoles: z.boolean().optional().default(false),
  confirmDestructive: z.boolean().optional().default(false),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = decideSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Decisão inválida." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: action } = await admin
    .from("pending_actions")
    .select("*")
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .eq("status", "pending")
    .maybeSingle();

  if (!action) {
    return NextResponse.json(
      { error: "Ação pendente não encontrada ou já decidida." },
      { status: 404 }
    );
  }

  if (action.tool_name === "apply_blueprint") {
    const canApply = await verifyWorkspacePermission(
      ctx.workspace.id,
      ctx.userId,
      "serverbuilder:apply"
    );
    if (!canApply) {
      return NextResponse.json(
        {
          error:
            "Apenas proprietários e administradores podem aprovar alterações de estrutura de servidor.",
        },
        { status: 403 }
      );
    }
  } else if (action.tool_name === "activate_flow") {
    const canManageFlows = await verifyWorkspacePermission(
      ctx.workspace.id,
      ctx.userId,
      "flows:manage"
    );
    if (!canManageFlows) {
      return NextResponse.json(
        {
          error:
            "Apenas proprietários e administradores podem aprovar ativação de fluxos.",
        },
        { status: 403 }
      );
    }
  } else {
    const role = await verifyWorkspaceRole(
      ctx.workspace.id,
      ctx.userId,
      "moderator"
    );
    if (!role) {
      return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
    }
  }

  if (parsed.data.decision === "reject") {
    const { data: updated } = await admin
      .from("pending_actions")
      .update({
        status: "rejected",
        decided_by: ctx.userId,
        decided_at: new Date().toISOString(),
        execution_result: { rejected: true },
      })
      .eq("id", action.id)
      .select("*")
      .single();

    if (action.tool_name === "apply_blueprint") {
      const bpId = (action.params as { blueprint_id?: string } | null)?.blueprint_id;
      if (bpId) {
        await admin
          .from("server_blueprints")
          .update({ status: "rascunho", updated_at: new Date().toISOString() })
          .eq("id", bpId)
          .eq("workspace_id", ctx.workspace.id);
      }
    }

    return NextResponse.json({ action: updated });
  }

  try {
    let result: Record<string, unknown>;

    if (action.tool_name === "apply_blueprint") {
      const params = (action.params ?? {}) as {
        blueprint_id?: string;
        requires_team_confirmation?: boolean;
        requires_destructive_confirmation?: boolean;
      };
      if (!params.blueprint_id) {
        throw new Error("Parâmetro blueprint_id ausente na ação pendente.");
      }

      const runRes = await enqueueAndStartBlueprintRun(admin, {
        workspaceId: ctx.workspace.id,
        blueprintId: params.blueprint_id,
        userId: ctx.userId,
        confirmTeamRoles:
          parsed.data.confirmTeamRoles || !params.requires_team_confirmation,
        confirmDestructive: parsed.data.confirmDestructive,
        idempotencyKey: `pending_${action.id}`,
        pendingActionId: action.id,
        ip: extractRequestIp(request),
      });

      result = {
        blueprint_id: params.blueprint_id,
        run_id: (runRes.run as { id?: string }).id ?? null,
        status: (runRes.run as { status?: string }).status ?? "pendente",
      };
    } else if (action.tool_name === "activate_flow") {
      const params = (action.params ?? {}) as {
        flow_id?: string;
        restore_version?: boolean;
        target_versao?: number;
      };
      if (!params.flow_id) {
        throw new Error("Parâmetro flow_id ausente na ação pendente.");
      }

      const [{ data: flow }, { data: settings }] = await Promise.all([
        admin
          .from("flows")
          .select("*")
          .eq("id", params.flow_id)
          .eq("workspace_id", ctx.workspace.id)
          .maybeSingle(),
        admin
          .from("workspace_flow_settings")
          .select("dominios_permitidos")
          .eq("workspace_id", ctx.workspace.id)
          .maybeSingle(),
      ]);

      if (!flow) {
        throw new Error("Fluxo proposto não encontrado neste workspace.");
      }

      if (flow.status !== "ativo") {
        const quota = await enforcePlanQuota(
          admin,
          ctx.workspace.id,
          "flow_active"
        );
        if (!quota.allowed) {
          const err = new Error(quota.error) as Error & { statusCode?: number };
          err.statusCode = 402;
          throw err;
        }
      }

      let sourceDef: {
        nome?: string;
        descricao?: string;
        gatilho?: unknown;
        passos?: unknown;
        config?: unknown;
      } = {
        nome: flow.nome,
        descricao: flow.descricao,
        gatilho: flow.gatilho,
        passos: flow.passos,
        config: flow.config,
      };
      let nextVersao = Number(flow.versao ?? 1);

      if (params.restore_version && params.target_versao) {
        const { data: verRow } = await admin
          .from("flow_versions")
          .select("definicao, versao")
          .eq("flow_id", flow.id)
          .eq("versao", params.target_versao)
          .maybeSingle();
        if (!verRow?.definicao) {
          throw new Error(
            `Versão v${params.target_versao} não encontrada para restauração.`
          );
        }
        sourceDef = verRow.definicao as typeof sourceDef;
        nextVersao = Math.max(Number(flow.versao ?? 1) + 1, params.target_versao);
      }

      const validation = validateFlowDefinition(
        {
          nome: sourceDef.nome ?? flow.nome,
          descricao: sourceDef.descricao ?? flow.descricao,
          gatilho: sourceDef.gatilho ?? flow.gatilho,
          passos: sourceDef.passos,
          config: sourceDef.config,
        },
        {
          allowedDomains:
            (settings?.dominios_permitidos as string[] | undefined) ?? [],
        }
      );

      if (!validation.valid || !validation.definition) {
        const err = new Error(
          validation.errors[0] ?? "Fluxo inválido para ativação."
        ) as Error & { statusCode?: number };
        err.statusCode = 422;
        throw err;
      }

      const versao = nextVersao;
      const publishedDef = {
        nome: validation.definition.nome ?? flow.nome,
        descricao: validation.definition.descricao,
        gatilho: validation.definition.gatilho,
        passos: validation.definition.passos,
        config: validation.definition.config,
      };
      const { error: verUpsertErr } = await admin.from("flow_versions").upsert(
        {
          flow_id: flow.id,
          workspace_id: ctx.workspace.id,
          versao,
          definicao: publishedDef,
          criado_por: ctx.userId,
        },
        { onConflict: "flow_id,versao" }
      );
      if (verUpsertErr) {
        throw new Error(`Erro ao publicar versão do fluxo: ${verUpsertErr.message}`);
      }

      await admin
        .from("flows")
        .update({
          nome: publishedDef.nome,
          descricao: publishedDef.descricao,
          gatilho: publishedDef.gatilho,
          passos: publishedDef.passos,
          config: publishedDef.config,
          status: "ativo",
          versao,
          updated_at: new Date().toISOString(),
        })
        .eq("id", flow.id);

      // Sincroniza comandos nativos '/' caso o fluxo seja disparado por comando
      const triggerObj = (validation.definition.gatilho ?? {}) as { tipo?: string };
      if (triggerObj.tipo === "comando") {
        let syncQ = admin
          .from("communities")
          .select("id, platform")
          .eq("workspace_id", ctx.workspace.id);
        if (flow.community_id) {
          syncQ = syncQ.eq("id", flow.community_id);
        }
        const { data: targetComms } = await syncQ;
        for (const c of targetComms ?? []) {
          if (c.platform === "telegram") {
            void syncTelegramBotCommands(admin, c.id).catch(() => undefined);
          } else if (c.platform === "discord") {
            void syncDiscordGuildSlashCommandsRest(
              admin,
              c.id,
              ctx.workspace.id
            ).catch(() => undefined);
          }
        }
      }

      await recordAuditLog(admin, {
        workspaceId: ctx.workspace.id,
        actorId: ctx.userId,
        actorType: "user",
        action: "flow.activated_approval",
        targetType: "flow",
        targetId: flow.id,
        metadata: { pending_action_id: action.id, versao },
        ip: extractRequestIp(request),
      });

      result = {
        flow_id: flow.id,
        versao,
        status: "ativo",
      };
    } else if (action.tool_name === "discord_perm_change") {
      const canManage = await verifyWorkspaceRole(
        ctx.workspace.id,
        ctx.userId,
        "admin"
      );
      if (!canManage) {
        const err = new Error(
          "Apenas administradores e proprietários podem aprovar alterações de permissões Discord."
        ) as Error & { statusCode?: number };
        err.statusCode = 403;
        throw err;
      }

      const p = (action.params ?? {}) as {
        operation?: string;
        communityId?: string;
        guildId?: string;
        roleId?: string;
        snapshotId?: string;
        payload?: Record<string, unknown>;
      };

      if (!p.communityId || !p.guildId) {
        throw new Error("Parâmetros de comunidade ausentes na aprovação.");
      }

      const resolved = await resolveDiscordBotTokenForCommunity(
        admin,
        p.communityId
      );
      if (!resolved) {
        throw new Error("Token do bot Discord indisponível para execução.");
      }

      await captureDiscordPermissionSnapshot(admin, {
        workspaceId: ctx.workspace.id,
        communityId: p.communityId,
        guildId: p.guildId,
        botToken: resolved.token,
        label: `Antes da aprovação (${p.operation ?? "discord_perm_change"})`,
        triggerType: "pre_change",
        createdBy: ctx.userId,
      });

      if (p.operation === "role_create" && p.payload) {
        const res = await discordBotFetch(
          `/guilds/${p.guildId}/roles`,
          resolved.token,
          { method: "POST", body: JSON.stringify(p.payload) }
        );
        if (!res.ok) throw new Error(`Discord recusou criação (${res.status}).`);
        const created = await res.json();
        result = { operation: "role_create", role: created };
      } else if (p.operation === "role_update" && p.roleId && p.payload) {
        const res = await discordBotFetch(
          `/guilds/${p.guildId}/roles/${p.roleId}`,
          resolved.token,
          { method: "PATCH", body: JSON.stringify(p.payload) }
        );
        if (!res.ok) throw new Error(`Discord recusou edição (${res.status}).`);
        const updatedRole = await res.json();
        result = { operation: "role_update", role: updatedRole };
      } else if (p.operation === "role_delete" && p.roleId) {
        const res = await discordBotFetch(
          `/guilds/${p.guildId}/roles/${p.roleId}`,
          resolved.token,
          { method: "DELETE" }
        );
        if (!res.ok) throw new Error(`Discord recusou exclusão (${res.status}).`);
        result = { operation: "role_delete", roleId: p.roleId };
      } else if (p.operation === "snapshot_restore" && p.snapshotId) {
        const { data: snap } = await admin
          .from("discord_permission_snapshots")
          .select("roles_data")
          .eq("id", p.snapshotId)
          .eq("community_id", p.communityId)
          .maybeSingle();
        const snapRoles = (snap?.roles_data ?? []) as Array<{
          id: string;
          name: string;
          color: number;
          permissions: string;
          hoist?: boolean;
          mentionable?: boolean;
          managed?: boolean;
        }>;
        let restored = 0;
        for (const sr of snapRoles) {
          if (sr.managed) continue;
          const rRes = await discordBotFetch(
            `/guilds/${p.guildId}/roles/${sr.id}`,
            resolved.token,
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
          if (rRes.ok) restored += 1;
        }
        result = { operation: "snapshot_restore", restoredRoles: restored };
      } else {
        throw new Error("Operação de permissão Discord não reconhecida.");
      }

      await recordAuditLog(admin, {
        workspaceId: ctx.workspace.id,
        actorId: ctx.userId,
        actorType: "user",
        action: `discord_perm_change.${p.operation ?? "approved"}`,
        targetType: "community",
        targetId: p.communityId,
        metadata: { pending_action_id: action.id, result },
        ip: extractRequestIp(request),
      });
    } else {
      result = await executeSensitiveAction(
        admin,
        ctx.workspace.id,
        action.tool_name,
        (action.params ?? {}) as Record<string, unknown>,
        ctx.userId
      );
    }

    const { data: updated } = await admin
      .from("pending_actions")
      .update({
        status: "approved",
        decided_by: ctx.userId,
        decided_at: new Date().toISOString(),
        execution_result: result,
      })
      .eq("id", action.id)
      .select("*")
      .single();

    return NextResponse.json({ action: updated, result });
  } catch (err) {
    const statusCode =
      err instanceof Error && "statusCode" in err
        ? Number((err as Error & { statusCode?: number }).statusCode ?? 500)
        : 500;
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erro ao executar ação aprovada.",
      },
      { status: statusCode }
    );
  }
}
