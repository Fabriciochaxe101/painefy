export const BLUEPRINT_PRESETS = [
  "somente_leitura",
  "membros",
  "moderacao",
  "equipe_privado",
  "voz",
  "verificacao",
] as const;

export type BlueprintPreset = (typeof BLUEPRINT_PRESETS)[number];

export const VERIFICATION_PRESETS = [
  "nenhuma",
  "baixa",
  "media",
  "alta",
  "muito_alta",
] as const;

export type VerificationPreset = (typeof VERIFICATION_PRESETS)[number];

const bit = (n: number): bigint => BigInt(1) << BigInt(n);
const ZERO_PERM = BigInt(0);

// Bits oficiais de permissão do Discord (stringified BigInt para serialização segura)
export const DISCORD_PERM = {
  CREATE_INSTANT_INVITE: bit(0),
  VIEW_CHANNEL: bit(10),
  SEND_MESSAGES: bit(11),
  SEND_TTS_MESSAGES: bit(12),
  MANAGE_MESSAGES: bit(13),
  EMBED_LINKS: bit(14),
  ATTACH_FILES: bit(15),
  READ_MESSAGE_HISTORY: bit(16),
  MENTION_EVERYONE: bit(17),
  USE_EXTERNAL_EMOJIS: bit(18),
  CONNECT: bit(20),
  SPEAK: bit(21),
  MUTE_MEMBERS: bit(22),
  DEAFEN_MEMBERS: bit(23),
  MOVE_MEMBERS: bit(24),
  USE_VAD: bit(25),
  CHANGE_NICKNAME: bit(26),
  MANAGE_ROLES: bit(28),
  MANAGE_CHANNELS: bit(4),
  KICK_MEMBERS: bit(1),
  BAN_MEMBERS: bit(2),
  ADMINISTRATOR: bit(3),
  MANAGE_GUILD: bit(5),
  ADD_REACTIONS: bit(6),
  VIEW_AUDIT_LOG: bit(7),
  CREATE_PUBLIC_THREADS: bit(35),
  SEND_MESSAGES_IN_THREADS: bit(38),
  REQUEST_TO_SPEAK: bit(32),
  MODERATE_MEMBERS: bit(40),
} as const;

/**
 * Permissões proibidas para a IA:
 * - ADMINISTRATOR é sempre proibida para blueprints.
 * - MANAGE_GUILD, MENTION_EVERYONE e MANAGE_ROLES são proibidas em presets não-equipe
 *   (e mantidas fora até mesmo dos presets padrão da IA).
 */
export const FORBIDDEN_BLUEPRINT_PERM_BITS =
  DISCORD_PERM.ADMINISTRATOR |
  DISCORD_PERM.MANAGE_GUILD |
  DISCORD_PERM.MENTION_EVERYONE |
  DISCORD_PERM.MANAGE_ROLES;

export interface PresetDefinition {
  id: BlueprintPreset;
  label: string;
  description: string;
  isTeam: boolean;
  /** Bitfield de permissões quando o preset é aplicado a um CARGO */
  roleAllowBits: bigint;
  /** Overwrite para @everyone no canal/categoria */
  everyoneAllowBits: bigint;
  everyoneDenyBits: bigint;
  /** Overwrite concedido a cargos de equipe quando o canal é privado/restrito */
  teamAllowBits: bigint;
}

const BASE_READ_BITS =
  DISCORD_PERM.VIEW_CHANNEL | DISCORD_PERM.READ_MESSAGE_HISTORY | DISCORD_PERM.ADD_REACTIONS;

const BASE_MEMBER_TEXT_BITS =
  BASE_READ_BITS |
  DISCORD_PERM.SEND_MESSAGES |
  DISCORD_PERM.EMBED_LINKS |
  DISCORD_PERM.ATTACH_FILES |
  DISCORD_PERM.USE_EXTERNAL_EMOJIS |
  DISCORD_PERM.CREATE_PUBLIC_THREADS |
  DISCORD_PERM.SEND_MESSAGES_IN_THREADS;

const BASE_VOICE_BITS =
  DISCORD_PERM.VIEW_CHANNEL |
  DISCORD_PERM.CONNECT |
  DISCORD_PERM.SPEAK |
  DISCORD_PERM.USE_VAD |
  DISCORD_PERM.REQUEST_TO_SPEAK;

export const PRESET_DEFINITIONS: Record<BlueprintPreset, PresetDefinition> = {
  somente_leitura: {
    id: "somente_leitura",
    label: "Somente leitura",
    description: "Membros leem mensagens e reagem, mas não enviam texto nem criam tópicos.",
    isTeam: false,
    roleAllowBits: BASE_READ_BITS,
    everyoneAllowBits: BASE_READ_BITS,
    everyoneDenyBits:
      DISCORD_PERM.SEND_MESSAGES |
      DISCORD_PERM.CREATE_PUBLIC_THREADS |
      DISCORD_PERM.SEND_MESSAGES_IN_THREADS,
    teamAllowBits: BASE_MEMBER_TEXT_BITS | DISCORD_PERM.MANAGE_MESSAGES,
  },
  membros: {
    id: "membros",
    label: "Membros padrão",
    description: "Participação normal com texto, anexos, links e histórico.",
    isTeam: false,
    roleAllowBits: BASE_MEMBER_TEXT_BITS | BASE_VOICE_BITS | DISCORD_PERM.CHANGE_NICKNAME,
    everyoneAllowBits: BASE_MEMBER_TEXT_BITS,
    everyoneDenyBits: ZERO_PERM,
    teamAllowBits: BASE_MEMBER_TEXT_BITS | DISCORD_PERM.MANAGE_MESSAGES,
  },
  moderacao: {
    id: "moderacao",
    label: "Moderação (equipe)",
    description:
      "Permissões operacionais de moderação (apagar msgs, timeout, expulsar, banir e mover em voz). Sem Administrator/ManageGuild/ManageRoles.",
    isTeam: true,
    roleAllowBits:
      BASE_MEMBER_TEXT_BITS |
      BASE_VOICE_BITS |
      DISCORD_PERM.MANAGE_MESSAGES |
      DISCORD_PERM.KICK_MEMBERS |
      DISCORD_PERM.BAN_MEMBERS |
      DISCORD_PERM.MODERATE_MEMBERS |
      DISCORD_PERM.MUTE_MEMBERS |
      DISCORD_PERM.DEAFEN_MEMBERS |
      DISCORD_PERM.MOVE_MEMBERS,
    everyoneAllowBits: ZERO_PERM,
    everyoneDenyBits: DISCORD_PERM.VIEW_CHANNEL,
    teamAllowBits:
      BASE_MEMBER_TEXT_BITS | BASE_VOICE_BITS | DISCORD_PERM.MANAGE_MESSAGES,
  },
  equipe_privado: {
    id: "equipe_privado",
    label: "Equipe privada",
    description: "Acesso oculto de @everyone e liberado apenas para cargos de equipe.",
    isTeam: true,
    roleAllowBits: BASE_MEMBER_TEXT_BITS | BASE_VOICE_BITS,
    everyoneAllowBits: ZERO_PERM,
    everyoneDenyBits: DISCORD_PERM.VIEW_CHANNEL,
    teamAllowBits: BASE_MEMBER_TEXT_BITS | BASE_VOICE_BITS | DISCORD_PERM.MANAGE_MESSAGES,
  },
  voz: {
    id: "voz",
    label: "Voz e palco",
    description: "Conectar, falar, usar detecção de voz e pedir fala em palco.",
    isTeam: false,
    roleAllowBits: BASE_VOICE_BITS,
    everyoneAllowBits: BASE_VOICE_BITS,
    everyoneDenyBits: ZERO_PERM,
    teamAllowBits:
      BASE_VOICE_BITS |
      DISCORD_PERM.MUTE_MEMBERS |
      DISCORD_PERM.DEAFEN_MEMBERS |
      DISCORD_PERM.MOVE_MEMBERS,
  },
  verificacao: {
    id: "verificacao",
    label: "Canal de verificação",
    description: "Membros visualizam regras e clicam em botões de verificação, sem enviar texto livre.",
    isTeam: false,
    roleAllowBits: BASE_READ_BITS,
    everyoneAllowBits: BASE_READ_BITS,
    everyoneDenyBits:
      DISCORD_PERM.SEND_MESSAGES |
      DISCORD_PERM.CREATE_PUBLIC_THREADS |
      DISCORD_PERM.SEND_MESSAGES_IN_THREADS |
      DISCORD_PERM.ADD_REACTIONS,
    teamAllowBits: BASE_MEMBER_TEXT_BITS | DISCORD_PERM.MANAGE_MESSAGES,
  },
};

export function isTeamPreset(preset: BlueprintPreset): boolean {
  return PRESET_DEFINITIONS[preset].isTeam;
}

/**
 * Traduz um preset para string BigInt de permissões do Discord,
 * garantindo em tempo de execução que nenhum bit proibido seja emitido.
 */
export function resolveDiscordRolePermissionString(preset: BlueprintPreset): string {
  const def = PRESET_DEFINITIONS[preset];
  const safeBits = def.roleAllowBits & ~FORBIDDEN_BLUEPRINT_PERM_BITS;
  return safeBits.toString();
}

export function resolveDiscordChannelOverwrites(
  preset: BlueprintPreset,
  isPrivateCategory: boolean,
  guildId: string,
  teamRoleIds: string[]
): Array<{ id: string; type: 0; allow: string; deny: string }> {
  const def = PRESET_DEFINITIONS[preset];
  const overwrites: Array<{ id: string; type: 0; allow: string; deny: string }> = [];

  const denyEveryone = isPrivateCategory
    ? def.everyoneDenyBits | DISCORD_PERM.VIEW_CHANNEL
    : def.everyoneDenyBits;
  const allowEveryone = isPrivateCategory
    ? def.everyoneAllowBits & ~DISCORD_PERM.VIEW_CHANNEL
    : def.everyoneAllowBits;

  if (denyEveryone !== ZERO_PERM || allowEveryone !== ZERO_PERM) {
    overwrites.push({
      id: guildId,
      type: 0,
      allow: (allowEveryone & ~FORBIDDEN_BLUEPRINT_PERM_BITS).toString(),
      deny: denyEveryone.toString(),
    });
  }

  if (isPrivateCategory || preset === "equipe_privado" || preset === "moderacao") {
    const safeTeamAllow = (def.teamAllowBits & ~FORBIDDEN_BLUEPRINT_PERM_BITS).toString();
    for (const roleId of teamRoleIds) {
      overwrites.push({
        id: roleId,
        type: 0,
        allow: safeTeamAllow,
        deny: "0",
      });
    }
  }

  return overwrites;
}

export function verificationPresetToDiscordLevel(
  preset: VerificationPreset
): 0 | 1 | 2 | 3 | 4 {
  switch (preset) {
    case "nenhuma":
      return 0;
    case "baixa":
      return 1;
    case "media":
      return 2;
    case "alta":
      return 3;
    case "muito_alta":
      return 4;
  }
}

const STRIP_MENTIONS_AND_LINKS_RE =
  /(@everyone|@here|<@!?\d+>|<@&\d+>|<#\d+>|https?:\/\/\S+|discord\.gg\/\S+|t\.me\/\S+)/gi;

/**
 * Sanitiza nomes livres (cargos, categorias, títulos) removendo @everyone, menções,
 * links e caracteres de controle.
 */
export function sanitizeDiscordLabel(raw: string, maxLen = 100): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(STRIP_MENTIONS_AND_LINKS_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, maxLen).trim();
}

/**
 * Sanitiza nomes de canais de texto/fórum/anúncios conforme regras do Discord (kebab-case)
 * e também remove caracteres inválidos em canais de voz/palco mantendo legibilidade.
 */
export function sanitizeDiscordChannelName(
  raw: string,
  tipo: "texto" | "voz" | "palco" | "forum" | "anuncios"
): string {
  const noDangerous = sanitizeDiscordLabel(raw, 100);
  if (tipo === "voz" || tipo === "palco") {
    const voiceClean = noDangerous
      .replace(/[#@`]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);
    return voiceClean || "sala-de-voz";
  }

  const slug = noDangerous
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\-_\s]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);

  return slug || "canal";
}

export function sanitizeBlueprintText(raw: string, maxLen = 1800): string {
  return raw
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/@everyone/gi, "[everyone]")
    .replace(/@here/gi, "[here]")
    .trim()
    .slice(0, maxLen);
}

/**
 * Higieniza textos externos vindos do Discord/Telegram (ex.: nomes e tópicos de canais já
 * existentes) para evitar prompt injection ao enviar estrutura para LLMs ou UI.
 */
export function sanitizeUntrustedServerString(raw: unknown, maxLen = 80): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/```/g, "")
    .replace(/@everyone|@here/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}
