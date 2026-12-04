import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { ApiKeyContext, ApiKeyScope } from "@/lib/api/auth";
import { syncTelegramBotCommands } from "@/lib/adapters/telegram";
import { syncDiscordGuildSlashCommandsRest } from "@/lib/discord/commands";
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
  simulateFlowExecution,
  validateFlowDefinition,
} from "@/lib/flows/schema";
import {
  commandComponentsConfigSchema,
  commandEmbedConfigSchema,
  getCommandJsonSchema,
  normalizeRichCommandInput,
} from "@/lib/commands/schema";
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

const BOT_STATUS_EXPLANATIONS: Record<string, string> = {
  online:
    "Bot conectado em tempo real no Gateway/Webhook e pronto para receber eventos e executar comandos.",
  connecting:
    "Gateway em tempo real em reconexão ou worker pausado. Operações via API REST (envio no Inbox, inspect_server_structure e aprovação de blueprints) continuam funcionando normalmente se o token e as permissões do bot estiverem válidos.",
  offline:
    "Bot desconectado no worker ou sem eventos recentes. Verifique /status, /painel/comunidades ou reconecte o token/webhook.",
  error:
    "Falha de autenticação ou configuração do bot (verifique o token e as permissões em /painel/comunidades).",
};

function explainBotStatus(status: string | null | undefined): string {
  return (
    BOT_STATUS_EXPLANATIONS[status ?? ""] ??
    "Status indefinido; consulte /painel/comunidades e /status."
  );
}

const PLATFORM_REQUIREMENTS_GUIDE = {
  docs_url: "/docs/ia#permissoes",
  bot_status_guide: BOT_STATUS_EXPLANATIONS,
  discord: {
    where_to_enable_in_discord:
      "Dentro do aplicativo do Discord (não no Painefy): clique no nome do servidor → Configurações do Servidor → Cargos → selecione o cargo do bot → aba Permissões → ative as chaves abaixo → Salvar alterações. Depois arraste o cargo do bot para cima dos cargos comuns na lista.",
    painefy_visual_checker_path: "/painel/comunidades/[id]/permissoes",
    discord_sections: {
      permissoes_gerais_do_servidor: [
        {
          key: "VIEW_CHANNEL",
          name: "Ver canais",
          bit: "1024",
          required_for: "Listar canais e ler eventos do servidor.",
        },
        {
          key: "MANAGE_CHANNELS",
          name: "Gerenciar canais",
          bit: "16",
          required_for:
            "Criar, editar, organizar ou excluir categorias e canais no Montador de Servidor / propose_blueprint e Tickets.",
        },
        {
          key: "MANAGE_ROLES",
          name: "Gerenciar cargos",
          bit: "268435456",
          required_for:
            "Criar cargos no Montador/MCP, configurar permissões em canais (overwrites) e atribuir/remover cargos em automações. O cargo do bot precisa estar ACIMA dos cargos gerenciados.",
        },
        {
          key: "VIEW_AUDIT_LOG",
          name: "Ver o registro de auditoria",
          bit: "128",
          required_for: "Opcional: consultar auditoria de eventos do servidor no módulo Permissões & Segurança.",
        },
        {
          key: "MANAGE_GUILD",
          name: "Gerenciar servidor",
          bit: "32",
          required_for:
            "Alterar nível de verificação e canal do sistema em configurações de Blueprint.",
        },
      ],
      permissoes_da_assinatura: [
        {
          key: "CREATE_INSTANT_INVITE",
          name: "Criar convite",
          bit: "1",
          required_for: "Diagnóstico completo de saúde do bot.",
        },
        {
          key: "KICK_MEMBERS",
          name: "Expulsar, aprovar e rejeitar membros",
          bit: "2",
          required_for: "Ação kick_member via Painel/MCP/Automações.",
        },
        {
          key: "BAN_MEMBERS",
          name: "Banir membros",
          bit: "4",
          required_for: "Ações ban_member e unban_member.",
        },
        {
          key: "MODERATE_MEMBERS",
          name: "Membros de castigo",
          bit: "1099511627776",
          required_for: "Ação mute_member (castigo/timeout temporário).",
        },
      ],
      permissoes_de_canal_de_texto: [
        {
          key: "SEND_MESSAGES",
          name: "Enviar mensagens e criar postagens",
          bit: "2048",
          required_for: "Responder pelo Inbox, executar comandos e publicar regras/boas-vindas.",
        },
        {
          key: "SEND_MESSAGES_IN_THREADS",
          name: "Enviar mensagens em tópicos e postagens",
          bit: "274877906944",
          required_for: "Responder em tópicos e canais de fórum.",
        },
        {
          key: "EMBED_LINKS",
          name: "Inserir links",
          bit: "16384",
          required_for: "Enviar mensagens formatadas com embeds.",
        },
        {
          key: "MANAGE_MESSAGES",
          name: "Gerenciar mensagens",
          bit: "8192",
          required_for: "Apagar mensagens via Inbox, automações anti-spam/anti-link ou MCP.",
        },
        {
          key: "READ_MESSAGE_HISTORY",
          name: "Ver histórico de mensagens",
          bit: "65536",
          required_for: "Sincronizar histórico e leitura pela IA/MCP.",
        },
      ],
    },
    forbidden_for_ai_blueprints: [
      "Permissões avançadas → Administrador (8) nunca é gerada nem exigida em blueprints propostos por IA.",
    ],
    how_to_grant_in_discord:
      "No aplicativo do Discord: clique no nome do servidor → Configurações do Servidor → Cargos → selecione o cargo do bot → aba Permissões → ative as permissões pendentes (ou reconvide o bot em Painel → Comunidades → Adicionar Discord). Depois, arraste o cargo do bot para cima dos cargos que ele vai gerenciar.",
  },
  telegram: {
    painefy_visual_checker_path: "/painel/comunidades/[id]/permissoes",
    where_to_enable_in_telegram:
      "1) No chat @BotFather envie /setprivacy → escolha o bot → Disable (e se já estava no grupo, remova e readicione). 2) No grupo do Telegram: nome do grupo → Editar (lápis) → Administradores → Adicionar Administrador → @bot e ative as chaves.",
    botfather_requirements: [
      "No @BotFather envie /setprivacy → escolha o bot → selecione Disable (obrigatório para ler mensagens em grupos; após alterar, remova e readicione o bot no grupo).",
      "Para habilitar tópicos (equivalente a canais): no grupo do Telegram → Editar (lápis) → Tópicos → Ativar (bots não conseguem ligar o modo Fórum nem criar um grupo novo do zero pela API).",
    ],
    group_admin_permissions: [
      {
        key: "isAdmin",
        name: "Promovido a Administrador no grupo/supergrupo",
        required_for: "Ler/moderar corretamente e operar tópicos/comandos.",
      },
      {
        key: "canChangeInfo",
        name: "Alterar dados do grupo",
        required_for: "Atualizar título e descrição via Painel ou Montador/MCP.",
      },
      {
        key: "canDeleteMessages",
        name: "Apagar mensagens",
        required_for: "Moderação e limpeza pelo Inbox/Automações.",
      },
      {
        key: "canRestrictMembers",
        name: "Banir usuários",
        required_for: "Permissões globais dos membros, Captcha, Mute, Kick e Ban.",
      },
      {
        key: "canInviteUsers",
        name: "Convidar usuários por link",
        required_for: "Links de convite e gerenciamento de entrada.",
      },
      {
        key: "canPinMessages",
        name: "Fixar mensagens",
        required_for: "Fixar regras ou avisos no Montador/MCP.",
      },
      {
        key: "canManageTopics",
        name: "Gerenciar tópicos",
        required_for: "Criar, renomear e fechar tópicos de fórum via Painel ou Montador/MCP.",
      },
    ],
  },
  mcp_approval_rules: [
    "propose_blueprint e propose_flow SEMPRE criam rascunho/aprovação humana em /painel/aprovacoes (mesmo em chaves trusted).",
    "Ações sensíveis (send_message, delete_message, mute_member, kick_member, ban_member, unban_member) também passam por aprovação humana, exceto se a API Key estiver marcada como trusted.",
  ],
};

function buildDiscordDiagnostics(
  botStatus: string | null | undefined,
  snap: Awaited<ReturnType<typeof fetchDiscordGuildSnapshot>>
) {
  const perms = snap.botPermissions;
  const granted: string[] = [];
  const missing: Array<{
    key: string;
    section: string;
    label: string;
    required_for: string;
    optional?: boolean;
    how_to_fix: string;
  }> = [];

  const checks: Array<{
    ok: boolean;
    key: string;
    section: string;
    label: string;
    required_for: string;
    optional?: boolean;
  }> = [
    {
      ok: perms.canViewChannels,
      key: "VIEW_CHANNEL",
      section: "Permissões gerais do servidor",
      label: "Ver canais",
      required_for: "Listar canais e ler eventos do servidor.",
    },
    {
      ok: perms.canManageChannels,
      key: "MANAGE_CHANNELS",
      section: "Permissões gerais do servidor",
      label: "Gerenciar canais",
      required_for:
        "Criar, editar ou excluir categorias e canais no Montador de Servidor / propose_blueprint.",
    },
    {
      ok: perms.canManageRoles,
      key: "MANAGE_ROLES",
      section: "Permissões gerais do servidor",
      label: "Gerenciar cargos",
      required_for:
        "Criar cargos, configurar permissões em canais e atribuir/remover cargos.",
    },
    {
      ok: perms.canViewAuditLog,
      key: "VIEW_AUDIT_LOG",
      section: "Permissões gerais do servidor",
      label: "Ver o registro de auditoria",
      required_for: "Opcional: consultar auditoria do servidor.",
      optional: true,
    },
    {
      ok: perms.canManageGuild,
      key: "MANAGE_GUILD",
      section: "Permissões gerais do servidor",
      label: "Gerenciar servidor",
      required_for:
        "Alterar nível de verificação ou canal do sistema no Montador de Servidor.",
    },
    {
      ok: perms.canCreateInvite,
      key: "CREATE_INSTANT_INVITE",
      section: "Permissões da assinatura",
      label: "Criar convite",
      required_for: "Diagnóstico completo de saúde do bot.",
    },
    {
      ok: perms.canKickMembers,
      key: "KICK_MEMBERS",
      section: "Permissões da assinatura",
      label: "Expulsar, aprovar e rejeitar membros",
      required_for: "Expulsar membros pelo Inbox, Automações e MCP.",
    },
    {
      ok: perms.canBanMembers,
      key: "BAN_MEMBERS",
      section: "Permissões da assinatura",
      label: "Banir membros",
      required_for: "Banir e desbanir membros pelo Inbox e MCP.",
    },
    {
      ok: perms.canModerateMembers,
      key: "MODERATE_MEMBERS",
      section: "Permissões da assinatura",
      label: "Membros de castigo",
      required_for: "Aplicar castigo (timeout) em membros.",
    },
    {
      ok: perms.canSendMessages,
      key: "SEND_MESSAGES",
      section: "Permissões de canal de texto",
      label: "Enviar mensagens e criar postagens",
      required_for: "Enviar respostas no Inbox, regras e comandos.",
    },
    {
      ok: perms.canSendInThreads,
      key: "SEND_MESSAGES_IN_THREADS",
      section: "Permissões de canal de texto",
      label: "Enviar mensagens em tópicos e postagens",
      required_for: "Responder dentro de tópicos e postagens em fóruns.",
    },
    {
      ok: perms.canEmbedLinks,
      key: "EMBED_LINKS",
      section: "Permissões de canal de texto",
      label: "Inserir links",
      required_for: "Publicar mensagens formatadas (embeds) no servidor.",
    },
    {
      ok: perms.canManageMessages,
      key: "MANAGE_MESSAGES",
      section: "Permissões de canal de texto",
      label: "Gerenciar mensagens",
      required_for: "Apagar mensagens via Inbox, anti-spam e MCP.",
    },
    {
      ok: perms.canReadMessageHistory,
      key: "READ_MESSAGE_HISTORY",
      section: "Permissões de canal de texto",
      label: "Ver histórico de mensagens",
      required_for: "Ler mensagens anteriores no Inbox e MCP.",
    },
  ];

  for (const item of checks) {
    if (item.ok) {
      granted.push(item.label);
    } else {
      missing.push({
        key: item.key,
        section: item.section,
        label: item.label,
        required_for: item.required_for,
        ...(item.optional ? { optional: true } : {}),
        how_to_fix: `No Discord: ${item.section} → ative "${item.label}". (${PLATFORM_REQUIREMENTS_GUIDE.discord.how_to_grant_in_discord})`,
      });
    }
  }

  return {
    bot_status: botStatus ?? "unknown",
    bot_status_explanation: explainBotStatus(botStatus),
    is_admin: perms.isAdmin,
    granted_permissions: granted,
    missing_permissions: missing,
    can_build_channels_and_categories: perms.canManageChannels,
    can_manage_server_settings: perms.canManageGuild,
    role_hierarchy_note: `Posição máxima atual do cargo do bot: ${snap.botTopPosition}. Para criar ou gerenciar cargos e sobrescritas de permissão, o cargo do bot no Discord deve estar acima desses cargos.`,
    docs_url: "/docs/ia#permissoes",
  };
}

function buildTelegramDiagnostics(
  botStatus: string | null | undefined,
  snap: Awaited<ReturnType<typeof fetchTelegramChatSnapshot>>
) {
  const perms = snap.botPermissions;
  const missing: Array<{ key: string; label: string; required_for: string }> = [];

  if (!perms.isAdmin) {
    missing.push({
      key: "isAdmin",
      label: "Administrador no grupo",
      required_for: "Executar moderação e configurar tópicos/mensagens fixadas.",
    });
  }
  if (!perms.canDeleteMessages) {
    missing.push({
      key: "canDeleteMessages",
      label: "Apagar mensagens",
      required_for: "Moderação e anti-spam/anti-link.",
    });
  }
  if (!perms.canRestrictMembers) {
    missing.push({
      key: "canRestrictMembers",
      label: "Banir / restringir usuários",
      required_for: "Mute, kick e ban.",
    });
  }
  if (snap.isForum && !perms.canManageTopics) {
    missing.push({
      key: "canManageTopics",
      label: "Gerenciar tópicos",
      required_for: "Criar/gerenciar tópicos em supergrupos com fórum ativado.",
    });
  }
  if (!perms.canChangeInfo) {
    missing.push({
      key: "canChangeInfo",
      label: "Alterar informações do grupo",
      required_for: "Atualizar título e descrição pelo Montador/MCP.",
    });
  }

  return {
    bot_status: botStatus ?? "unknown",
    bot_status_explanation: explainBotStatus(botStatus),
    is_forum: snap.isForum,
    missing_permissions: missing,
    docs_url: "/docs/ia#permissoes",
  };
}

export function createCommunityMcpServer(
  admin: SupabaseClient,
  ctx: ApiKeyContext
): McpServer {
  const server = new McpServer(
    {
      name: "painefy-mcp",
      version: "1.0.0",
    },
    {
      instructions: [
        "Servidor MCP oficial do Painefy para gestão de comunidades Discord e Telegram.",
        "Sempre consulte get_platform_requirements ou o campo diagnostics de inspect_server_structure ao explicar limitações do bot ao usuário.",
        "Significado de bot_status='connecting': indica o estado do worker Gateway em tempo real; chamadas REST (Inbox, inspect_server_structure e propose_blueprint) continuam operando normalmente se as permissões no Discord/Telegram estiverem corretas.",
        "Comandos no Discord e Telegram: upsert_command aceita tanto gatilhos de texto (!comando) quanto comandos nativos com barra (/comando), além de embed_config, components_config (botões em grade), ephemeral, cooldown_seconds, aliases e restrições por canal/cargo (consulte get_command_schema). Ao salvar com '/' (ou sem prefixo no Telegram), o Painefy sincroniza automaticamente os comandos nativos via setMyCommands no Telegram e Slash Commands na guild do Discord, retornando confirmação em native_slash_sync (use sync_commands para ressincronizar manualmente).",
        "Fluxos de Conversa: use get_flow_schema para ver todas as 8 etapas completas (incluindo condicao, multi_escolha, url, colunas e interpolação {{var}}), simulate_flow para testar caminhos sem efeitos reais, propose_flow para criar rascunho + aprovação humana, get_flow_diagnostics para métricas agregadas sem PII, e manage_flow para pausar, editar rascunho ou propor ativação/restauração de versão.",
        "Permissões Discord comuns faltantes ao criar canais/servidor: 'Gerenciar canais' (MANAGE_CHANNELS, bit 16), 'Gerenciar servidor' (MANAGE_GUILD, bit 32), 'Inserir links' (EMBED_LINKS, bit 16384) e hierarquia de cargo (cargo do bot acima dos cargos gerenciados).",
        "Segurança: propose_blueprint e propose_flow sempre criam aprovação humana em /painel/aprovacoes e nunca alteram o servidor diretamente.",
      ].join(" "),
    }
  );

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
      description:
        "Lista servidores Discord e grupos Telegram conectados no workspace, incluindo explicação clara do status atual do bot.",
      inputSchema: {},
    },
    async () =>
      withAudit("list_communities", "messages:read", {}, async () => {
        const { data } = await admin
          .from("communities")
          .select("id, platform, external_id, name, bot_status, created_at")
          .eq("workspace_id", ctx.workspaceId)
          .order("created_at", { ascending: true });
        return {
          communities: (data ?? []).map((comm) => ({
            ...comm,
            bot_status_explanation: explainBotStatus(comm.bot_status),
          })),
          bot_status_guide: BOT_STATUS_EXPLANATIONS,
          docs_url: "/docs/ia#permissoes",
        };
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
      description:
        "Lista os comandos automáticos (!gatilho e /comando nativo) configurados no workspace.",
      inputSchema: {
        community_id: z.string().uuid().optional(),
      },
    },
    async (args) =>
      withAudit("list_commands", "commands:write", args, async () => {
        let q = admin
          .from("commands")
          .select("*, communities!inner(workspace_id)")
          .eq("communities.workspace_id", ctx.workspaceId);
        if (args.community_id) {
          q = q.eq("community_id", args.community_id);
        }
        const { data } = await q;
        return {
          commands: data ?? [],
          trigger_formats: {
            slash_native:
              "Comandos iniciados com '/' (ex.: /ofertas) são registrados no menu '/' do Telegram (setMyCommands) e como Slash Commands nativos no Discord.",
            text_prefix:
              "Comandos iniciados com '!' (ex.: !regras) respondem quando digitados como mensagem no chat.",
          },
        };
      })
  );

  // 12. upsert_command
  server.registerTool(
    "upsert_command",
    {
      description:
        "Cria ou atualiza um comando automático (!gatilho em texto ou /comando nativo) no Discord ou Telegram com suporte a descrição no menu '/', resposta ephemeral, embed rico, botões interativos, cooldown, aliases e restrição por canal/cargo.",
      inputSchema: {
        id: z.string().uuid().optional(),
        community_id: z.string().uuid(),
        trigger: z
          .string()
          .trim()
          .min(1)
          .max(60)
          .regex(/^\S+$/, "Gatilho não pode conter espaços (ex.: /regras ou !regras)."),
        response_text: z.string().trim().min(1).max(1900),
        platform_scope: z.enum(["all", "discord", "telegram"]).default("all"),
        enabled: z.boolean().default(true),
        description: z.string().trim().max(100).optional(),
        ephemeral: z.boolean().optional(),
        allow_dm: z.boolean().optional(),
        cooldown_seconds: z.number().int().min(0).max(86400).optional(),
        aliases: z.array(z.string().trim().min(2).max(32)).max(15).optional(),
        allowed_role_ids: z.array(z.string().trim().max(64)).max(30).optional(),
        allowed_channel_ids: z.array(z.string().trim().max(64)).max(50).optional(),
        embed_config: commandEmbedConfigSchema.nullable().optional(),
        components_config: commandComponentsConfigSchema.nullable().optional(),
      },
    },
    async (args) =>
      withAudit("upsert_command", "commands:write", args, async () => {
        const { data: comm } = await admin
          .from("communities")
          .select("id, platform, name")
          .eq("id", args.community_id)
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();

        if (!comm) throw new Error("Comunidade não pertence ao workspace.");

        let normalizedTrigger = args.trigger.trim().toLowerCase();
        if (
          comm.platform === "telegram" &&
          !normalizedTrigger.startsWith("/") &&
          !normalizedTrigger.startsWith("!")
        ) {
          normalizedTrigger = `/${normalizedTrigger}`;
        }

        const rich = normalizeRichCommandInput({
          description: args.description,
          ephemeral: args.ephemeral,
          allow_dm: args.allow_dm,
          cooldown_seconds: args.cooldown_seconds,
          aliases: args.aliases,
          allowed_role_ids: args.allowed_role_ids,
          allowed_channel_ids: args.allowed_channel_ids,
          embed_config: args.embed_config,
          components_config: args.components_config,
        });

        const basePayload: Record<string, unknown> = {
          trigger: normalizedTrigger,
          response_text: args.response_text,
          platform_scope: args.platform_scope,
          enabled: args.enabled,
        };
        if (args.description !== undefined) basePayload.description = rich.description;
        if (args.ephemeral !== undefined) basePayload.ephemeral = rich.ephemeral;
        if (args.allow_dm !== undefined) basePayload.allow_dm = rich.allow_dm;
        if (args.cooldown_seconds !== undefined) {
          basePayload.cooldown_seconds = rich.cooldown_seconds;
        }
        if (args.aliases !== undefined) basePayload.aliases = rich.aliases;
        if (args.allowed_role_ids !== undefined) {
          basePayload.allowed_role_ids = rich.allowed_role_ids;
        }
        if (args.allowed_channel_ids !== undefined) {
          basePayload.allowed_channel_ids = rich.allowed_channel_ids;
        }
        if (args.embed_config !== undefined) basePayload.embed_config = rich.embed_config;
        if (args.components_config !== undefined) {
          basePayload.components_config = rich.components_config;
        }

        let commandRow: Record<string, unknown>;
        if (args.id) {
          const { data: updated, error } = await admin
            .from("commands")
            .update(basePayload)
            .eq("id", args.id)
            .eq("community_id", args.community_id)
            .select("*")
            .single();
          if (error || !updated) {
            if (error?.code === "42703" || error?.code === "PGRST204") {
              throw new Error(
                "Aplique a migration 0037_rich_commands.sql no Supabase para salvar recursos avançados de comando (embed_config, components_config, ephemeral, aliases, cooldown)."
              );
            }
            throw new Error(error?.message ?? "Erro ao atualizar comando.");
          }
          commandRow = updated as Record<string, unknown>;
        } else {
          const { data: created, error } = await admin
            .from("commands")
            .insert({
              community_id: args.community_id,
              ...basePayload,
            })
            .select("*")
            .single();
          if (error || !created) {
            if (error?.code === "42703" || error?.code === "PGRST204") {
              throw new Error(
                "Aplique a migration 0037_rich_commands.sql no Supabase para salvar recursos avançados de comando (embed_config, components_config, ephemeral, aliases, cooldown)."
              );
            }
            throw new Error(error?.message ?? "Erro ao criar comando.");
          }
          commandRow = created as Record<string, unknown>;
        }

        let nativeSlashSync: Record<string, unknown> | null = null;
        if (comm.platform === "telegram") {
          try {
            const tgSync = await syncTelegramBotCommands(admin, comm.id);
            nativeSlashSync = {
              platform: "telegram",
              ok: true,
              synced: tgSync.synced,
              registered: tgSync.registered,
              skipped: tgSync.skipped,
              confirmed_in_menu: tgSync.registered.includes(normalizedTrigger),
            };
          } catch (syncErr) {
            nativeSlashSync = {
              platform: "telegram",
              ok: false,
              synced: 0,
              registered: [],
              skipped: [],
              error:
                syncErr instanceof Error
                  ? syncErr.message
                  : "Falha ao registrar comandos no Telegram.",
            };
          }
        } else if (comm.platform === "discord") {
          const dcSync = await syncDiscordGuildSlashCommandsRest(
            admin,
            comm.id,
            ctx.workspaceId
          );
          nativeSlashSync = {
            platform: "discord",
            ...dcSync,
            confirmed_as_slash: dcSync.registered.includes(normalizedTrigger),
          };
        }

        return {
          command: commandRow,
          normalized_trigger: normalizedTrigger,
          native_slash_sync: nativeSlashSync,
          summary: `Comando ${normalizedTrigger} salvo em ${comm.name} (${comm.platform}).`,
        };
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
            diagnostics: buildDiscordDiagnostics(comm.bot_status, snap),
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
            diagnostics: buildTelegramDiagnostics(comm.bot_status, snap),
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
        "Retorna o JSON Schema completo para Fluxos de Conversa (todas as 8 etapas incluindo condicao, perguntar, mensagem, requisicao_http, acoes e fim; interpolação {{var}}; navegação /voltar /pular /reiniciar; escopo por plataforma/canal/cargo e exemplos).",
      inputSchema: {},
    },
    async () =>
      withAudit("get_flow_schema", "messages:read", {}, async () => ({
        schema: getFlowDefinitionJsonSchema(),
        allowed_actions: ALLOWED_FLOW_STEP_ACTIONS,
        question_subtypes: PERGUNTAR_SUBTYPES,
        limits: FLOW_LIMITS,
        navigation: {
          commands: ["/voltar", "/pular", "/reiniciar", "/cancelar"],
          config_flags: [
            "permitir_voltar",
            "permitir_reiniciar",
            "permitir_multiplas_sessoes",
            "plataformas",
            "canais_permitidos",
            "cargos_permitidos",
          ],
        },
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

  // 23. get_platform_requirements
  server.registerTool(
    "get_platform_requirements",
    {
      description:
        "Lista todas as permissões exigidas do bot no Discord e Telegram (Inbox, moderação, cargos, Montador IA/MCP), regras de hierarquia, significado de bot_status e regras de aprovação humana.",
      inputSchema: {},
    },
    async () =>
      withAudit("get_platform_requirements", "messages:read", {}, async () => ({
        ...PLATFORM_REQUIREMENTS_GUIDE,
        granted_api_key_scopes: ctx.scopes,
        trusted_api_key: ctx.trusted,
      }))
  );

  // 24. sync_commands
  server.registerTool(
    "sync_commands",
    {
      description:
        "Ressincroniza e confirma imediatamente todos os comandos nativos '/' de uma comunidade Telegram (setMyCommands) ou Discord (Guild Slash Commands).",
      inputSchema: {
        community_id: z.string().uuid(),
      },
    },
    async (args) =>
      withAudit("sync_commands", "commands:write", args, async () => {
        const { data: comm } = await admin
          .from("communities")
          .select("id, name, platform")
          .eq("id", args.community_id)
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();

        if (!comm) {
          throw new Error("Comunidade não pertence ao workspace.");
        }

        if (comm.platform === "telegram") {
          const res = await syncTelegramBotCommands(admin, comm.id);
          return {
            platform: "telegram",
            community_id: comm.id,
            ok: true,
            synced: res.synced,
            registered: res.registered,
            skipped: res.skipped,
            summary: `${res.synced} comando(s) '/' registrado(s) no Telegram para ${comm.name}.`,
          };
        }

        if (comm.platform === "discord") {
          const res = await syncDiscordGuildSlashCommandsRest(
            admin,
            comm.id,
            ctx.workspaceId
          );
          return {
            platform: "discord",
            community_id: comm.id,
            ...res,
            summary: res.ok
              ? `${res.synced} Slash Command(s) '/' sincronizado(s) no Discord para ${comm.name}.`
              : res.error ?? "Falha ao sincronizar Slash Commands no Discord.",
          };
        }

        throw new Error(`Plataforma não suportada: ${comm.platform}`);
      })
  );

  // 25. get_command_schema
  server.registerTool(
    "get_command_schema",
    {
      description:
        "Retorna o JSON Schema completo dos comandos ricos (Slash description, ephemeral, embeds, botões em grade, aliases, cooldown e restrição por canal/cargo).",
      inputSchema: {},
    },
    async () =>
      withAudit("get_command_schema", "messages:read", {}, async () => ({
        schema: getCommandJsonSchema(),
        button_styles: ["primary", "secondary", "success", "danger", "link"],
      }))
  );

  // 26. simulate_flow
  server.registerTool(
    "simulate_flow",
    {
      description:
        "Simula um Fluxo de Conversa (dry-run sem gravar sessões reais nem enviar mensagens), validando ramificações condicao, perguntas, URLs, seleção múltipla e interpolação {{var}}.",
      inputSchema: {
        flow: z.record(z.unknown()),
        sample_answers: z
          .record(z.union([z.string(), z.number(), z.boolean()]))
          .optional()
          .default({}),
      },
    },
    async (args) =>
      withAudit("simulate_flow", "messages:read", args, async () => {
        const sim = simulateFlowExecution(args.flow, args.sample_answers);
        return {
          ...sim,
          summary: sim.valid
            ? `Simulação OK (${sim.path.length} passo(s), finalizado=${sim.finished}).`
            : `Simulação com ${sim.errors.length} erro(s).`,
        };
      })
  );

  // 27. get_flow_diagnostics
  server.registerTool(
    "get_flow_diagnostics",
    {
      description:
        "Retorna diagnóstico e métricas agregadas de execução de um fluxo (sessões por estado, erros por etapa e versões publicadas), estritamente sem expor nenhum dado pessoal (PII) dos usuários.",
      inputSchema: {
        flow_id: z.string().uuid(),
        days: z.number().int().min(1).max(90).optional().default(30),
      },
    },
    async (args) =>
      withAudit("get_flow_diagnostics", "stats:read", args, async () => {
        const { data: flow } = await admin
          .from("flows")
          .select("id, community_id, nome, status, gatilho, versao, updated_at")
          .eq("id", args.flow_id)
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();

        if (!flow) throw new Error("Fluxo não encontrado neste workspace.");

        const sinceIso = new Date(
          Date.now() - args.days * 24 * 3600 * 1000
        ).toISOString();

        const [{ data: sessions }, { data: versions }] = await Promise.all([
          admin
            .from("flow_sessions")
            .select("id, estado, passo_atual, plataforma, flow_versao")
            .eq("flow_id", flow.id)
            .eq("workspace_id", ctx.workspaceId)
            .gte("criado_em", sinceIso)
            .limit(500),
          admin
            .from("flow_versions")
            .select("versao, publicado_em")
            .eq("flow_id", flow.id)
            .order("versao", { ascending: false })
            .limit(10),
        ]);

        const statusCounts: Record<string, number> = {};
        const stepDropoffs: Record<string, number> = {};
        const sessionIds: string[] = [];

        for (const s of sessions ?? []) {
          statusCounts[s.estado] = (statusCounts[s.estado] ?? 0) + 1;
          sessionIds.push(s.id);
          if (s.estado !== "concluida") {
            stepDropoffs[s.passo_atual] = (stepDropoffs[s.passo_atual] ?? 0) + 1;
          }
        }

        const stepErrors: Record<string, number> = {};
        if (sessionIds.length > 0) {
          const { data: logs } = await admin
            .from("flow_session_log")
            .select("passo, status")
            .eq("workspace_id", ctx.workspaceId)
            .in("session_id", sessionIds.slice(0, 200))
            .in("status", ["erro_validacao", "falhou", "expirado"]);

          for (const l of logs ?? []) {
            const key = `${l.passo}:${l.status}`;
            stepErrors[key] = (stepErrors[key] ?? 0) + 1;
          }
        }

        const total = (sessions ?? []).length;
        const completed = statusCounts.concluida ?? 0;

        return {
          flow,
          period_days: args.days,
          total_sessions: total,
          completion_rate_pct: total > 0 ? Math.round((completed / total) * 100) : 0,
          sessions_by_status: statusCounts,
          non_completed_last_step: stepDropoffs,
          step_errors: stepErrors,
          versions: versions ?? [],
          privacy_note: "Contadores agregados sem dados pessoais (zero PII).",
        };
      })
  );

  // 28. manage_flow
  server.registerTool(
    "manage_flow",
    {
      description:
        "Gerencia ciclo de vida de um fluxo existente: pausar imediatamente ('pause'), editar rascunho/configuração ('update_draft') ou enfileirar aprovação humana para ativar/restaurar versão ('activate', 'restore_version').",
      inputSchema: {
        flow_id: z.string().uuid(),
        action: z.enum(["pause", "activate", "restore_version", "update_draft"]),
        versao: z.number().int().min(1).optional(),
        flow: z.record(z.unknown()).optional(),
      },
    },
    async (args) =>
      withAudit("manage_flow", "flows:write", args, async () => {
        const { data: flow } = await admin
          .from("flows")
          .select("*")
          .eq("id", args.flow_id)
          .eq("workspace_id", ctx.workspaceId)
          .maybeSingle();

        if (!flow) throw new Error("Fluxo não encontrado neste workspace.");

        if (args.action === "pause") {
          await admin
            .from("flows")
            .update({ status: "pausado", updated_at: new Date().toISOString() })
            .eq("id", flow.id);

          await recordAuditLog(admin, {
            workspaceId: ctx.workspaceId,
            actorType: "system",
            action: "flow.paused_mcp",
            targetType: "flow",
            targetId: flow.id,
            metadata: { api_key_id: ctx.apiKeyId },
          });

          if (flow.community_id) {
            await Promise.allSettled([
              syncTelegramBotCommands(admin, flow.community_id),
              syncDiscordGuildSlashCommandsRest(admin, flow.community_id, ctx.workspaceId),
            ]);
          }

          return {
            flow_id: flow.id,
            status: "pausado",
            summary: `Fluxo "${flow.nome}" pausado.`,
          };
        }

        if (args.action === "update_draft") {
          if (!args.flow) throw new Error("Informe o objeto 'flow' para atualizar.");
          const merged = {
            nome: (args.flow.nome as string | undefined) ?? flow.nome,
            descricao: (args.flow.descricao as string | undefined) ?? flow.descricao,
            gatilho: args.flow.gatilho ?? flow.gatilho,
            config: args.flow.config ?? flow.config,
            passos: args.flow.passos ?? flow.passos,
          };
          const validation = validateFlowDefinition(merged);
          if (!validation.valid || !validation.definition) {
            throw new Error(validation.errors[0] ?? "Definição inválida.");
          }
          const nextVersion = Number(flow.versao ?? 1) + 1;
          await admin
            .from("flows")
            .update({
              nome: validation.definition.nome ?? flow.nome,
              descricao: validation.definition.descricao,
              gatilho: validation.definition.gatilho,
              config: validation.definition.config,
              passos: validation.definition.passos,
              versao: nextVersion,
              status: "rascunho",
              updated_at: new Date().toISOString(),
            })
            .eq("id", flow.id);

          const summary = `Publicar nova versão v${nextVersion} do fluxo "${validation.definition.nome ?? flow.nome}"`;
          const { data: pendingAction } = await admin
            .from("pending_actions")
            .insert({
              workspace_id: ctx.workspaceId,
              api_key_id: ctx.apiKeyId,
              tool_name: "activate_flow",
              params: { flow_id: flow.id, versao: nextVersion },
              summary,
              status: "pending",
            })
            .select("id")
            .single();

          return {
            status: "pending_approval",
            flow_id: flow.id,
            versao: nextVersion,
            pending_action_id: pendingAction?.id ?? null,
            approvals_queue_path: ROUTES.aprovacoes,
            warnings: validation.warnings,
            summary,
          };
        }

        const targetVersion = args.versao ?? Number(flow.versao ?? 1);
        if (args.action === "restore_version") {
          const { data: verRow } = await admin
            .from("flow_versions")
            .select("definicao, versao")
            .eq("flow_id", flow.id)
            .eq("versao", targetVersion)
            .maybeSingle();
          if (!verRow) {
            throw new Error(`Versão ${targetVersion} não encontrada no histórico deste fluxo.`);
          }
        }

        const summary =
          args.action === "restore_version"
            ? `Restaurar e ativar versão v${targetVersion} do fluxo "${flow.nome}"`
            : `Ativar fluxo "${flow.nome}" (v${targetVersion})`;
        const { data: pendingAction } = await admin
          .from("pending_actions")
          .insert({
            workspace_id: ctx.workspaceId,
            api_key_id: ctx.apiKeyId,
            tool_name: "activate_flow",
            params: {
              flow_id: flow.id,
              versao: targetVersion,
              ...(args.action === "restore_version"
                ? { restore_version: true, target_versao: targetVersion }
                : {}),
            },
            summary,
            status: "pending",
          })
          .select("id")
          .single();

        return {
          status: "pending_approval",
          flow_id: flow.id,
          versao: targetVersion,
          pending_action_id: pendingAction?.id ?? null,
          approvals_queue_path: ROUTES.aprovacoes,
          summary,
        };
      })
  );

  return server;
}
