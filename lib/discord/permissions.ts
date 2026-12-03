export type DiscordPermissionGroup = "Geral" | "Texto" | "Moderação" | "Voz";

export interface DiscordPermissionMeta {
  key: string;
  label: string;
  description: string;
  group: DiscordPermissionGroup;
  bit: bigint;
  dangerous?: boolean;
  dangerReason?: string;
}

const b = (n: number) => BigInt(1) << BigInt(n);

export const DISCORD_ADMIN_BIT = b(3);

export const DISCORD_PERMISSION_CATALOG: readonly DiscordPermissionMeta[] = [
  {
    key: "ADMINISTRATOR",
    label: "Administrador",
    description:
      "Concede todas as permissões do servidor e ignora restrições de canais.",
    group: "Geral",
    bit: b(3),
    dangerous: true,
    dangerReason:
      "Ignora todas as travas por canal e permite alterar qualquer configuração do servidor.",
  },
  {
    key: "MANAGE_GUILD",
    label: "Gerenciar servidor",
    description: "Altera nome, região, convites e configurações gerais do servidor.",
    group: "Geral",
    bit: b(5),
    dangerous: true,
    dangerReason: "Permite alterar configurações centrais e convidar integrações.",
  },
  {
    key: "MANAGE_ROLES",
    label: "Gerenciar cargos",
    description: "Cria, edita e atribui cargos abaixo do cargo mais alto.",
    group: "Geral",
    bit: b(28),
    dangerous: true,
    dangerReason: "Permite elevar permissões de outros membros abaixo na hierarquia.",
  },
  {
    key: "MANAGE_CHANNELS",
    label: "Gerenciar canais",
    description: "Cria, renomeia, reordena e exclui canais e categorias.",
    group: "Geral",
    bit: b(4),
    dangerous: true,
    dangerReason: "Permite excluir canais e alterar visibilidade de categorias.",
  },
  {
    key: "MANAGE_WEBHOOKS",
    label: "Gerenciar webhooks",
    description: "Cria, edita e remove webhooks de canais.",
    group: "Geral",
    bit: b(29),
    dangerous: true,
    dangerReason: "Permite enviar mensagens automatizadas via webhooks externos.",
  },
  {
    key: "VIEW_AUDIT_LOG",
    label: "Ver o registro de auditoria",
    description: "Consulta ações administrativas no registro de auditoria do Discord.",
    group: "Geral",
    bit: b(7),
  },
  {
    key: "CREATE_INSTANT_INVITE",
    label: "Criar convite",
    description: "Gera links de convite para novos membros.",
    group: "Geral",
    bit: b(0),
  },
  {
    key: "VIEW_CHANNEL",
    label: "Ver canais",
    description: "Permite visualizar o canal e ler mensagens.",
    group: "Texto",
    bit: b(10),
  },
  {
    key: "SEND_MESSAGES",
    label: "Enviar mensagens e criar postagens",
    description: "Envia mensagens de texto nos canais e cria postagens em fóruns.",
    group: "Texto",
    bit: b(11),
  },
  {
    key: "EMBED_LINKS",
    label: "Inserir links",
    description: "Exibe prévias e cartões integrados (embeds) em mensagens.",
    group: "Texto",
    bit: b(14),
  },
  {
    key: "ATTACH_FILES",
    label: "Anexar arquivos",
    description: "Envia imagens, vídeos e documentos.",
    group: "Texto",
    bit: b(15),
  },
  {
    key: "READ_MESSAGE_HISTORY",
    label: "Ver histórico de mensagens",
    description: "Lê mensagens anteriores enviadas nos canais.",
    group: "Texto",
    bit: b(16),
  },
  {
    key: "ADD_REACTIONS",
    label: "Adicionar reações",
    description: "Reage com emojis em mensagens.",
    group: "Texto",
    bit: b(6),
  },
  {
    key: "USE_EXTERNAL_EMOJIS",
    label: "Usar emojis externos",
    description: "Usa emojis de outros servidores.",
    group: "Texto",
    bit: b(18),
  },
  {
    key: "CREATE_PUBLIC_THREADS",
    label: "Criar tópicos públicos",
    description: "Abre threads públicas nos canais de texto.",
    group: "Texto",
    bit: b(35),
  },
  {
    key: "SEND_MESSAGES_IN_THREADS",
    label: "Enviar mensagens em tópicos e postagens",
    description: "Responde dentro de tópicos e postagens de fórum.",
    group: "Texto",
    bit: b(38),
  },
  {
    key: "MANAGE_THREADS",
    label: "Gerenciar tópicos e postagens",
    description: "Arquiva, tranca ou remove tópicos e postagens.",
    group: "Texto",
    bit: b(34),
  },
  {
    key: "MENTION_EVERYONE",
    label: "Mencionar @everyone, @here e todos os cargos",
    description: "Notifica todos os membros do servidor.",
    group: "Texto",
    bit: b(17),
    dangerous: true,
    dangerReason: "Risco de spam/abuso de notificações em massa.",
  },
  {
    key: "MANAGE_MESSAGES",
    label: "Gerenciar mensagens",
    description: "Exclui ou remove anexos de mensagens de outros membros.",
    group: "Moderação",
    bit: b(13),
  },
  {
    key: "MODERATE_MEMBERS",
    label: "Membros de castigo",
    description: "Silencia membros temporariamente no servidor.",
    group: "Moderação",
    bit: b(40),
  },
  {
    key: "KICK_MEMBERS",
    label: "Expulsar, aprovar e rejeitar membros",
    description: "Remove, aprova ou rejeita membros do servidor.",
    group: "Moderação",
    bit: b(1),
  },
  {
    key: "BAN_MEMBERS",
    label: "Banir membros",
    description: "Bane membros permanentemente e remove mensagens.",
    group: "Moderação",
    bit: b(2),
    dangerous: true,
    dangerReason: "Ação destrutiva irreversível sem desbanimento manual.",
  },
  {
    key: "CONNECT",
    label: "Conectar (Voz)",
    description: "Entra em canais de voz.",
    group: "Voz",
    bit: b(20),
  },
  {
    key: "SPEAK",
    label: "Falar (Voz)",
    description: "Transmite áudio em canais de voz.",
    group: "Voz",
    bit: b(21),
  },
  {
    key: "MUTE_MEMBERS",
    label: "Silenciar em Voz",
    description: "Muta membros em canais de voz.",
    group: "Voz",
    bit: b(22),
  },
  {
    key: "DEAFEN_MEMBERS",
    label: "Ensurdecer em Voz",
    description: "Impede membros de ouvir em canais de voz.",
    group: "Voz",
    bit: b(23),
  },
  {
    key: "MOVE_MEMBERS",
    label: "Mover Membros",
    description: "Move membros entre canais de voz.",
    group: "Voz",
    bit: b(24),
  },
];

export const ALL_DISCORD_PERMISSION_BITS: bigint =
  DISCORD_PERMISSION_CATALOG.reduce((acc, p) => acc | p.bit, BigInt(0));

export interface DiscordRoleData {
  id: string;
  name: string;
  color: number;
  position: number;
  permissions: string;
  managed?: boolean;
  hoist?: boolean;
  mentionable?: boolean;
}

export interface DiscordOverwriteData {
  id: string;
  type: 0 | 1; // 0 = role, 1 = member
  allow: string;
  deny: string;
}

export interface DiscordChannelPermData {
  id: string;
  name: string;
  type: number;
  parent_id: string | null;
  position: number;
  permission_overwrites: DiscordOverwriteData[];
}

export function parsePermBits(value: string | bigint | null | undefined): bigint {
  if (typeof value === "bigint") return value;
  if (!value) return BigInt(0);
  try {
    return BigInt(value);
  } catch {
    return BigInt(0);
  }
}

export function hasPermBit(
  bits: string | bigint,
  flag: bigint
): boolean {
  const parsed = parsePermBits(bits);
  if ((parsed & DISCORD_ADMIN_BIT) === DISCORD_ADMIN_BIT) return true;
  return (parsed & flag) === flag;
}

export function hasRawPermBit(
  bits: string | bigint,
  flag: bigint
): boolean {
  const parsed = parsePermBits(bits);
  return (parsed & flag) === flag;
}

export function decodePermissionKeys(bits: string | bigint): string[] {
  const parsed = parsePermBits(bits);
  const isAdmin = (parsed & DISCORD_ADMIN_BIT) === DISCORD_ADMIN_BIT;
  if (isAdmin) {
    return DISCORD_PERMISSION_CATALOG.map((p) => p.key);
  }
  return DISCORD_PERMISSION_CATALOG.filter(
    (p) => (parsed & p.bit) === p.bit
  ).map((p) => p.key);
}

export function encodePermissionKeys(keys: string[]): string {
  const keySet = new Set(keys);
  let total = BigInt(0);
  for (const perm of DISCORD_PERMISSION_CATALOG) {
    if (keySet.has(perm.key)) {
      total |= perm.bit;
    }
  }
  return total.toString();
}

export function findDangerousPermissions(bits: string | bigint): DiscordPermissionMeta[] {
  const parsed = parsePermBits(bits);
  return DISCORD_PERMISSION_CATALOG.filter(
    (p) => p.dangerous && (parsed & p.bit) === p.bit
  );
}

/**
 * Calcula as permissões base no servidor para um conjunto de cargos (sempre inclui @everyone = guildId).
 */
export function computeBaseGuildPermissions(
  guildId: string,
  roles: DiscordRoleData[],
  memberRoleIds: string[]
): bigint {
  const targetSet = new Set(memberRoleIds);
  targetSet.add(guildId);

  let perms = BigInt(0);
  for (const role of roles) {
    if (targetSet.has(role.id)) {
      perms |= parsePermBits(role.permissions);
    }
  }
  if ((perms & DISCORD_ADMIN_BIT) === DISCORD_ADMIN_BIT) {
    return ALL_DISCORD_PERMISSION_BITS;
  }
  return perms;
}

/**
 * Calcula as permissões efetivas finais de um membro ou cargo em um canal,
 * seguindo estritamente a ordem oficial do Discord:
 * 1. Base (@everyone + cargos) -> se ADMINISTRATOR, retorna todas.
 * 2. Sobrescrita de @everyone no canal.
 * 3. Combinação (OR) das sobrescritas dos cargos no canal.
 * 4. Sobrescrita específica do membro no canal (se memberId informado).
 */
export function computeChannelEffectivePermissions(params: {
  guildId: string;
  roles: DiscordRoleData[];
  memberRoleIds: string[];
  memberId?: string | null;
  overwrites: DiscordOverwriteData[];
}): {
  effectiveBits: bigint;
  isAdministrator: boolean;
  steps: Array<{ source: string; allowedKeys: string[]; deniedKeys: string[] }>;
} {
  const { guildId, roles, memberRoleIds, memberId, overwrites } = params;
  const roleSet = new Set(memberRoleIds);
  roleSet.add(guildId);

  let perms = computeBaseGuildPermissions(guildId, roles, memberRoleIds);
  const steps: Array<{
    source: string;
    allowedKeys: string[];
    deniedKeys: string[];
  }> = [];

  if ((perms & DISCORD_ADMIN_BIT) === DISCORD_ADMIN_BIT) {
    steps.push({
      source: "Administrador no servidor (ignora restrições de canal)",
      allowedKeys: DISCORD_PERMISSION_CATALOG.map((p) => p.key),
      deniedKeys: [],
    });
    return {
      effectiveBits: ALL_DISCORD_PERMISSION_BITS,
      isAdministrator: true,
      steps,
    };
  }

  // 1) @everyone overwrite
  const everyoneOw = overwrites.find((o) => o.id === guildId);
  if (everyoneOw) {
    const allow = parsePermBits(everyoneOw.allow);
    const deny = parsePermBits(everyoneOw.deny);
    perms = (perms & ~deny) | allow;
    steps.push({
      source: "Sobrescrita de @everyone no canal",
      allowedKeys: DISCORD_PERMISSION_CATALOG.filter((p) => (allow & p.bit) === p.bit).map((p) => p.key),
      deniedKeys: DISCORD_PERMISSION_CATALOG.filter((p) => (deny & p.bit) === p.bit).map((p) => p.key),
    });
  }

  // 2) Role overwrites (combinadas por OR)
  let roleAllow = BigInt(0);
  let roleDeny = BigInt(0);
  for (const ow of overwrites) {
    if (ow.type === 0 && ow.id !== guildId && roleSet.has(ow.id)) {
      roleAllow |= parsePermBits(ow.allow);
      roleDeny |= parsePermBits(ow.deny);
    }
  }
  if (roleAllow !== BigInt(0) || roleDeny !== BigInt(0)) {
    perms = (perms & ~roleDeny) | roleAllow;
    steps.push({
      source: "Sobrescritas dos cargos selecionados",
      allowedKeys: DISCORD_PERMISSION_CATALOG.filter((p) => (roleAllow & p.bit) === p.bit).map((p) => p.key),
      deniedKeys: DISCORD_PERMISSION_CATALOG.filter((p) => (roleDeny & p.bit) === p.bit).map((p) => p.key),
    });
  }

  // 3) Member overwrite
  if (memberId) {
    const memberOw = overwrites.find((o) => o.type === 1 && o.id === memberId);
    if (memberOw) {
      const allow = parsePermBits(memberOw.allow);
      const deny = parsePermBits(memberOw.deny);
      perms = (perms & ~deny) | allow;
      steps.push({
        source: "Sobrescrita específica do membro",
        allowedKeys: DISCORD_PERMISSION_CATALOG.filter((p) => (allow & p.bit) === p.bit).map((p) => p.key),
        deniedKeys: DISCORD_PERMISSION_CATALOG.filter((p) => (deny & p.bit) === p.bit).map((p) => p.key),
      });
    }
  }

  return { effectiveBits: perms, isAdministrator: false, steps };
}

export function compareTwoRoles(
  roleA: DiscordRoleData,
  roleB: DiscordRoleData
): {
  onlyInA: DiscordPermissionMeta[];
  onlyInB: DiscordPermissionMeta[];
  inBoth: DiscordPermissionMeta[];
  hierarchyRelation: "A_above_B" | "B_above_A" | "same";
} {
  const bitsA = parsePermBits(roleA.permissions);
  const bitsB = parsePermBits(roleB.permissions);
  const onlyInA: DiscordPermissionMeta[] = [];
  const onlyInB: DiscordPermissionMeta[] = [];
  const inBoth: DiscordPermissionMeta[] = [];

  for (const p of DISCORD_PERMISSION_CATALOG) {
    const hasA = (bitsA & p.bit) === p.bit;
    const hasB = (bitsB & p.bit) === p.bit;
    if (hasA && hasB) inBoth.push(p);
    else if (hasA) onlyInA.push(p);
    else if (hasB) onlyInB.push(p);
  }

  const hierarchyRelation =
    roleA.position > roleB.position
      ? "A_above_B"
      : roleB.position > roleA.position
        ? "B_above_A"
        : "same";

  return { onlyInA, onlyInB, inBoth, hierarchyRelation };
}

export function areOverwritesEqual(
  a: DiscordOverwriteData[],
  b: DiscordOverwriteData[]
): boolean {
  if (a.length !== b.length) return false;
  const sortFn = (x: DiscordOverwriteData, y: DiscordOverwriteData) =>
    `${x.type}:${x.id}`.localeCompare(`${y.type}:${y.id}`);
  const sa = [...a].sort(sortFn);
  const sb = [...b].sort(sortFn);
  return sa.every(
    (item, idx) =>
      item.id === sb[idx].id &&
      item.type === sb[idx].type &&
      parsePermBits(item.allow) === parsePermBits(sb[idx].allow) &&
      parsePermBits(item.deny) === parsePermBits(sb[idx].deny)
  );
}

const PRIVATE_CHANNEL_NAME_RE =
  /(admin|mod|moderacao|staff|equipe|log|logs|auditoria|privado|vip|financeiro)/i;

export function detectChannelSecurityIssues(
  guildId: string,
  channel: DiscordChannelPermData,
  categoryMap: Map<string, DiscordChannelPermData>
): Array<{ severity: "warning" | "critical"; message: string }> {
  const issues: Array<{ severity: "warning" | "critical"; message: string }> =
    [];

  const parent = channel.parent_id ? categoryMap.get(channel.parent_id) : null;
  if (
    parent &&
    !areOverwritesEqual(
      channel.permission_overwrites,
      parent.permission_overwrites
    )
  ) {
    issues.push({
      severity: "warning",
      message: `Permissões dessincronizadas com a categoria "${parent.name}".`,
    });
  }

  const everyoneOw = channel.permission_overwrites.find(
    (o) => o.id === guildId
  );
  if (everyoneOw) {
    const allow = parsePermBits(everyoneOw.allow);
    const deny = parsePermBits(everyoneOw.deny);
    const viewBit = b(10);
    const manageMsgsBit = b(13);
    const mentionBit = b(17);

    if (
      PRIVATE_CHANNEL_NAME_RE.test(channel.name) &&
      (deny & viewBit) !== viewBit
    ) {
      issues.push({
        severity: "critical",
        message: `Canal sensível "${channel.name}" não bloqueia "Ver Canal" para @everyone.`,
      });
    }
    if ((allow & manageMsgsBit) === manageMsgsBit) {
      issues.push({
        severity: "critical",
        message: `@everyone pode gerenciar/apagar mensagens em "${channel.name}".`,
      });
    }
    if ((allow & mentionBit) === mentionBit) {
      issues.push({
        severity: "warning",
        message: `@everyone pode mencionar @everyone/@here em "${channel.name}".`,
      });
    }
  }

  return issues;
}

export interface SnapshotDiffResult {
  addedRoles: DiscordRoleData[];
  removedRoles: DiscordRoleData[];
  modifiedRoles: Array<{
    id: string;
    name: string;
    changes: string[];
  }>;
  modifiedChannels: Array<{
    id: string;
    name: string;
    overwritesChanged: boolean;
    parentChanged: boolean;
  }>;
}

export function computeSnapshotDiff(
  sourceRoles: DiscordRoleData[],
  targetRoles: DiscordRoleData[],
  sourceChannels: DiscordChannelPermData[],
  targetChannels: DiscordChannelPermData[]
): SnapshotDiffResult {
  const targetRoleMap = new Map(targetRoles.map((r) => [r.id, r]));
  const sourceRoleMap = new Map(sourceRoles.map((r) => [r.id, r]));

  const addedRoles = sourceRoles.filter((r) => !targetRoleMap.has(r.id));
  const removedRoles = targetRoles.filter((r) => !sourceRoleMap.has(r.id));
  const modifiedRoles: SnapshotDiffResult["modifiedRoles"] = [];

  for (const sr of sourceRoles) {
    const tr = targetRoleMap.get(sr.id);
    if (!tr) continue;
    const changes: string[] = [];
    if (sr.name !== tr.name) changes.push(`Nome: "${tr.name}" → "${sr.name}"`);
    if (sr.color !== tr.color) changes.push("Cor alterada");
    if (sr.position !== tr.position)
      changes.push(`Posição: ${tr.position} → ${sr.position}`);
    if (parsePermBits(sr.permissions) !== parsePermBits(tr.permissions))
      changes.push("Permissões alteradas");
    if (changes.length > 0) {
      modifiedRoles.push({ id: sr.id, name: sr.name, changes });
    }
  }

  const targetChanMap = new Map(targetChannels.map((c) => [c.id, c]));
  const modifiedChannels: SnapshotDiffResult["modifiedChannels"] = [];
  for (const sc of sourceChannels) {
    const tc = targetChanMap.get(sc.id);
    if (!tc) continue;
    const overwritesChanged = !areOverwritesEqual(
      sc.permission_overwrites ?? [],
      tc.permission_overwrites ?? []
    );
    const parentChanged = (sc.parent_id ?? null) !== (tc.parent_id ?? null);
    if (overwritesChanged || parentChanged) {
      modifiedChannels.push({
        id: sc.id,
        name: sc.name,
        overwritesChanged,
        parentChanged,
      });
    }
  }

  return { addedRoles, removedRoles, modifiedRoles, modifiedChannels };
}
