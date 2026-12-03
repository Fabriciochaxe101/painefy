import {
  BLUEPRINT_LIMITS,
  blueprintV1Schema,
  computeBlueprintHash,
  extractJsonFromPastedText,
  type BlueprintV1,
  type DestructiveOperation,
} from "@/lib/server-builder/schema";
import {
  DISCORD_PERM,
  isTeamPreset,
  sanitizeUntrustedServerString,
  verificationPresetToDiscordLevel,
  type BlueprintPreset,
} from "@/lib/server-builder/presets";

export interface DiscordSnapshotRole {
  id: string;
  name: string;
  color: number;
  position: number;
  managed: boolean;
  permissions: string;
}

export interface DiscordSnapshotChannel {
  id: string;
  name: string;
  type: number;
  parent_id: string | null;
  topic: string;
  position: number;
}

export interface DiscordGuildSnapshot {
  guildId: string;
  guildName: string;
  verificationLevel: number;
  systemChannelId: string | null;
  existingChannelsCount: number;
  existingRolesCount: number;
  botTopPosition: number;
  botPermissions: {
    isAdmin: boolean;
    canViewChannels: boolean;
    canManageChannels: boolean;
    canManageRoles: boolean;
    canManageGuild: boolean;
    canViewAuditLog: boolean;
    canCreateInvite: boolean;
    canKickMembers: boolean;
    canBanMembers: boolean;
    canModerateMembers: boolean;
    canSendMessages: boolean;
    canSendInThreads: boolean;
    canEmbedLinks: boolean;
    canManageMessages: boolean;
    canReadMessageHistory: boolean;
  };
  roles: DiscordSnapshotRole[];
  channels: DiscordSnapshotChannel[];
}

export type PlannedOperationAction = "create" | "skip" | "update" | "destructive";

export interface PlannedOperation {
  seq: number;
  op:
    | "role.create"
    | "role.skip"
    | "category.create"
    | "category.skip"
    | "channel.create"
    | "channel.skip"
    | "permissions.apply"
    | "message.send"
    | "guild.configure"
    | "voice_lobby.configure"
    | "automation.create"
    | "command.create"
    | "destructive.delete_channel"
    | "destructive.delete_role"
    | "destructive.rename_channel"
    | "destructive.rename_role"
    | "tg.chat.set_title"
    | "tg.chat.set_description"
    | "tg.chat.set_permissions"
    | "tg.topic.create"
    | "tg.topic.skip"
    | "tg.message.rules"
    | "tg.message.pin"
    | "tg.welcome.configure"
    | "tg.command.create";
  kind:
    | "role"
    | "category"
    | "channel"
    | "permissions"
    | "message"
    | "config"
    | "voice_lobby"
    | "automation"
    | "command"
    | "destructive"
    | "topic"
    | "welcome";
  targetKey: string;
  label: string;
  action: PlannedOperationAction;
  destructive: boolean;
  preset?: BlueprintPreset;
  channelType?: "texto" | "voz" | "palco" | "forum" | "anuncios";
  parentKey?: string;
  existingExternalId?: string | null;
  payload: Record<string, unknown>;
}

export interface SimulatedPlan {
  operations: PlannedOperation[];
  counts: {
    create: number;
    skip: number;
    update: number;
    destructive: number;
    total: number;
  };
  estimatedSeconds: number;
}

export interface ValidationAndSimulationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  requiresTeamConfirmation: boolean;
  requiresDestructiveConfirmation: boolean;
  blueprint: BlueprintV1 | null;
  hash: string | null;
  simulation: SimulatedPlan | null;
}

function discordChannelTypeCode(
  tipo: "texto" | "voz" | "palco" | "forum" | "anuncios"
): number {
  switch (tipo) {
    case "texto":
      return 0;
    case "voz":
      return 2;
    case "anuncios":
      return 5;
    case "palco":
      return 13;
    case "forum":
      return 15;
  }
}

function normalizeLookup(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Lê a estrutura atual do servidor Discord via REST oficial e higieniza textos
 * externos (nomes e tópicos) para evitar prompt injection.
 */
export async function fetchDiscordGuildSnapshot(
  guildId: string,
  botToken: string
): Promise<DiscordGuildSnapshot> {
  const headers = { Authorization: `Bot ${botToken}` };

  const [guildRes, channelsRes, rolesRes, meRes] = await Promise.all([
    fetch(`https://discord.com/api/v10/guilds/${guildId}`, {
      headers,
      cache: "no-store",
    }),
    fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
      headers,
      cache: "no-store",
    }),
    fetch(`https://discord.com/api/v10/guilds/${guildId}/roles`, {
      headers,
      cache: "no-store",
    }),
    fetch("https://discord.com/api/v10/users/@me", {
      headers,
      cache: "no-store",
    }),
  ]);

  if (!guildRes.ok || !channelsRes.ok || !rolesRes.ok || !meRes.ok) {
    throw new Error(
      `Não foi possível ler a estrutura atual do servidor Discord (status ${guildRes.status}/${channelsRes.status}/${rolesRes.status}). Confira se o bot ainda está no servidor.`
    );
  }

  const guild = (await guildRes.json()) as {
    id: string;
    name: string;
    verification_level?: number;
    system_channel_id?: string | null;
  };
  const rawChannels = (await channelsRes.json()) as Array<{
    id: string;
    name?: string;
    type: number;
    parent_id?: string | null;
    topic?: string | null;
    position?: number;
  }>;
  const rawRoles = (await rolesRes.json()) as Array<{
    id: string;
    name?: string;
    color?: number;
    position?: number;
    managed?: boolean;
    permissions?: string;
  }>;
  const me = (await meRes.json()) as { id: string };

  const memberRes = await fetch(
    `https://discord.com/api/v10/guilds/${guildId}/members/${me.id}`,
    { headers, cache: "no-store" }
  );
  if (!memberRes.ok) {
    throw new Error(
      "O bot não foi encontrado como membro deste servidor Discord."
    );
  }
  const meMember = (await memberRes.json()) as { roles?: string[] };

  const memberRoleIds = new Set(meMember.roles ?? []);
  memberRoleIds.add(guildId);

  let effectiveBits = BigInt(0);
  let botTopPosition = 0;
  for (const r of rawRoles) {
    if (memberRoleIds.has(r.id)) {
      effectiveBits |= BigInt(r.permissions ?? "0");
      if ((r.position ?? 0) > botTopPosition) {
        botTopPosition = r.position ?? 0;
      }
    }
  }

  const isAdmin =
    (effectiveBits & DISCORD_PERM.ADMINISTRATOR) === DISCORD_PERM.ADMINISTRATOR;
  const hasPerm = (bit: bigint) => isAdmin || (effectiveBits & bit) === bit;

  return {
    guildId: guild.id,
    guildName: sanitizeUntrustedServerString(guild.name, 80) || "Servidor",
    verificationLevel: Number(guild.verification_level ?? 0),
    systemChannelId: guild.system_channel_id ?? null,
    existingChannelsCount: rawChannels.length,
    existingRolesCount: rawRoles.length,
    botTopPosition,
    botPermissions: {
      isAdmin,
      canViewChannels: hasPerm(DISCORD_PERM.VIEW_CHANNEL),
      canManageChannels: hasPerm(DISCORD_PERM.MANAGE_CHANNELS),
      canManageRoles: hasPerm(DISCORD_PERM.MANAGE_ROLES),
      canManageGuild: hasPerm(DISCORD_PERM.MANAGE_GUILD),
      canViewAuditLog: hasPerm(DISCORD_PERM.VIEW_AUDIT_LOG),
      canCreateInvite: hasPerm(DISCORD_PERM.CREATE_INSTANT_INVITE),
      canKickMembers: hasPerm(DISCORD_PERM.KICK_MEMBERS),
      canBanMembers: hasPerm(DISCORD_PERM.BAN_MEMBERS),
      canModerateMembers: hasPerm(DISCORD_PERM.MODERATE_MEMBERS),
      canSendMessages: hasPerm(DISCORD_PERM.SEND_MESSAGES),
      canSendInThreads: hasPerm(DISCORD_PERM.SEND_MESSAGES_IN_THREADS),
      canEmbedLinks: hasPerm(DISCORD_PERM.EMBED_LINKS),
      canManageMessages: hasPerm(DISCORD_PERM.MANAGE_MESSAGES),
      canReadMessageHistory: hasPerm(DISCORD_PERM.READ_MESSAGE_HISTORY),
    },
    roles: rawRoles.map((r) => ({
      id: r.id,
      name: sanitizeUntrustedServerString(r.name, 80),
      color: Number(r.color ?? 0),
      position: Number(r.position ?? 0),
      managed: Boolean(r.managed),
      permissions: String(r.permissions ?? "0"),
    })),
    channels: rawChannels.map((c) => ({
      id: c.id,
      name: sanitizeUntrustedServerString(c.name, 80),
      type: c.type,
      parent_id: c.parent_id ?? null,
      topic: sanitizeUntrustedServerString(c.topic, 120),
      position: Number(c.position ?? 0),
    })),
  };
}

/**
 * Valida esquema, semântica, permissões, limites e gera a simulação (diff) ordenada.
 */
export function validateAndSimulateDiscordBlueprint(params: {
  rawInput: unknown;
  snapshot?: DiscordGuildSnapshot | null;
}): ValidationAndSimulationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let parsedRaw: unknown = params.rawInput;
  if (typeof params.rawInput === "string") {
    try {
      parsedRaw = JSON.parse(extractJsonFromPastedText(params.rawInput));
    } catch {
      return {
        valid: false,
        errors: [
          "O conteúdo colado não é um JSON válido. Verifique vírgulas, aspas ou copie novamente o bloco JSON da IA.",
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
    for (const issue of zodResult.error.issues.slice(0, 12)) {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      errors.push(`${path}${issue.message}`);
    }
    return {
      valid: false,
      errors,
      warnings,
      requiresTeamConfirmation: false,
      requiresDestructiveConfirmation: false,
      blueprint: null,
      hash: null,
      simulation: null,
    };
  }

  const blueprint = zodResult.data;
  const discord = blueprint.discord;
  if (!discord) {
    return {
      valid: false,
      errors: [
        "Este plano não contém a seção 'discord'. Na Etapa 1, o executor atende servidores Discord.",
      ],
      warnings: [],
      requiresTeamConfirmation: false,
      requiresDestructiveConfirmation: false,
      blueprint: null,
      hash: null,
      simulation: null,
    };
  }

  // 1. Checa unicidade de keys e constrói mapas de referência
  const roleKeys = new Set<string>();
  let requiresTeamConfirmation = false;
  for (const r of discord.roles) {
    if (roleKeys.has(r.key)) {
      errors.push(`Chave de cargo duplicada: "${r.key}".`);
    }
    roleKeys.add(r.key);
    if (!r.nome) {
      errors.push(`Cargo "${r.key}" ficou com nome vazio após sanitização.`);
    }
    if (isTeamPreset(r.preset)) {
      requiresTeamConfirmation = true;
    }
  }

  const categoryKeys = new Set<string>();
  const channelMap = new Map<
    string,
    { tipo: "texto" | "voz" | "palco" | "forum" | "anuncios"; nome: string; preset: BlueprintPreset }
  >();
  for (const cat of discord.categorias) {
    if (categoryKeys.has(cat.key)) {
      errors.push(`Chave de categoria duplicada: "${cat.key}".`);
    }
    categoryKeys.add(cat.key);
    if (!cat.nome) {
      errors.push(`Categoria "${cat.key}" ficou com nome vazio após sanitização.`);
    }
    for (const ch of cat.canais) {
      if (channelMap.has(ch.key)) {
        errors.push(`Chave de canal duplicada: "${ch.key}".`);
      }
      channelMap.set(ch.key, { tipo: ch.tipo, nome: ch.nome, preset: ch.preset });
      if (isTeamPreset(ch.preset)) {
        requiresTeamConfirmation = true;
      }
    }
  }

  // 2. Checa integridade referencial
  for (const msg of discord.mensagens) {
    const ch = channelMap.get(msg.canal_key);
    if (!ch) {
      errors.push(
        `Mensagem referencia canal_key "${msg.canal_key}" inexistente no plano.`
      );
    } else if (ch.tipo !== "texto" && ch.tipo !== "anuncios") {
      errors.push(
        `Mensagem para "${msg.canal_key}" exige um canal do tipo texto ou anuncios.`
      );
    }
    for (const btn of msg.botoes) {
      if (btn.role_key && !roleKeys.has(btn.role_key)) {
        errors.push(
          `Botão "${btn.label}" referencia role_key "${btn.role_key}" inexistente no plano.`
        );
      }
    }
  }

  if (
    discord.configuracoes?.canal_sistema_key &&
    !channelMap.has(discord.configuracoes.canal_sistema_key)
  ) {
    errors.push(
      `configuracoes.canal_sistema_key "${discord.configuracoes.canal_sistema_key}" não existe nos canais do plano.`
    );
  }

  if (discord.voz?.salas_temporarias) {
    const lobbyKey = discord.voz.salas_temporarias.canal_lobby_key;
    const lobbyCh = channelMap.get(lobbyKey);
    if (!lobbyCh) {
      errors.push(
        `voz.salas_temporarias.canal_lobby_key "${lobbyKey}" não existe nos canais do plano.`
      );
    } else if (lobbyCh.tipo !== "voz") {
      errors.push(
        `O canal de lobby "${lobbyKey}" para salas temporárias precisa ser do tipo "voz".`
      );
    }
  }

  const cmdTriggers = new Set<string>();
  for (const cmd of discord.comandos) {
    const t = cmd.gatilho.toLowerCase();
    if (cmdTriggers.has(t)) {
      errors.push(`Comando duplicado no plano: "${cmd.gatilho}".`);
    }
    cmdTriggers.add(t);
  }

  const destructiveOps: DestructiveOperation[] = blueprint.destrutivo ?? [];
  const requiresDestructiveConfirmation = destructiveOps.length > 0;
  if (requiresDestructiveConfirmation) {
    warnings.push(
      `Este plano contém ${destructiveOps.length} operação(ões) destrutiva(s) e exigirá confirmação separada.`
    );
  }
  if (requiresTeamConfirmation) {
    warnings.push(
      "O plano inclui cargos ou canais com predefinição de equipe (moderacao/equipe_privado). Revise e confirme explicitamente antes de aplicar."
    );
  }

  // 3. Simulação (diff contra estado atual do Discord)
  const snap = params.snapshot ?? null;
  const operations: PlannedOperation[] = [];
  let seq = 0;

  const existingRoleByName = new Map(
    (snap?.roles ?? []).map((r) => [normalizeLookup(r.name), r])
  );
  const existingCatByName = new Map(
    (snap?.channels ?? [])
      .filter((c) => c.type === 4)
      .map((c) => [normalizeLookup(c.name), c])
  );
  const existingNonCatChannels = (snap?.channels ?? []).filter((c) => c.type !== 4);

  let rolesToCreateCount = 0;
  let channelsToCreateCount = 0;
  let needsManageRoles = false;
  let needsManageChannels = false;

  // Ordem: cargos -> categorias -> canais -> permissões -> mensagens -> configurações -> voz/automações/comandos
  for (const role of discord.roles) {
    const found = existingRoleByName.get(normalizeLookup(role.nome));
    if (found) {
      if (snap && found.position >= snap.botTopPosition) {
        warnings.push(
          `O cargo existente "${role.nome}" está acima ou no mesmo nível do cargo do bot e não poderá ser gerenciado pelo bot.`
        );
      }
      operations.push({
        seq: ++seq,
        op: "role.skip",
        kind: "role",
        targetKey: role.key,
        label: `Cargo ${role.nome} (já existe)`,
        action: "skip",
        destructive: false,
        preset: role.preset,
        existingExternalId: found.id,
        payload: { ...role },
      });
    } else {
      rolesToCreateCount += 1;
      needsManageRoles = true;
      operations.push({
        seq: ++seq,
        op: "role.create",
        kind: "role",
        targetKey: role.key,
        label: `Criar cargo ${role.nome}`,
        action: "create",
        destructive: false,
        preset: role.preset,
        payload: { ...role },
      });
    }
  }

  const pendingChannelOps: Array<Omit<PlannedOperation, "seq">> = [];
  const pendingPermissionOps: Array<Omit<PlannedOperation, "seq">> = [];

  // 1. Cargos -> 2. Categorias -> (coleta canais e permissões para emitir em ordem estrita)
  for (const cat of discord.categorias) {
    const foundCat = existingCatByName.get(normalizeLookup(cat.nome));
    if (foundCat) {
      operations.push({
        seq: ++seq,
        op: "category.skip",
        kind: "category",
        targetKey: cat.key,
        label: `Categoria ${cat.nome} (já existe)`,
        action: "skip",
        destructive: false,
        existingExternalId: foundCat.id,
        payload: { key: cat.key, nome: cat.nome, privada: cat.privada },
      });
    } else {
      channelsToCreateCount += 1;
      needsManageChannels = true;
      operations.push({
        seq: ++seq,
        op: "category.create",
        kind: "category",
        targetKey: cat.key,
        label: `Criar categoria ${cat.nome}`,
        action: "create",
        destructive: false,
        payload: { key: cat.key, nome: cat.nome, privada: cat.privada },
      });
    }

    for (const ch of cat.canais) {
      const code = discordChannelTypeCode(ch.tipo);
      const foundCh = existingNonCatChannels.find(
        (ec) =>
          normalizeLookup(ec.name) === normalizeLookup(ch.nome) &&
          ec.type === code &&
          (!foundCat || ec.parent_id === foundCat.id)
      );

      if (foundCh) {
        pendingChannelOps.push({
          op: "channel.skip",
          kind: "channel",
          targetKey: ch.key,
          parentKey: cat.key,
          label: `Canal #${ch.nome} (já existe)`,
          action: "skip",
          destructive: false,
          preset: ch.preset,
          channelType: ch.tipo,
          existingExternalId: foundCh.id,
          payload: { ...ch, category_key: cat.key, category_privada: cat.privada },
        });
      } else {
        channelsToCreateCount += 1;
        needsManageChannels = true;
        pendingChannelOps.push({
          op: "channel.create",
          kind: "channel",
          targetKey: ch.key,
          parentKey: cat.key,
          label: `Criar canal ${ch.nome}`,
          action: "create",
          destructive: false,
          preset: ch.preset,
          channelType: ch.tipo,
          payload: { ...ch, category_key: cat.key, category_privada: cat.privada },
        });
      }

      if (cat.privada || ch.preset !== "membros") {
        needsManageRoles = true;
        pendingPermissionOps.push({
          op: "permissions.apply",
          kind: "permissions",
          targetKey: ch.key,
          parentKey: cat.key,
          label: `Aplicar predefinição "${ch.preset}" em ${ch.nome}`,
          action: "update",
          destructive: false,
          preset: ch.preset,
          payload: {
            channel_key: ch.key,
            preset: ch.preset,
            privada: cat.privada,
          },
        });
      }
    }
  }

  // 3. Todos os canais
  for (const chOp of pendingChannelOps) {
    operations.push({ ...chOp, seq: ++seq });
  }

  // 4. Permissões depois de todos os canais e cargos existirem
  for (const permOp of pendingPermissionOps) {
    operations.push({ ...permOp, seq: ++seq });
  }

  for (let i = 0; i < discord.mensagens.length; i += 1) {
    const msg = discord.mensagens[i];
    operations.push({
      seq: ++seq,
      op: "message.send",
      kind: "message",
      targetKey: `msg_${i + 1}_${msg.canal_key}`,
      parentKey: msg.canal_key,
      label: `Enviar mensagem (${msg.tipo}) em #${channelMap.get(msg.canal_key)?.nome ?? msg.canal_key}`,
      action: "create",
      destructive: false,
      payload: { ...msg },
    });
  }

  if (discord.configuracoes) {
    const targetLevel = verificationPresetToDiscordLevel(
      discord.configuracoes.verificacao
    );
    operations.push({
      seq: ++seq,
      op: "guild.configure",
      kind: "config",
      targetKey: "guild_config",
      label: `Configurar verificação (${discord.configuracoes.verificacao}) e notificações`,
      action: "update",
      destructive: false,
      payload: {
        ...discord.configuracoes,
        verification_level: targetLevel,
      },
    });
  }

  if (discord.voz?.salas_temporarias) {
    operations.push({
      seq: ++seq,
      op: "voice_lobby.configure",
      kind: "voice_lobby",
      targetKey: discord.voz.salas_temporarias.canal_lobby_key,
      label: `Ativar salas temporárias de voz (${discord.voz.salas_temporarias.padrao_nome})`,
      action: "create",
      destructive: false,
      payload: { ...discord.voz.salas_temporarias },
    });
  }

  for (let i = 0; i < discord.automacoes.length; i += 1) {
    const auto = discord.automacoes[i];
    operations.push({
      seq: ++seq,
      op: "automation.create",
      kind: "automation",
      targetKey: `auto_${i + 1}_${auto.template_id}`,
      label: `Criar automação: ${auto.nome ?? auto.template_id}`,
      action: "create",
      destructive: false,
      payload: { ...auto },
    });
  }

  for (const cmd of discord.comandos) {
    operations.push({
      seq: ++seq,
      op: "command.create",
      kind: "command",
      targetKey: `cmd_${cmd.gatilho.toLowerCase()}`,
      label: `Criar comando /${cmd.gatilho.toLowerCase()}`,
      action: "create",
      destructive: false,
      payload: { ...cmd },
    });
  }

  for (const dest of destructiveOps) {
    if (snap) {
      if (dest.op === "delete_role" || dest.op === "rename_role") {
        const targetRole = snap.roles.find((r) => r.id === dest.target_external_id);
        if (!targetRole) {
          errors.push(
            `Operação destrutiva ${dest.op}: cargo ${dest.target_external_id} não encontrado no servidor.`
          );
        } else if (targetRole.managed) {
          errors.push(
            `Cargo "${targetRole.name}" é gerenciado por integração/bot e não pode ser alterado.`
          );
        } else if (targetRole.position >= snap.botTopPosition) {
          errors.push(
            `O cargo do bot precisa estar ACIMA de "${targetRole.name}" para executar ${dest.op}.`
          );
        }
      } else {
        const targetCh = snap.channels.find((c) => c.id === dest.target_external_id);
        if (!targetCh) {
          errors.push(
            `Operação destrutiva ${dest.op}: canal ${dest.target_external_id} não encontrado no servidor.`
          );
        }
      }
    }

    operations.push({
      seq: ++seq,
      op: `destructive.${dest.op}`,
      kind: "destructive",
      targetKey: dest.target_external_id,
      label: `${dest.op}: ${dest.motivo}`,
      action: "destructive",
      destructive: true,
      existingExternalId: dest.target_external_id,
      payload: { ...dest },
    });
  }

  // 4. Valida limites absolutos do Discord e permissões do bot contra o snapshot real
  if (snap) {
    if (
      snap.existingChannelsCount + channelsToCreateCount >
      BLUEPRINT_LIMITS.discordMaxChannels
    ) {
      errors.push(
        `Limite do Discord excedido: servidor já tem ${snap.existingChannelsCount} canais e o plano cria ${channelsToCreateCount} (máximo ${BLUEPRINT_LIMITS.discordMaxChannels}).`
      );
    }
    if (
      snap.existingRolesCount + rolesToCreateCount >
      BLUEPRINT_LIMITS.discordMaxRoles
    ) {
      errors.push(
        `Limite do Discord excedido: servidor já tem ${snap.existingRolesCount} cargos e o plano cria ${rolesToCreateCount} (máximo ${BLUEPRINT_LIMITS.discordMaxRoles}).`
      );
    }
    if (needsManageChannels && !snap.botPermissions.canManageChannels) {
      errors.push(
        "O bot não tem permissão 'Gerenciar Canais' neste servidor. Ative em Configurações do Servidor → Cargos."
      );
    }
    if (needsManageRoles && !snap.botPermissions.canManageRoles) {
      errors.push(
        "O bot não tem permissão 'Gerenciar Cargos' neste servidor para criar cargos ou configurar permissões de canais."
      );
    }
    if (discord.mensagens.length > 0 && !snap.botPermissions.canSendMessages) {
      errors.push(
        "O bot não tem permissão 'Enviar Mensagens' neste servidor."
      );
    }
    if (discord.configuracoes && !snap.botPermissions.canManageGuild) {
      errors.push(
        "O bot não tem permissão 'Gerenciar Servidor' para aplicar configurações de verificação e canal do sistema."
      );
    }
  }

  const counts = {
    create: operations.filter((o) => o.action === "create").length,
    skip: operations.filter((o) => o.action === "skip").length,
    update: operations.filter((o) => o.action === "update").length,
    destructive: operations.filter((o) => o.action === "destructive").length,
    total: operations.length,
  };

  const actionable = counts.create + counts.update + counts.destructive;
  const estimatedSeconds = Math.max(2, Math.ceil(actionable * 1.2));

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
