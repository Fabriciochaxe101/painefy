import type { SupabaseClient } from "@supabase/supabase-js";
import type { Bot } from "grammy";
import type { ChatPermissions } from "grammy/types";
import { parseTelegramChannelRef } from "@/lib/adapters/telegram";
import type { HealthIssue } from "@/lib/types/database";

export interface TelegramDiagnosticCheckItem {
  code: string;
  title: string;
  description: string;
  affectedFeatures: string[];
  severity: "info" | "warning" | "critical";
  status: "ok" | "issue";
  recommendedFix: string;
}

export interface TelegramLinkedChatInfo {
  chatId: string;
  title: string;
  description: string;
  chatType: "group" | "supergroup" | "channel" | "private" | string;
  isForum: boolean;
  memberCount: number | null;
  botStatusInChat: "creator" | "administrator" | "member" | "restricted" | "left" | "kicked" | "unknown";
  botAdmin: {
    isAdmin: boolean;
    isCreator: boolean;
    canChangeInfo: boolean;
    canDeleteMessages: boolean;
    canRestrictMembers: boolean;
    canInviteUsers: boolean;
    canPinMessages: boolean;
    canManageTopics: boolean;
    canPostMessages: boolean;
    canEditMessages: boolean;
  };
  memberPermissions: {
    can_send_messages: boolean;
    can_send_photos: boolean;
    can_send_videos: boolean;
    can_send_documents: boolean;
    can_send_audios: boolean;
    can_send_polls: boolean;
    can_add_web_page_previews: boolean;
    can_invite_users: boolean;
    can_pin_messages: boolean;
    can_change_info: boolean;
    can_manage_topics: boolean;
  } | null;
}

export interface TelegramTopicRow {
  id: string;
  external_id: string;
  name: string;
  type: string;
  threadId: number | null;
}

export interface TelegramCommandRow {
  id: string;
  trigger: string;
  response_text: string;
  enabled: boolean;
}

export interface FullTelegramPermissionsState {
  botId: string;
  botUsername: string;
  botFirstName: string;
  privacyModeDisabled: boolean;
  canJoinGroups: boolean;
  webhook: {
    active: boolean;
    url: string;
    pendingUpdates: number;
    lastError: string | null;
  };
  chats: TelegramLinkedChatInfo[];
  selectedChatId: string | null;
  topics: TelegramTopicRow[];
  commands: TelegramCommandRow[];
  liveTelegramCommands: Array<{ command: string; description: string }>;
  diagnostics: TelegramDiagnosticCheckItem[];
}

function normalizeMemberPermissions(
  perms: ChatPermissions | undefined
): TelegramLinkedChatInfo["memberPermissions"] {
  if (!perms) return null;
  const anyP = perms as Record<string, unknown>;
  return {
    can_send_messages: Boolean(anyP.can_send_messages ?? true),
    can_send_photos: Boolean(anyP.can_send_photos ?? anyP.can_send_media_messages ?? true),
    can_send_videos: Boolean(anyP.can_send_videos ?? anyP.can_send_media_messages ?? true),
    can_send_documents: Boolean(anyP.can_send_documents ?? anyP.can_send_media_messages ?? true),
    can_send_audios: Boolean(anyP.can_send_audios ?? anyP.can_send_media_messages ?? true),
    can_send_polls: Boolean(anyP.can_send_polls ?? true),
    can_add_web_page_previews: Boolean(anyP.can_add_web_page_previews ?? true),
    can_invite_users: Boolean(anyP.can_invite_users ?? true),
    can_pin_messages: Boolean(anyP.can_pin_messages ?? false),
    can_change_info: Boolean(anyP.can_change_info ?? false),
    can_manage_topics: Boolean(anyP.can_manage_topics ?? false),
  };
}

/**
 * Executa diagnóstico em tempo real do bot Telegram (@BotFather, Webhook,
 * chats conectados, permissões de admin no grupo, modo Fórum/Tópicos e comandos).
 */
export async function runFullTelegramPermissionsDiagnosis(
  admin: SupabaseClient,
  params: {
    communityId: string;
    communityExternalId: string;
    bot: Bot;
    preferredChatId?: string | null;
  }
): Promise<FullTelegramPermissionsState> {
  const { communityId, communityExternalId, bot, preferredChatId } = params;

  const [me, webhookInfo, liveCommands, chRes, cmdRes] = await Promise.all([
    bot.api.getMe(),
    bot.api.getWebhookInfo().catch(() => null),
    bot.api.getMyCommands().catch(() => []),
    admin
      .from("channels")
      .select("id, external_id, name, type")
      .eq("community_id", communityId)
      .order("name", { ascending: true }),
    admin
      .from("commands")
      .select("id, trigger, response_text, enabled")
      .eq("community_id", communityId)
      .order("trigger", { ascending: true }),
  ]);

  const channelRows = chRes.data ?? [];
  const candidateChatIds: string[] = [];
  const seenChats = new Set<string>();

  if (/^-\d+$/.test(communityExternalId)) {
    seenChats.add(communityExternalId);
    candidateChatIds.push(communityExternalId);
  }

  for (const row of channelRows) {
    if (
      row.type !== "group" &&
      row.type !== "supergroup" &&
      row.type !== "channel" &&
      row.type !== "forum_topic"
    ) {
      continue;
    }
    const { chatId } = parseTelegramChannelRef(String(row.external_id));
    if (!chatId.startsWith("-") || seenChats.has(chatId)) continue;
    seenChats.add(chatId);
    candidateChatIds.push(chatId);
  }

  const chats: TelegramLinkedChatInfo[] = [];

  for (const chatId of candidateChatIds) {
    try {
      const [chatRaw, memberRaw, memberCount] = await Promise.all([
        bot.api.getChat(chatId),
        bot.api.getChatMember(chatId, me.id).catch(() => null),
        bot.api.getChatMemberCount(chatId).catch(() => null),
      ]);

      const chat = chatRaw as {
        id: number;
        type: string;
        title?: string;
        description?: string;
        is_forum?: boolean;
        permissions?: ChatPermissions;
      };

      const member = memberRaw as {
        status?: TelegramLinkedChatInfo["botStatusInChat"];
        can_change_info?: boolean;
        can_delete_messages?: boolean;
        can_restrict_members?: boolean;
        can_invite_users?: boolean;
        can_pin_messages?: boolean;
        can_manage_topics?: boolean;
        can_post_messages?: boolean;
        can_edit_messages?: boolean;
      } | null;

      const status = member?.status ?? "unknown";
      const isCreator = status === "creator";
      const isAdmin = isCreator || status === "administrator";

      chats.push({
        chatId: String(chat.id),
        title: chat.title || `Grupo ${chat.id}`,
        description: chat.description || "",
        chatType: chat.type,
        isForum: Boolean(chat.is_forum),
        memberCount: typeof memberCount === "number" ? memberCount : null,
        botStatusInChat: status,
        botAdmin: {
          isAdmin,
          isCreator,
          canChangeInfo: isCreator || Boolean(member?.can_change_info),
          canDeleteMessages: isCreator || Boolean(member?.can_delete_messages),
          canRestrictMembers: isCreator || Boolean(member?.can_restrict_members),
          canInviteUsers: isCreator || Boolean(member?.can_invite_users),
          canPinMessages: isCreator || Boolean(member?.can_pin_messages),
          canManageTopics: isCreator || Boolean(member?.can_manage_topics),
          canPostMessages: isCreator || Boolean(member?.can_post_messages),
          canEditMessages: isCreator || Boolean(member?.can_edit_messages),
        },
        memberPermissions: normalizeMemberPermissions(chat.permissions),
      });
    } catch {
      // Ignora chat antigo inacessível se bot tiver sido removido antes
    }
  }

  const selectedChatId =
    (preferredChatId && chats.some((c) => c.chatId === preferredChatId)
      ? preferredChatId
      : chats[0]?.chatId) ?? null;

  const topics: TelegramTopicRow[] = channelRows
    .filter((row) => {
      if (row.type !== "forum_topic") return false;
      if (!selectedChatId) return true;
      const { chatId } = parseTelegramChannelRef(String(row.external_id));
      return chatId === selectedChatId;
    })
    .map((row) => {
      const parsed = parseTelegramChannelRef(String(row.external_id));
      return {
        id: String(row.id),
        external_id: String(row.external_id),
        name: String(row.name),
        type: String(row.type),
        threadId: parsed.threadId ?? null,
      };
    });

  const privacyModeDisabled = me.can_read_all_group_messages === true;
  const canJoinGroups = Boolean(me.can_join_groups);
  const webhookActive = Boolean(webhookInfo?.url);
  const webhookError = webhookInfo?.last_error_message || null;
  const pendingUpdates = webhookInfo?.pending_update_count ?? 0;

  const diagnostics: TelegramDiagnosticCheckItem[] = [];
  const healthIssues: HealthIssue[] = [];

  if (!privacyModeDisabled) {
    diagnostics.push({
      code: "privacy_mode_enabled",
      title: "Privacy Mode está ativo no @BotFather",
      description:
        "Com o Modo de Privacidade ativado, o Telegram bloqueia mensagens comuns em grupos — o bot só recebe comandos iniciados com /.",
      affectedFeatures: ["Inbox", "Automações", "Anti-spam", "Resumo IA"],
      severity: "warning",
      status: "issue",
      recommendedFix:
        "No @BotFather envie /setprivacy → escolha seu bot → selecione Disable. Depois remova e adicione o bot novamente no grupo.",
    });
    healthIssues.push({
      code: "privacy_mode_enabled",
      severity: "warning",
      message: "Privacy Mode está ativo no @BotFather.",
      fixHint:
        "Envie /setprivacy → Disable no @BotFather e readicione o bot no grupo.",
    });
  }

  if (!webhookActive) {
    diagnostics.push({
      code: "webhook_not_registered",
      title: "Webhook oficial do Telegram não registrado",
      description:
        "Sem o webhook registrado, novas mensagens e comandos do Telegram não chegam ao Painefy.",
      affectedFeatures: ["Inbox", "Comandos", "Automações", "Fluxos"],
      severity: "critical",
      status: "issue",
      recommendedFix:
        'Clique em "Atualizar webhook" em Comunidades para registrar a URL segura automaticamente.',
    });
    healthIssues.push({
      code: "webhook_not_registered",
      severity: "critical",
      message: "Webhook do Telegram não está registrado.",
      fixHint: "Clique em Atualizar webhook.",
    });
  } else if (webhookError) {
    diagnostics.push({
      code: "webhook_delivery_error",
      title: "Última entrega do webhook retornou erro",
      description: `O Telegram registrou o seguinte erro recente: ${webhookError}`,
      affectedFeatures: ["Inbox", "Comandos"],
      severity: "warning",
      status: "issue",
      recommendedFix:
        "Confira se o site está acessível em HTTPS público e clique em Atualizar webhook.",
    });
    healthIssues.push({
      code: "webhook_delivery_error",
      severity: "warning",
      message: `Erro no webhook Telegram: ${webhookError}`,
      fixHint: "Clique em Atualizar webhook.",
    });
  }

  const activeChat = chats.find((c) => c.chatId === selectedChatId) ?? null;

  if (!activeChat) {
    diagnostics.push({
      code: "telegram_waiting_group",
      title: "Bot ainda não vinculado a nenhum grupo ou canal",
      description:
        "O Telegram não envia lista de grupos automaticamente. Adicione o bot ao seu grupo/supergrupo, promova-o a administrador e envie 1 mensagem lá.",
      affectedFeatures: ["Tópicos", "Permissões de grupo", "Montador IA", "Inbox"],
      severity: "info",
      status: "issue",
      recommendedFix:
        "No Telegram: adicione o bot como Administrador no grupo desejado, envie uma mensagem de teste e clique em Verificar novamente.",
    });
  } else if (!activeChat.botAdmin.isAdmin) {
    diagnostics.push({
      code: "bot_not_admin",
      title: `Bot não é administrador em "${activeChat.title}"`,
      description:
        "Como membro comum, o bot não consegue editar título/descrição, criar tópicos, apagar spam, fixar avisos ou moderar usuários.",
      affectedFeatures: ["Montador IA", "Moderação", "Tópicos", "Captcha"],
      severity: "critical",
      status: "issue",
      recommendedFix:
        "No Telegram: toque no nome do grupo → Editar → Administradores → Adicionar Administrador → escolha seu bot.",
    });
    healthIssues.push({
      code: "bot_not_admin",
      severity: "critical",
      message: `O bot não é administrador em "${activeChat.title}".`,
      fixHint: "Promova o bot a administrador no grupo do Telegram.",
    });
  } else {
    const missingAdminRights: string[] = [];

    if (activeChat.chatType === "channel") {
      if (!activeChat.botAdmin.canChangeInfo) {
        missingAdminRights.push("Alterar dados do canal (Change Channel Info)");
      }
      if (!activeChat.botAdmin.canPostMessages) {
        missingAdminRights.push("Postar mensagens (Post Messages)");
      }
      if (!activeChat.botAdmin.canEditMessages) {
        missingAdminRights.push("Editar mensagens de outros (Edit Messages)");
      }
      if (!activeChat.botAdmin.canDeleteMessages) {
        missingAdminRights.push("Apagar mensagens de outros (Delete Messages)");
      }
      if (!activeChat.botAdmin.canInviteUsers) {
        missingAdminRights.push("Adicionar inscritos (Add Subscribers)");
      }
    } else {
      if (!activeChat.botAdmin.canChangeInfo) {
        missingAdminRights.push("Alterar dados do grupo");
      }
      if (!activeChat.botAdmin.canDeleteMessages) {
        missingAdminRights.push("Apagar mensagens");
      }
      if (!activeChat.botAdmin.canRestrictMembers) {
        missingAdminRights.push("Banir usuários");
      }
      if (!activeChat.botAdmin.canInviteUsers) {
        missingAdminRights.push("Convidar usuários por link");
      }
      if (!activeChat.botAdmin.canPinMessages) {
        missingAdminRights.push("Fixar mensagens");
      }
      if (activeChat.isForum && !activeChat.botAdmin.canManageTopics) {
        missingAdminRights.push("Gerenciar tópicos");
      }
    }

    if (missingAdminRights.length > 0) {
      diagnostics.push({
        code: "bot_missing_rights",
        title: `Permissões de administrador pendentes em "${activeChat.title}"`,
        description: `Faltam as permissões: ${missingAdminRights.join(", ")}.`,
        affectedFeatures:
          activeChat.chatType === "channel"
            ? ["Publicação no canal", "Inbox", "Montador IA"]
            : ["Montador IA", "Tópicos", "Moderação", "Anti-spam"],
        severity: "warning",
        status: "issue",
        recommendedFix:
          activeChat.chatType === "channel"
            ? "No Telegram: abra o canal → Editar → Administradores → toque no bot e ative as chaves pendentes."
            : "No Telegram: toque no nome do grupo → Editar → Administradores → toque no bot e ative as chaves pendentes.",
      });
    }

    if (activeChat.chatType === "supergroup" && !activeChat.isForum) {
      diagnostics.push({
        code: "forum_topics_disabled",
        title: "Tópicos (modo Fórum) desativados neste grupo",
        description:
          "Para criar e organizar múltiplos tópicos/canais separados dentro do mesmo grupo (como no Discord), o modo Tópicos precisa estar ligado no Telegram.",
        affectedFeatures: ["Criar tópicos", "Organização por assuntos no Montador IA / MCP"],
        severity: "info",
        status: "issue",
        recommendedFix:
          "Opcional: no Telegram abra o grupo → Editar (lápis) → Tópicos → Ativar e clique em Verificar novamente.",
      });
    }
  }

  if (diagnostics.length === 0) {
    diagnostics.push({
      code: "telegram_all_ok",
      title: "Bot Telegram 100% configurado",
      description:
        "Privacy Mode desativado, webhook oficial ativo e todas as permissões de administrador estão liberadas no grupo.",
      affectedFeatures: ["Inbox", "Montador IA", "MCP", "Comandos", "Moderação"],
      severity: "info",
      status: "ok",
      recommendedFix: "Nenhuma ação necessária.",
    });
  }

  // Persiste resumo atualizado no card de Comunidades
  await admin
    .from("communities")
    .update({
      bot_status: webhookActive ? "online" : "error",
      health_issues: healthIssues,
    })
    .eq("id", communityId);

  return {
    botId: String(me.id),
    botUsername: me.username ?? "bot",
    botFirstName: me.first_name ?? "Bot Telegram",
    privacyModeDisabled,
    canJoinGroups,
    webhook: {
      active: webhookActive,
      url: webhookInfo?.url ?? "",
      pendingUpdates,
      lastError: webhookError,
    },
    chats,
    selectedChatId,
    topics,
    commands: (cmdRes.data ?? []).map((c) => ({
      id: String(c.id),
      trigger: String(c.trigger),
      response_text: String(c.response_text),
      enabled: Boolean(c.enabled),
    })),
    liveTelegramCommands: liveCommands.map((c) => ({
      command: c.command,
      description: c.description,
    })),
    diagnostics,
  };
}
