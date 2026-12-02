import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { ApiKeyContext, ApiKeyScope } from "@/lib/api/auth";
import { syncTelegramBotCommands } from "@/lib/adapters/telegram";
import { fetchDiscordGuildSnapshot } from "@/lib/server-builder/engine";
import { fetchTelegramChatSnapshot } from "@/lib/server-builder/telegram-engine";
import { BLUEPRINT_PRESETS, PRESET_DEFINITIONS } from "@/lib/server-builder/presets";
import {
  BLUEPRINT_LIMITS,
  getBlueprintV1JsonSchema,
} from "@/lib/server-builder/schema";
import { inspectAndSimulateForCommunity } from "@/lib/server-builder/runner";
import {
  ALLOWED_FLOW_STEP_ACTIONS,
  FLOW_LIMITS,
  PERGUNTAR_SUBTYPES,
  getFlowDefinitionJsonSchema,
  validateFlowDefinition,
} from "@/lib/flows/schema";
import { recordAuditLog } from "@/lib/audit";
import { ROUTES } from "@/lib/routes";
import { executeSensitiveAction } from "./executor";

function jsonResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: message }),
      },
    ],
  };
}

async function logAudit(
  admin: SupabaseClient,
  ctx: ApiKeyContext,
  toolName: string,
  params: Record<string, unknown>,
  status: "success" | "pending_approval" | "error",
  resultSummary: string
) {
  await admin.from("mcp_audit_logs").insert({
    workspace_id: ctx.workspaceId,
    api_key_id: ctx.apiKeyId,
    tool_name: toolName,
    params,
    status,
    result_summary: resultSummary.slice(0, 400),
  });
}

function hasScope(ctx: ApiKeyContext, scope: ApiKeyScope): boolean {
  return ctx.scopes.includes(scope);
}

export function createCommunityMcpServer(
  admin: SupabaseClient,
  ctx: ApiKeyContext
): McpServer {
  const server = new McpServer({
    name: "painefy-mcp",
    version: "1.0.0",
  });

  async function withAudit<T extends Record<string, unknown>>(
    toolName: string,
    requiredScope: ApiKeyScope,
    params: T,
    handler: () => Promise<Record<string, unknown>>
  ) {
    if (!hasScope(ctx, requiredScope)) {
      const msg = `Permissão insuficiente. Escopo necessário: ${requiredScope}.`;
      await logAudit(admin, ctx, toolName, params, "error", msg);
      return errorResult(msg);
    }

    try {
      const result = await handler();
      const status =
        result.status === "pending_approval" ? "pending_approval" : "success";
      await logAudit(
        admin,
        ctx,
        toolName,
        params,
        status,
        typeof result.summary === "string" ? result.summary : "OK"
      );
      return jsonResult(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro interno na tool.";
      await logAudit(admin, ctx, toolName, params, "error", msg);
      return errorResult(msg);
    }
  }

  // 1. list_communities
  server.registerTool(
    "list_communities",
    {
      description: "Lista servidores Discord e grupos Telegram conectados no workspace.",
      inputSchema: {},
    },
    async () =>
      withAudit("list_communities", "messages:read", {}, async () => {
        const { data } = await admin
          .from("communities")
          .select("id, platform, external_id, name, bot_status, created_at")
          .eq("workspace_id", ctx.workspaceId)
          .order("created_at", { ascending: true });
        return { communities: data ?? [] };
      })
  );

  // 2. list_channels
  server.registerTool(
    "list_channels",
    {
      description: "Lista os canais disponíveis de uma comunidade ou de todo o workspace.",
      inputSchema: {
        community_id: z.string().uuid().optional(),
      },
    },
    async (args) =>
      withAudit("list_channels", "messages:read", args, async () => {
        let query = admin
          .from("channels")
          .select("id, community_id, external_id, name, type, communities!inner(workspace_id, name, platform)")
          .eq("communities.workspace_id", ctx.workspaceId)
          .limit(100);
        if (args.community_id) {
          query = query.eq("community_id", args.community_id);
        }
        const { data } = await query;
        return { channels: data ?? [] };
      })
  );

  // 3. get_messages
  server.registerTool(
    "get_messages",
    {
      description: "Lê as últimas mensagens de um canal específico.",
      inputSchema: {
        channel_id: z.string().uuid(),
        limit: z.number().int().min(1).max(100).default(30),
      },
    },
    async (args) =>
      withAudit("get_messages", "messages:read", args, async () => {
        const { data } = await admin
          .from("messages")
          .select(
            "id, channel_id, content, direction, created_at, deleted_at, identities(username, people(id, display_name)), communities!inner(workspace_id)"
          )
          .eq("channel_id", args.channel_id)
          .eq("communities.workspace_id", ctx.workspaceId)
          .order("created_at", { ascending: false })
          .limit(args.limit ?? 30);
        return { messages: (data ?? []).reverse() };
      })
  );

  // 4. search_messages
  server.registerTool(
    "search_messages",
    {
      description: "Busca mensagens por texto no histórico do workspace.",
      inputSchema: {
        query: z.string().trim().min(1),
        community_id: z.string().uuid().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      },
    },
    async (args) =>
      withAudit("search_messages", "messages:read", args, async () => {
        let q = admin
          .from("messages")
          .select(
            "id, community_id, channel_id, content, direction, created_at, channels(name), communities!inner(workspace_id, name)"
          )
          .eq("communities.workspace_id", ctx.workspaceId)
          .ilike("content", `%${args.query}%`)
          .order("created_at", { ascending: false })
          .limit(args.limit ?? 20);
        if (args.community_id) {
          q = q.eq("community_id", args.community_id);
        }
        const { data } = await q;
        return { messages: data ?? [] };
      })
  );

  // 5. send_message (pendente se chave não for trusted)
  server.registerTool(
    "send_message",
    {
      description:
        "Envia mensagem em um canal. Sem flag trusted na API key, cria aprovação pendente em /aprovacoes.",
      inputSchema: {
        channel_id: z.string().uuid(),
        content: z.string().trim().min(1).max(4000),
      },
    },
    async (args) =>
      withAudit("send_message", "messages:write", args, async () => {
        if (!ctx.trusted) {
          const { data: pending } = await admin
            .from("pending_actions")
            .insert({
              workspace_id: ctx.workspaceId,
              api_key_id: ctx.apiKeyId,
              tool_name: "send_message",
              params: args,
              summary: `Enviar mensagem no canal ${args.channel_id}: "${args.content.slice(0, 80)}"`,
              status: "pending",
            })
            .select("id")
            .single();

          return {
            status: "pending_approval",
            pending_action_id: pending?.id ?? null,
            summary:
              "Ação aguardando aprovação manual em /aprovacoes (chave sem permissão trusted).",
          };
        }

        const exec = await executeSensitiveAction(
          admin,
          ctx.workspaceId,
          "send_message",
          args
        );
        return {
          status: "executed",
          summary: "Mensagem enviada para entrega.",
          ...exec,
        };
      })
  );

  // 6. list_members
  server.registerTool(
    "list_members",
    {
      description: "Lista ou busca membros do workspace por nome ou tag.",
      inputSchema: {
        search: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(30),
      },
    },
    async (args) =>
      withAudit("list_members", "members:read", args, async () => {
        let q = admin
          .from("people")
          .select("id, display_name, tags, notes, created_at, identities(id, platform, username, community_id)")
          .eq("workspace_id", ctx.workspaceId)
          .order("created_at", { ascending: false })
          .limit(args.limit ?? 30);
        if (args.search?.trim()) {
          q = q.ilike("display_name", `%${args.search.trim()}%`);
        }
        const { data } = await q;
        return { members: data ?? [] };
      })
  );

  // 7. get_member
  server.registerTool(
    "get_member",
    {
      description: "Obtém o perfil completo de um membro e suas identidades conectadas.",
      inputSchema: {
        member_id: z.string().uuid(),
      },
    },
    async (args) =>
      withAudit("get_member", "members:read", args, async () => {
        const { data: member } = await admin
          .from("people")
          .select("*, identities(*, communities(name, platform))")
          .eq("id", args.member_id)
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();
        if (!member) throw new Error("Membro não encontrado.");
        return { member };
      })
  );

  // 8. mute_member (pendente se chave não for trusted)
  server.registerTool(
    "mute_member",
    {
      description:
        "Silencia (timeout/restrito) um membro. Sem flag trusted na chave, cria aprovação pendente.",
      inputSchema: {
        member_id: z.string().uuid(),
        community_id: z.string().uuid().optional(),
        duration_minutes: z.number().int().min(1).max(1440).default(10),
        reason: z.string().optional(),
      },
    },
    async (args) =>
      withAudit("mute_member", "members:moderate", args, async () => {
        if (!ctx.trusted) {
          const { data: pending } = await admin
            .from("pending_actions")
            .insert({
              workspace_id: ctx.workspaceId,
              api_key_id: ctx.apiKeyId,
              tool_name: "mute_member",
              params: args,
              summary: `Silenciar membro ${args.member_id} por ${args.duration_minutes ?? 10} min (${args.reason ?? "sem motivo"})`,
              status: "pending",
            })
            .select("id")
            .single();

          return {
            status: "pending_approval",
            pending_action_id: pending?.id ?? null,
            summary: "Silenciamento aguardando aprovação em /aprovacoes.",
          };
        }

        const exec = await executeSensitiveAction(
          admin,
          ctx.workspaceId,
          "mute_member",
          args
        );
        return { status: "executed", summary: "Membro silenciado.", ...exec };
      })
  );

  // 9. ban_member (SEMPRE requer aprovação humana)
  server.registerTool(
    "ban_member",
    {
      description:
        "Solicita banimento de um membro. Ação destrutiva: SEMPRE cria aprovação pendente para um humano confirmar.",
      inputSchema: {
        member_id: z.string().uuid(),
        community_id: z.string().uuid().optional(),
        reason: z.string().optional(),
      },
    },
    async (args) =>
      withAudit("ban_member", "members:moderate", args, async () => {
        const { data: pending } = await admin
          .from("pending_actions")
          .insert({
            workspace_id: ctx.workspaceId,
            api_key_id: ctx.apiKeyId,
            tool_name: "ban_member",
            params: args,
            summary: `Banir membro ${args.member_id} (${args.reason ?? "sem motivo informado"})`,
            status: "pending",
          })
          .select("id")
          .single();

        return {
          status: "pending_approval",
          pending_action_id: pending?.id ?? null,
          summary:
            "Banimento criado como ação pendente; aprove no painel /aprovacoes para executar.",
        };
      })
  );

  // 10. delete_message (SEMPRE requer aprovação humana)
  server.registerTool(
    "delete_message",
    {
      description:
        "Solicita exclusão de uma mensagem. Ação destrutiva: SEMPRE cria aprovação pendente.",
      inputSchema: {
        message_id: z.string().uuid(),
        reason: z.string().optional(),
      },
    },
    async (args) =>
      withAudit("delete_message", "members:moderate", args, async () => {
        const { data: pending } = await admin
          .from("pending_actions")
          .insert({
            workspace_id: ctx.workspaceId,
            api_key_id: ctx.apiKeyId,
            tool_name: "delete_message",
            params: args,
            summary: `Apagar mensagem ${args.message_id} (${args.reason ?? "solicitado via MCP"})`,
            status: "pending",
          })
          .select("id")
          .single();

        return {
          status: "pending_approval",
          pending_action_id: pending?.id ?? null,
          summary: "Exclusão aguardando confirmação em /aprovacoes.",
        };
      })
  );

  // 11. list_commands
  server.registerTool(
    "list_commands",
    {
      description: "Lista os comandos automáticos configurados no workspace.",
      inputSchema: {
        community_id: z.string().uuid().optional(),
      },
    },
    async (args) =>
      withAudit("list_commands", "commands:write", args, async () => {
        let q = admin
          .from("commands")
          .select("id, community_id, trigger, response_text, platform_scope, enabled, uses_count, communities!inner(workspace_id)")
          .eq("communities.workspace_id", ctx.workspaceId);
        if (args.community_id) {
          q = q.eq("community_id", args.community_id);
        }
        const { data } = await q;
        return { commands: data ?? [] };
      })
  );

  // 12. upsert_command
  server.registerTool(
    "upsert_command",
    {
      description: "Cria ou atualiza um comando automático (!gatilho) em uma comunidade.",
      inputSchema: {
        id: z.string().uuid().optional(),
        community_id: z.string().uuid(),
        trigger: z.string().trim().min(1).max(60),
        response_text: z.string().trim().min(1).max(1900),
        platform_scope: z.enum(["all", "discord", "telegram"]).default("all"),
        enabled: z.boolean().default(true),
      },
    },
    async (args) =>
      withAudit("upsert_command", "commands:write", args, async () => {
        const { data: comm } = await admin
          .from("communities")
          .select("id, platform")
          .eq("id", args.community_id)
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();

        if (!comm) throw new Error("Comunidade não pertence ao workspace.");

        if (args.id) {
          const { data: updated, error } = await admin
            .from("commands")
            .update({
              trigger: args.trigger,
              response_text: args.response_text,
              platform_scope: args.platform_scope,
              enabled: args.enabled,
            })
            .eq("id", args.id)
            .eq("community_id", args.community_id)
            .select("*")
            .single();
          if (error) throw new Error(error.message);
          if (comm.platform === "telegram") {
            void syncTelegramBotCommands(admin, comm.id).catch(() => undefined);
          }
          return { command: updated };
        }

        const { data: created, error } = await admin
          .from("commands")
          .insert({
            community_id: args.community_id,
            trigger: args.trigger,
            response_text: args.response_text,
            platform_scope: args.platform_scope,
            enabled: args.enabled,
          })
          .select("*")
          .single();
        if (error) throw new Error(error.message);
        if (comm.platform === "telegram") {
          void syncTelegramBotCommands(admin, comm.id).catch(() => undefined);
        }
        return { command: created };
      })
  );

  // 13. get_stats
  server.registerTool(
    "get_stats",
    {
      description: "Retorna métricas gerais do workspace (comunidades, membros, mensagens 24h/7d).",
      inputSchema: {},
    },
    async () =>
      withAudit("get_stats", "stats:read", {}, async () => {
        const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
        const { data: comms } = await admin
          .from("communities")
          .select("id")
          .eq("workspace_id", ctx.workspaceId);
        const commIds = (comms ?? []).map((c) => c.id);

        const [{ count: peopleCount }, msgRes] =
          await Promise.all([
            admin
              .from("people")
              .select("id", { count: "exact", head: true })
              .eq("workspace_id", ctx.workspaceId),
            commIds.length > 0
              ? admin
                  .from("messages")
                  .select("id", { count: "exact", head: true })
                  .in("community_id", commIds)
                  .gte("created_at", since24h)
              : Promise.resolve({ count: 0 }),
          ]);

        return {
          communities: commIds.length,
          members: peopleCount ?? 0,
          messages_24h: msgRes.count ?? 0,
        };
      })
  );

  // 14. get_summary
  server.registerTool(
    "get_summary",
    {
      description: "Retorna os resumos recentes gerados pela IA do workspace.",
      inputSchema: {
        period: z.enum(["daily", "weekly"]).optional(),
      },
    },
    async (args) =>
      withAudit("get_summary", "stats:read", args, async () => {
        let q = admin
          .from("summaries")
          .select("id, period, content, messages_count, created_at")
          .eq("workspace_id", ctx.workspaceId)
          .order("created_at", { ascending: false })
          .limit(5);
        if (args.period) {
          q = q.eq("period", args.period);
        }
        const { data } = await q;
        return { summaries: data ?? [] };
      })
  );

  // 15. inspect_server_structure (somente metadados sanitizados, nunca mensagens)
  server.registerTool(
    "inspect_server_structure",
    {
      description:
        "Inspeciona a estrutura atual (cargos, categorias, canais/tópicos, limites e permissões do bot) de uma comunidade Discord ou Telegram. Nunca retorna mensagens de membros.",
      inputSchema: {
        community_id: z.string().uuid(),
      },
    },
    async (args) =>
      withAudit("inspect_server_structure", "messages:read", args, async () => {
        const { data: comm } = await admin
          .from("communities")
          .select("id, name, platform, external_id, bot_status")
          .eq("id", args.community_id)
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();

        if (!comm) {
          throw new Error("Comunidade não encontrada neste workspace.");
        }

        if (comm.platform === "discord") {
          const { resolveDiscordBotForCommunity } = await import(
            "@/lib/discord/bot-token"
          );
          const resolvedBot = await resolveDiscordBotForCommunity(
            admin,
            comm.id,
            ctx.workspaceId
          );
          if (!resolvedBot.ok) {
            throw new Error(resolvedBot.error);
          }
          const snap = await fetchDiscordGuildSnapshot(
            comm.external_id,
            resolvedBot.token
          );
          return {
            platform: "discord",
            community_id: comm.id,
            structure: snap,
          };
        }

        if (comm.platform === "telegram") {
          const snap = await fetchTelegramChatSnapshot(
            admin,
            comm.id,
            comm.external_id
          );
          return {
            platform: "telegram",
            community_id: comm.id,
            structure: snap,
          };
        }

        throw new Error("Plataforma não suportada pelo Montador.");
      })
  );

  // 16. get_blueprint_schema
  server.registerTool(
    "get_blueprint_schema",
    {
      description:
        "Retorna o JSON Schema Blueprint v1, presets de permissões válidos e limites máximos de canais/cargos/categorias.",
      inputSchema: {},
    },
    async () =>
      withAudit("get_blueprint_schema", "messages:read", {}, async () => {
        return {
          version: "1",
          limits: BLUEPRINT_LIMITS,
          presets: BLUEPRINT_PRESETS.map((id) => ({
            id,
            label: PRESET_DEFINITIONS[id].label,
            description: PRESET_DEFINITIONS[id].description,
            requires_team_confirmation: PRESET_DEFINITIONS[id].isTeam,
          })),
          schema: getBlueprintV1JsonSchema(),
        };
      })
  );

  // 17. simulate_blueprint
  server.registerTool(
    "simulate_blueprint",
    {
      description:
        "Valida e simula o diff de um Blueprint v1 contra o estado atual da comunidade sem salvar nem aplicar alterações.",
      inputSchema: {
        community_id: z.string().uuid(),
        blueprint: z.record(z.unknown()),
      },
    },
    async (args) =>
      withAudit("simulate_blueprint", "serverbuilder:write", args, async () => {
        const { data: comm } = await admin
          .from("communities")
          .select("id, name, platform, external_id")
          .eq("id", args.community_id)
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();

        if (!comm) {
          throw new Error("Comunidade não encontrada neste workspace.");
        }

        const validation = await inspectAndSimulateForCommunity(
          admin,
          comm,
          args.blueprint
        );
        return {
          valid: validation.valid,
          errors: validation.errors,
          warnings: validation.warnings,
          requires_team_confirmation: validation.requiresTeamConfirmation,
          requires_destructive_confirmation:
            validation.requiresDestructiveConfirmation,
          hash: validation.hash,
          simulation: validation.simulation,
        };
      })
  );

  // 18. propose_blueprint (SEMPRE requer aprovação humana no painel)
  server.registerTool(
    "propose_blueprint",
    {
      description:
        "Propõe um Blueprint v1 validado e simulado para aprovação humana no painel (nunca aplica alterações diretamente, mesmo para chaves trusted).",
      inputSchema: {
        community_id: z.string().uuid(),
        titulo: z.string().trim().min(2).max(140).optional(),
        blueprint: z.record(z.unknown()),
      },
    },
    async (args) =>
      withAudit("propose_blueprint", "serverbuilder:write", args, async () => {
        const { data: comm } = await admin
          .from("communities")
          .select("id, name, platform, external_id")
          .eq("id", args.community_id)
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();

        if (!comm) {
          throw new Error("Comunidade não encontrada neste workspace.");
        }

        const validation = await inspectAndSimulateForCommunity(
          admin,
          comm,
          args.blueprint
        );

        if (
          !validation.valid ||
          !validation.blueprint ||
          !validation.hash ||
          !validation.simulation
        ) {
          throw new Error(
            validation.errors[0] ?? "Blueprint inválido na simulação."
          );
        }

        const titulo =
          args.titulo ||
          validation.blueprint.titulo ||
          `Proposta MCP · ${comm.name}`;

        const { data: blueprintRow, error: bpErr } = await admin
          .from("server_blueprints")
          .insert({
            workspace_id: ctx.workspaceId,
            community_id: comm.id,
            titulo,
            origem: "mcp",
            blueprint: validation.blueprint,
            hash: validation.hash,
            status: "aguardando_aprovacao",
            tipo_autor: "mcp",
          })
          .select("id, titulo, hash, status")
          .single();

        if (bpErr || !blueprintRow) {
          throw new Error("Falha ao salvar proposta de blueprint.");
        }

        const counts = validation.simulation.counts;
        const summaryText = `Proposta de montagem em ${comm.name} (${comm.platform}): ${counts.create} criações, ${counts.update} configurações, ${counts.skip} mantidos${counts.destructive > 0 ? `, ${counts.destructive} destrutivas` : ""}.`;

        const { data: pendingAction, error: paErr } = await admin
          .from("pending_actions")
          .insert({
            workspace_id: ctx.workspaceId,
            api_key_id: ctx.apiKeyId,
            tool_name: "apply_blueprint",
            params: {
              blueprint_id: blueprintRow.id,
              community_id: comm.id,
              community_name: comm.name,
              platform: comm.platform,
              titulo: blueprintRow.titulo,
              hash: blueprintRow.hash,
              requires_team_confirmation: validation.requiresTeamConfirmation,
              requires_destructive_confirmation:
                validation.requiresDestructiveConfirmation,
              counts,
            },
            summary: summaryText,
            status: "pending",
          })
          .select("id")
          .single();

        if (paErr || !pendingAction) {
          throw new Error("Falha ao enfileirar aprovação pendente.");
        }

        await recordAuditLog(admin, {
          workspaceId: ctx.workspaceId,
          actorType: "system",
          action: "server_builder.proposed_mcp",
          targetType: "server_blueprint",
          targetId: blueprintRow.id,
          metadata: {
            api_key_id: ctx.apiKeyId,
            pending_action_id: pendingAction.id,
            hash: blueprintRow.hash,
          },
        });

        return {
          status: "pending_approval",
          blueprint_id: blueprintRow.id,
          pending_action_id: pendingAction.id,
          approval_path: `${ROUTES.servidor}?blueprint=${blueprintRow.id}`,
          approvals_queue_path: ROUTES.aprovacoes,
          summary: summaryText,
          requires_team_confirmation: validation.requiresTeamConfirmation,
          requires_destructive_confirmation:
            validation.requiresDestructiveConfirmation,
          counts,
        };
      })
  );

  // 19. get_blueprint_status
  server.registerTool(
    "get_blueprint_status",
    {
      description:
        "Consulta o status de aprovação e o progresso da execução de um Blueprint proposto.",
      inputSchema: {
        blueprint_id: z.string().uuid(),
      },
    },
    async (args) =>
      withAudit("get_blueprint_status", "messages:read", args, async () => {
        const [{ data: bp }, { data: runs }] = await Promise.all([
          admin
            .from("server_blueprints")
            .select("id, community_id, titulo, origem, hash, status, created_at, updated_at")
            .eq("id", args.blueprint_id)
            .eq("workspace_id", ctx.workspaceId)
            .maybeSingle(),
          admin
            .from("blueprint_runs")
            .select("id, status, progresso, total_itens, concluidos, erro, created_at, finalizado_em")
            .eq("blueprint_id", args.blueprint_id)
            .eq("workspace_id", ctx.workspaceId)
            .order("created_at", { ascending: false })
            .limit(3),
        ]);

        if (!bp) throw new Error("Blueprint não encontrado neste workspace.");
        return { blueprint: bp, runs: runs ?? [] };
      })
  );

  // 20. get_flow_schema
  server.registerTool(
    "get_flow_schema",
    {
      description:
        "Retorna o JSON Schema oficial para Fluxos de Conversa (etapas, ações permitidas, subtipos de pergunta e limites de segurança).",
      inputSchema: {},
    },
    async () =>
      withAudit("get_flow_schema", "messages:read", {}, async () => ({
        schema: getFlowDefinitionJsonSchema(),
        allowed_actions: ALLOWED_FLOW_STEP_ACTIONS,
        question_subtypes: PERGUNTAR_SUBTYPES,
        limits: FLOW_LIMITS,
        safety_notes: [
          "Nunca inclua campos para número de cartão, CVV ou validade.",
          "Fluxos propostos sempre são salvos como rascunho e exigem aprovação humana antes de ficarem ativos.",
        ],
      }))
  );

  // 21. list_flows
  server.registerTool(
    "list_flows",
    {
      description:
        "Lista os fluxos de conversa existentes do workspace (metadados e status, sem dados pessoais de sessões).",
      inputSchema: {
        status: z.enum(["rascunho", "ativo", "pausado"]).optional(),
      },
    },
    async (args) =>
      withAudit("list_flows", "messages:read", args, async () => {
        let query = admin
          .from("flows")
          .select("id, community_id, nome, descricao, status, gatilho, versao, created_at, updated_at")
          .eq("workspace_id", ctx.workspaceId)
          .order("updated_at", { ascending: false })
          .limit(50);

        if (args.status) {
          query = query.eq("status", args.status);
        }

        const { data, error } = await query;
        if (error) throw new Error("Erro ao listar fluxos.");
        return { flows: data ?? [] };
      })
  );

  // 22. propose_flow
  server.registerTool(
    "propose_flow",
    {
      description:
        "Valida e propõe um novo Fluxo de Conversa em rascunho. Nunca ativa diretamente: cria uma aprovação humana em /painel/aprovacoes.",
      inputSchema: {
        nome: z.string().trim().min(2).max(120),
        descricao: z.string().trim().max(400).optional(),
        community_id: z.string().uuid().optional(),
        flow: z.record(z.unknown()),
      },
    },
    async (args) =>
      withAudit("propose_flow", "flows:write", args, async () => {
        if (args.community_id) {
          const { data: comm } = await admin
            .from("communities")
            .select("id")
            .eq("id", args.community_id)
            .eq("workspace_id", ctx.workspaceId)
            .maybeSingle();
          if (!comm) {
            throw new Error("Comunidade não pertence a este workspace.");
          }
        }

        const { data: settings } = await admin
          .from("workspace_flow_settings")
          .select("dominios_permitidos, aviso_privacidade_padrao")
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();

        const validation = validateFlowDefinition(
          {
            ...args.flow,
            nome: args.nome,
            descricao: args.descricao ?? (args.flow.descricao as string | undefined) ?? "",
          },
          {
            allowedDomains:
              (settings?.dominios_permitidos as string[] | undefined) ?? [],
          }
        );

        if (!validation.valid || !validation.definition) {
          throw new Error(
            validation.errors[0] ?? "Definição de fluxo inválida."
          );
        }

        const { data: created, error } = await admin
          .from("flows")
          .insert({
            workspace_id: ctx.workspaceId,
            community_id: args.community_id ?? null,
            nome: validation.definition.nome ?? args.nome,
            descricao: validation.definition.descricao,
            status: "rascunho",
            gatilho: validation.definition.gatilho,
            passos: validation.definition.passos,
            config: {
              ...validation.definition.config,
              aviso_privacidade:
                validation.definition.config.aviso_privacidade ||
                settings?.aviso_privacidade_padrao,
            },
            versao: 1,
          })
          .select("id, nome, status, versao")
          .single();

        if (error || !created) {
          throw new Error("Não foi possível salvar o rascunho do fluxo.");
        }

        const summary = `Ativar fluxo proposto via MCP "${created.nome}" (${validation.definition.passos.length} passos)`;
        const { data: pendingAction } = await admin
          .from("pending_actions")
          .insert({
            workspace_id: ctx.workspaceId,
            api_key_id: ctx.apiKeyId,
            tool_name: "activate_flow",
            params: { flow_id: created.id, versao: 1 },
            summary,
            status: "pending",
          })
          .select("id")
          .single();

        await recordAuditLog(admin, {
          workspaceId: ctx.workspaceId,
          actorType: "system",
          action: "flow.proposed_mcp",
          targetType: "flow",
          targetId: created.id,
          metadata: {
            api_key_id: ctx.apiKeyId,
            pending_action_id: pendingAction?.id ?? null,
          },
        });

        return {
          status: "pending_approval",
          flow_id: created.id,
          flow_status: created.status,
          pending_action_id: pendingAction?.id ?? null,
          editor_path: ROUTES.fluxos,
          approvals_queue_path: ROUTES.aprovacoes,
          warnings: validation.warnings,
          summary,
        };
      })
  );

  return server;
}
