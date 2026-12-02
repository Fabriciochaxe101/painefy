import type { SupabaseClient } from "@supabase/supabase-js";
import { getTelegramBotForCommunity } from "@/lib/adapters/telegram";
import { isTeamPreset, sanitizeUntrustedServerString } from "@/lib/server-builder/presets";
import {
  blueprintV1Schema,
  computeBlueprintHash,
  extractJsonFromPastedText,
  type BlueprintV1,
} from "@/lib/server-builder/schema";
import type {
  PlannedOperation,
  ValidationAndSimulationResult,
} from "@/lib/server-builder/engine";

export interface TelegramChatSnapshot {
  chatId: string;
  chatType: string;
  title: string;
  description: string;
  isForum: boolean;
  existingTopics: Array<{ externalId: string; name: string }>;
  existingCommands: string[];
  botPermissions: {
    isAdmin: boolean;
    canChangeInfo: boolean;
    canManageTopics: boolean;
    canPinMessages: boolean;
    canRestrictMembers: boolean;
    canDeleteMessages: boolean;
  };
}

export async function fetchTelegramChatSnapshot(
  admin: SupabaseClient,
  communityId: string,
  chatExternalId: string
): Promise<TelegramChatSnapshot> {
  const bot = await getTelegramBotForCommunity(admin, communityId);
  const me = await bot.api.getMe();
  const chat = (await bot.api.getChat(chatExternalId)) as {
    id: number;
    type: string;
    title?: string;
    description?: string;
    is_forum?: boolean;
  };

  let isAdmin = false;
  let canChangeInfo = false;
  let canManageTopics = false;
  let canPinMessages = false;
  let canRestrictMembers = false;
  let canDeleteMessages = false;

  try {
    const member = (await bot.api.getChatMember(chatExternalId, me.id)) as {
      status?: string;
      can_change_info?: boolean;
      can_manage_topics?: boolean;
      can_pin_messages?: boolean;
      can_restrict_members?: boolean;
      can_delete_messages?: boolean;
    };
    isAdmin =
      member.status === "administrator" || member.status === "creator";
    if (member.status === "creator") {
      canChangeInfo = true;
      canManageTopics = true;
      canPinMessages = true;
      canRestrictMembers = true;
      canDeleteMessages = true;
    } else if (member.status === "administrator") {
      canChangeInfo = Boolean(member.can_change_info);
      canManageTopics = Boolean(member.can_manage_topics);
      canPinMessages = Boolean(member.can_pin_messages);
      canRestrictMembers = Boolean(member.can_restrict_members);
      canDeleteMessages = Boolean(member.can_delete_messages);
    }
  } catch {
    // Em alguns grupos privados getChatMember pode falhar se o bot acabou de entrar
  }

  const [{ data: chRows }, { data: cmdRows }] = await Promise.all([
    admin
      .from("channels")
      .select("external_id, name")
      .eq("community_id", communityId),
    admin
      .from("commands")
      .select("trigger")
      .eq("community_id", communityId),
  ]);

  return {
    chatId: String(chat.id),
    chatType: chat.type,
    title: sanitizeUntrustedServerString(chat.title ?? "Grupo Telegram", 120),
    description: sanitizeUntrustedServerString(chat.description ?? "", 200),
    isForum: Boolean(chat.is_forum),
    existingTopics: (chRows ?? []).map((c) => ({
      externalId: String(c.external_id),
      name: sanitizeUntrustedServerString(c.name, 80),
    })),
    existingCommands: (cmdRows ?? []).map((c) =>
      String(c.trigger).toLowerCase()
    ),
    botPermissions: {
      isAdmin,
      canChangeInfo,
      canManageTopics,
      canPinMessages,
      canRestrictMembers,
      canDeleteMessages,
    },
  };
}

export function validateAndSimulateTelegramBlueprint(input: {
  rawInput: string | unknown;
  snapshot: TelegramChatSnapshot | null;
}): ValidationAndSimulationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let parsedRaw = input.rawInput;
  if (typeof parsedRaw === "string") {
    try {
      parsedRaw = extractJsonFromPastedText(parsedRaw);
    } catch (err) {
      return {
        valid: false,
        errors: [
          err instanceof Error
            ? err.message
            : "Não foi possível ler o JSON do plano.",
        ],
        warnings: [],
        requiresTeamConfirmation: false,
        requiresDestructiveConfirmation: false,
        blueprint: null,
        hash: null,
        simulation: null,
      };
    }
  }

  const zodResult = blueprintV1Schema.safeParse(parsedRaw);
  if (!zodResult.success) {
    for (const issue of zodResult.error.issues.slice(0, 8)) {
      const pathStr = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      errors.push(`${pathStr}${issue.message}`);
    }
    return {
      valid: false,
      errors,
      warnings: [],
      requiresTeamConfirmation: false,
      requiresDestructiveConfirmation: false,
      blueprint: null,
      hash: null,
      simulation: null,
    };
  }

  const blueprint: BlueprintV1 = zodResult.data;
  const tg = blueprint.telegram?.chat;
  if (!tg) {
    return {
      valid: false,
      errors: [
        "Este plano não possui a seção 'telegram.chat' necessária para aplicar em grupos Telegram.",
      ],
      warnings: [],
      requiresTeamConfirmation: false,
      requiresDestructiveConfirmation: false,
      blueprint: null,
      hash: null,
      simulation: null,
    };
  }

  const snap = input.snapshot;
  const operations: PlannedOperation[] = [];
  let seq = 0;

  const requiresTeamConfirmation = isTeamPreset(tg.permissoes);
  const requiresDestructiveConfirmation = (blueprint.destrutivo?.length ?? 0) > 0;

  if (snap && !snap.botPermissions.isAdmin) {
    errors.push(
      "O bot do Telegram não é administrador deste grupo. Promova o bot a administrador antes de aplicar mudanças."
    );
  }

  if (tg.titulo) {
    if (snap && snap.botPermissions.isAdmin && !snap.botPermissions.canChangeInfo) {
      errors.push(
        "O bot precisa da permissão de administrador 'Alterar informações do grupo' para atualizar título e descrição."
      );
    }
    operations.push({
      seq: ++seq,
      op: "tg.chat.set_title",
      kind: "config",
      targetKey: "tg_title",
      label: `Atualizar título do grupo para "${tg.titulo}"`,
      action: "update",
      destructive: false,
      payload: { titulo: tg.titulo },
    });
  }

  if (tg.descricao) {
    operations.push({
      seq: ++seq,
      op: "tg.chat.set_description",
      kind: "config",
      targetKey: "tg_description",
      label: "Atualizar descrição do grupo",
      action: "update",
      destructive: false,
      payload: { descricao: tg.descricao },
    });
  }

  if (tg.permissoes) {
    if (
      snap &&
      snap.botPermissions.isAdmin &&
      !snap.botPermissions.canRestrictMembers
    ) {
      warnings.push(
        "O bot pode precisar de 'Restringir membros' para alterar as permissões globais do grupo."
      );
    }
    operations.push({
      seq: ++seq,
      op: "tg.chat.set_permissions",
      kind: "permissions",
      targetKey: "tg_permissions",
      label: `Aplicar predefinição de permissões: ${tg.permissoes}`,
      action: "update",
      destructive: false,
      preset: tg.permissoes,
      payload: { preset: tg.permissoes },
    });
  }

  if (tg.topicos.length > 0) {
    if (snap && !snap.isForum) {
      warnings.push(
        "Este grupo não está com o modo Fórum (Tópicos) ativado no Telegram. Os tópicos serão ignorados na aplicação, a menos que você ative Tópicos nas configurações do grupo."
      );
    } else if (snap && snap.botPermissions.isAdmin && !snap.botPermissions.canManageTopics) {
      warnings.push(
        "O bot não tem permissão 'Gerenciar tópicos'. Ative em Administradores no Telegram."
      );
    }

    const existingTopicNames = new Set(
      (snap?.existingTopics ?? []).map((t) => t.name.trim().toLowerCase())
    );

    tg.topicos.forEach((topic, idx) => {
      const exists = existingTopicNames.has(topic.nome.trim().toLowerCase());
      operations.push({
        seq: ++seq,
        op: exists ? "tg.topic.skip" : "tg.topic.create",
        kind: "topic",
        targetKey: `tg_topic_${idx + 1}`,
        label: exists
          ? `Manter tópico existente: ${topic.nome}`
          : `Criar tópico no Fórum: ${topic.nome}`,
        action: exists ? "skip" : "create",
        destructive: false,
        payload: { nome: topic.nome },
      });
    });
  }

  if (tg.texto_regras) {
    operations.push({
      seq: ++seq,
      op: "tg.message.rules",
      kind: "message",
      targetKey: "tg_rules",
      label: "Enviar mensagem de regras do grupo",
      action: "create",
      destructive: false,
      payload: { conteudo: tg.texto_regras },
    });
  }

  if (tg.mensagem_fixada) {
    if (snap && snap.botPermissions.isAdmin && !snap.botPermissions.canPinMessages) {
      warnings.push(
        "O bot precisa da permissão 'Fixar mensagens' para fixar o comunicado no topo."
      );
    }
    operations.push({
      seq: ++seq,
      op: "tg.message.pin",
      kind: "message",
      targetKey: "tg_pinned",
      label: "Enviar e fixar comunicado principal",
      action: "create",
      destructive: false,
      payload: { conteudo: tg.mensagem_fixada },
    });
  }

  if (tg.boas_vindas) {
    operations.push({
      seq: ++seq,
      op: "tg.welcome.configure",
      kind: "welcome",
      targetKey: "tg_welcome",
      label: tg.boas_vindas.captcha
        ? "Configurar boas-vindas com verificação captcha"
        : "Configurar mensagem automática de boas-vindas",
      action: "create",
      destructive: false,
      payload: { ...tg.boas_vindas },
    });
  }

  for (const cmd of tg.comandos) {
    operations.push({
      seq: ++seq,
      op: "tg.command.create",
      kind: "command",
      targetKey: `tg_cmd_${cmd.gatilho.toLowerCase()}`,
      label: `Criar comando /${cmd.gatilho.toLowerCase()} no Telegram`,
      action: "create",
      destructive: false,
      payload: { ...cmd },
    });
  }

  const counts = {
    create: operations.filter((o) => o.action === "create").length,
    skip: operations.filter((o) => o.action === "skip").length,
    update: operations.filter((o) => o.action === "update").length,
    destructive: 0,
    total: operations.length,
  };

  const actionable = counts.create + counts.update;
  const estimatedSeconds = Math.max(2, Math.ceil(actionable * 1.4));

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    requiresTeamConfirmation,
    requiresDestructiveConfirmation,
    blueprint,
    hash: computeBlueprintHash(blueprint),
    simulation: {
      operations,
      counts,
      estimatedSeconds,
    },
  };
}
