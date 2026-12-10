import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  REST,
  Routes,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
} from "discord.js";
import { formatDiscordError } from "./errors.js";
import { emitEvent } from "./events.js";
import { tryHandleDiscordFlowSlashCommand } from "./flows.js";
import { workerCaches, WorkerSmartCache } from "./cache.js";
import { normalizeGuildMember, upsertDiscordIdentity } from "./members.js";
import type { CommunityTaskQueue } from "./queue.js";

export interface CommandEmbedConfig {
  title?: string;
  description?: string;
  color?: string;
  url?: string;
  image_url?: string;
  thumbnail_url?: string;
  footer?: string;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
}

export interface CommandComponentsConfig {
  colunas?: number;
  buttons?: Array<{
    label: string;
    style?: "primary" | "secondary" | "success" | "danger" | "link";
    url?: string;
    reply_text?: string;
    role_id?: string;
    emoji?: string;
  }>;
}

export interface CachedCommand {
  id: string;
  community_id: string;
  trigger: string;
  response_text: string;
  platform_scope: "all" | "discord" | "telegram";
  description?: string | null;
  ephemeral?: boolean;
  embed_config?: CommandEmbedConfig | null;
  components_config?: CommandComponentsConfig | null;
  cooldown_seconds?: number;
  allowed_role_ids?: string[];
  allowed_channel_ids?: string[];
  aliases?: string[];
  allow_dm?: boolean;
}

const commandCooldowns = new Map<string, number>();

export function checkDiscordCommandAccess(
  cmd: CachedCommand,
  ctx: { userId: string; channelId?: string | null; roleIds: string[]; isDm?: boolean }
): { ok: true } | { ok: false; reason: string } {
  if (cmd.allow_dm === false && ctx.isDm) {
    return { ok: false, reason: "Este comando não está habilitado em mensagens privadas." };
  }
  if (
    !ctx.isDm &&
    Array.isArray(cmd.allowed_channel_ids) &&
    cmd.allowed_channel_ids.length > 0 &&
    ctx.channelId &&
    !cmd.allowed_channel_ids.includes(ctx.channelId)
  ) {
    return { ok: false, reason: "Este comando não pode ser usado neste canal." };
  }
  if (
    Array.isArray(cmd.allowed_role_ids) &&
    cmd.allowed_role_ids.length > 0 &&
    !ctx.roleIds.some((r) => cmd.allowed_role_ids!.includes(r))
  ) {
    return { ok: false, reason: "Você não possui o cargo necessário para este comando." };
  }
  const cdSec = Number(cmd.cooldown_seconds ?? 0);
  if (cdSec > 0) {
    const key = `${cmd.id}:${ctx.userId}`;
    const now = Date.now();
    const until = commandCooldowns.get(key) ?? 0;
    if (now < until) {
      const waitSec = Math.max(1, Math.ceil((until - now) / 1000));
      return { ok: false, reason: `Aguarde ${waitSec}s para usar este comando novamente.` };
    }
    commandCooldowns.set(key, now + cdSec * 1000);
  }
  return { ok: true };
}

function mapDiscordButtonStyle(style?: string): ButtonStyle {
  switch (style) {
    case "secondary":
      return ButtonStyle.Secondary;
    case "success":
      return ButtonStyle.Success;
    case "danger":
      return ButtonStyle.Danger;
    case "link":
      return ButtonStyle.Link;
    default:
      return ButtonStyle.Primary;
  }
}

export function buildDiscordCommandReplyPayload(cmd: CachedCommand): {
  content?: string;
  embeds?: EmbedBuilder[];
  components?: ActionRowBuilder<ButtonBuilder>[];
} {
  const payload: {
    content?: string;
    embeds?: EmbedBuilder[];
    components?: ActionRowBuilder<ButtonBuilder>[];
  } = {};

  if (cmd.response_text?.trim()) {
    payload.content = cmd.response_text.slice(0, 2000);
  }

  if (cmd.embed_config) {
    const e = cmd.embed_config;
    const eb = new EmbedBuilder();
    if (e.title) eb.setTitle(e.title.slice(0, 256));
    if (e.description) eb.setDescription(e.description.slice(0, 4000));
    if (e.color && /^#[0-9a-fA-F]{6}$/.test(e.color)) {
      eb.setColor(Number.parseInt(e.color.slice(1), 16));
    }
    if (e.url) eb.setURL(e.url);
    if (e.image_url) eb.setImage(e.image_url);
    if (e.thumbnail_url) eb.setThumbnail(e.thumbnail_url);
    if (e.footer) eb.setFooter({ text: e.footer.slice(0, 256) });
    if (Array.isArray(e.fields) && e.fields.length > 0) {
      eb.addFields(
        e.fields.slice(0, 25).map((f) => ({
          name: f.name.slice(0, 256),
          value: f.value.slice(0, 1024),
          inline: Boolean(f.inline),
        }))
      );
    }
    payload.embeds = [eb];
  }

  if (cmd.components_config?.buttons && cmd.components_config.buttons.length > 0) {
    const cols = Math.max(1, Math.min(5, Number(cmd.components_config.colunas ?? 2)));
    const rows: ActionRowBuilder<ButtonBuilder>[] = [];
    const btns = cmd.components_config.buttons.slice(0, 15);
    for (let i = 0; i < btns.length && rows.length < 5; i += cols) {
      const slice = btns.slice(i, i + cols);
      const row = new ActionRowBuilder<ButtonBuilder>();
      slice.forEach((b, offset) => {
        const idx = i + offset;
        const builder = new ButtonBuilder()
          .setLabel(b.label.slice(0, 80))
          .setStyle(mapDiscordButtonStyle(b.style));
        if (b.emoji) {
          try {
            builder.setEmoji(b.emoji);
          } catch {
            // Ignora emoji invalido
          }
        }
        if (b.style === "link" && b.url) {
          builder.setURL(b.url);
        } else {
          builder.setCustomId(`cmd_btn:${cmd.id}:${idx}`);
        }
        row.addComponents(builder);
      });
      rows.push(row);
    }
    if (rows.length > 0) {
      payload.components = rows;
    }
  }

  if (!payload.content && !payload.embeds?.length) {
    payload.content = "Comando executado.";
  }

  return payload;
}

const COMMANDS_CACHE_TTL_MS = 5 * 60_000;
const commandsCache = new WorkerSmartCache<CachedCommand[]>({
  name: "worker:commands",
  maxEntries: 500,
  defaultTtlMs: COMMANDS_CACHE_TTL_MS,
});
const lastSlashFingerprint = new Map<string, string>();

export function invalidateCommandsCache(communityId?: string): void {
  if (communityId) {
    commandsCache.invalidate(communityId);
    return;
  }
  commandsCache.clear();
}

export async function getEnabledDiscordCommands(
  admin: SupabaseClient,
  communityId: string
): Promise<CachedCommand[]> {
  return commandsCache.getOrLoad(communityId, async () => {
    const { data, error } = await admin
      .from("commands")
      .select("*")
      .eq("community_id", communityId)
      .eq("enabled", true)
      .in("platform_scope", ["all", "discord"]);

    if (error) {
      console.error(
        `[Worker] Erro ao buscar comandos da comunidade ${communityId}:`,
        error.message
      );
      return [];
    }

    return (data ?? []) as CachedCommand[];
  });
}

/**
 * Compara o início da mensagem com o trigger sem diferenciar maiúsculas/minúsculas,
 * exigindo palavra inteira (fim da string ou espaço após o gatilho).
 */
export function matchCommandTrigger(
  content: string,
  commands: CachedCommand[]
): CachedCommand | null {
  const trimmed = content.trim();
  if (!trimmed) return null;

  const candidates: Array<{ trigger: string; cmd: CachedCommand }> = [];
  for (const cmd of commands) {
    const trigs = [cmd.trigger, ...(Array.isArray(cmd.aliases) ? cmd.aliases : [])];
    for (const raw of trigs) {
      const t = String(raw ?? "").trim();
      if (t) candidates.push({ trigger: t, cmd });
    }
  }

  candidates.sort((a, b) => b.trigger.length - a.trigger.length);

  for (const { trigger, cmd } of candidates) {
    if (
      trimmed.length >= trigger.length &&
      trimmed.slice(0, trigger.length).toLowerCase() === trigger.toLowerCase()
    ) {
      const nextChar = trimmed[trigger.length];
      if (nextChar === undefined || /\s/.test(nextChar)) {
        return cmd;
      }
    }
  }

  return null;
}

/**
 * Sincroniza comandos com prefixo "/" como Slash Commands nativos da guild no Discord.
 */
export async function syncGuildSlashCommands(
  admin: SupabaseClient,
  client: Client,
  queue: CommunityTaskQueue,
  guildId: string,
  botToken?: string | null,
  options?: { forceRefresh?: boolean }
): Promise<void> {
  if (!client.user) return;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("platform", "discord")
    .eq("external_id", guild.id)
    .maybeSingle();

  if (!community) return;

  if (options?.forceRefresh) {
    invalidateCommandsCache(community.id);
    workerCaches.flowTriggers.invalidate(
      `${community.workspace_id}:${community.id}`
    );
  }
  const flowCacheKey = `${community.workspace_id}:${community.id}`;
  const [commands, flowTriggers] = await Promise.all([
    getEnabledDiscordCommands(admin, community.id),
    workerCaches.flowTriggers.getOrLoad(flowCacheKey, async () => {
      const { data } = await admin
        .from("flows")
        .select("nome, gatilho")
        .eq("workspace_id", community.workspace_id)
        .eq("status", "ativo")
        .or(`community_id.eq.${community.id},community_id.is.null`);
      return (data ?? []) as Array<{ nome: string; gatilho: unknown }>;
    }),
  ]);

  const cmdMap = new Map<string, { name: string; description: string }>();
  for (const cmd of commands) {
    const trigs = [cmd.trigger, ...(Array.isArray(cmd.aliases) ? cmd.aliases : [])];
    for (const rawTrig of trigs) {
      const raw = String(rawTrig ?? "").trim();
      if (!raw.startsWith("/")) continue;
      const name = raw.slice(1).toLowerCase();
      if (/^[a-z0-9_-]{1,32}$/.test(name) && !cmdMap.has(name)) {
        cmdMap.set(name, {
          name,
          description: (
            cmd.description?.trim() || `Comando automático ${raw}`
          ).slice(0, 100),
        });
      }
    }
  }
  for (const fl of flowTriggers ?? []) {
    const g = (fl.gatilho ?? {}) as { tipo?: string; comando?: string };
    if (g.tipo === "comando" && typeof g.comando === "string") {
      const name = g.comando.replace(/^\/+/, "").trim().toLowerCase();
      if (/^[a-z0-9_-]{1,32}$/.test(name)) {
        cmdMap.set(name, {
          name,
          description: `Fluxo: ${String(fl.nome)}`.slice(0, 100),
        });
      }
    }
  }
  const slashPayloads = Array.from(cmdMap.values());

  const fingerprint = JSON.stringify(slashPayloads);
  const cacheKey = `${client.user.id}:${guild.id}`;
  if (lastSlashFingerprint.get(cacheKey) === fingerprint) {
    return;
  }

  const token = botToken?.trim() || client.token?.trim();
  if (!token) return;

  const rest = new REST({ version: "10" }).setToken(token);

  try {
    await queue.enqueue(community.id, () =>
      rest.put(Routes.applicationGuildCommands(client.user!.id, guild.id), {
        body: slashPayloads,
      })
    );
    lastSlashFingerprint.set(cacheKey, fingerprint);
    console.log(
      `[Worker] Slash commands sincronizados (${slashPayloads.length}) em ${guild.name}`
    );
  } catch (err) {
    console.warn(
      `[Worker] Falha ao registrar slash commands em ${guild.name}:`,
      formatDiscordError(err)
    );
  }
}

/**
 * Trata execuções de Slash Commands (/comando) via Events.InteractionCreate.
 */
export async function handleSlashCommandInteraction(
  admin: SupabaseClient,
  interaction: ChatInputCommandInteraction
): Promise<void> {
  if (!interaction.guildId) return;

  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("platform", "discord")
    .eq("external_id", interaction.guildId)
    .maybeSingle();

  if (!community) {
    console.warn(
      `[Worker] Aviso: servidor ${interaction.guildId} não cadastrado em communities.`
    );
    return;
  }

  const commands = await getEnabledDiscordCommands(admin, community.id);
  const expectedTrigger = `/${interaction.commandName.toLowerCase()}`;
  const matched = commands.find((c) => {
    const trigs = [c.trigger, ...(Array.isArray(c.aliases) ? c.aliases : [])];
    return trigs.some((t) => String(t ?? "").trim().toLowerCase() === expectedTrigger);
  });

  if (!matched) {
    let identityId: string | null = null;
    if (interaction.member && "user" in interaction.member) {
      identityId = await upsertDiscordIdentity(
        admin,
        community,
        normalizeGuildMember(interaction.member as GuildMember)
      );
    }
    const handledFlow = await tryHandleDiscordFlowSlashCommand(
      admin,
      interaction,
      community.id,
      identityId
    );
    if (handledFlow) return;

    await interaction.reply({
      content: "Este comando não está mais ativo no painel.",
      ephemeral: true,
    });
    return;
  }

  const memberRoles =
    interaction.member && "roles" in interaction.member
      ? Array.isArray(interaction.member.roles)
        ? interaction.member.roles
        : [...interaction.member.roles.cache.keys()]
      : [];

  const access = checkDiscordCommandAccess(matched, {
    userId: interaction.user.id,
    channelId: interaction.channelId,
    roleIds: memberRoles,
    isDm: !interaction.guildId,
  });
  if (!access.ok) {
    await interaction.reply({ content: access.reason, ephemeral: true });
    return;
  }

  try {
    const replyPayload = buildDiscordCommandReplyPayload(matched);
    await interaction.reply({
      ...replyPayload,
      ephemeral: Boolean(matched.ephemeral),
    });

    const replyMsg = matched.ephemeral ? null : await interaction.fetchReply().catch(() => null);

    const channelName =
      interaction.channel &&
      "name" in interaction.channel &&
      typeof interaction.channel.name === "string"
        ? interaction.channel.name
        : `canal-${interaction.channelId}`;

    const { data: channel } = await admin
      .from("channels")
      .upsert(
        {
          community_id: community.id,
          external_id: interaction.channelId,
          name: channelName,
          type: "text",
        },
        { onConflict: "community_id,external_id" }
      )
      .select("id")
      .single();

    let identityId: string | null = null;
    if (interaction.member && "user" in interaction.member) {
      identityId = await upsertDiscordIdentity(
        admin,
        community,
        normalizeGuildMember(interaction.member as GuildMember)
      );
    }

    await admin.rpc("increment_command_uses", { cmd_id: matched.id });

    let savedReplyId: string | null = null;
    if (channel && replyMsg) {
      const { data: savedReply } = await admin
        .from("messages")
        .upsert(
          {
            community_id: community.id,
            channel_id: channel.id,
            identity_id: null,
            external_message_id: replyMsg.id,
            content: matched.response_text,
            attachments: [],
            direction: "out",
            reply_to: null,
            created_at: replyMsg.createdAt.toISOString(),
          },
          { onConflict: "community_id,external_message_id" }
        )
        .select("id")
        .single();
      savedReplyId = savedReply?.id ?? null;
    }

    await emitEvent(admin, {
      workspaceId: community.workspace_id,
      communityId: community.id,
      type: "command.used",
      payload: {
        command_id: matched.id,
        trigger: matched.trigger,
        channel_id: channel?.id ?? null,
        identity_id: identityId,
        platform: "discord",
        slash_command: true,
      },
    });

    if (replyMsg) {
      await emitEvent(admin, {
        workspaceId: community.workspace_id,
        communityId: community.id,
        type: "message.created",
        payload: {
          message_id: savedReplyId,
          channel_id: channel?.id ?? null,
          platform: "discord",
          direction: "out",
          content: matched.response_text,
          external_message_id: replyMsg.id,
        },
      });
    }
  } catch (err) {
    console.error(
      "[Worker] Erro ao responder slash command:",
      formatDiscordError(err)
    );
  }
}

export async function handleDiscordCommandButton(
  admin: SupabaseClient,
  interaction: ButtonInteraction
): Promise<boolean> {
  if (!interaction.customId.startsWith("cmd_btn:")) return false;
  const [, cmdId, idxStr] = interaction.customId.split(":");
  const btnIdx = Number(idxStr ?? -1);
  if (!cmdId || !Number.isInteger(btnIdx) || btnIdx < 0) {
    await interaction.reply({ content: "Botão inválido.", ephemeral: true });
    return true;
  }

  const { data: cmd } = await admin
    .from("commands")
    .select("*")
    .eq("id", cmdId)
    .maybeSingle();

  const comps = (cmd?.components_config ?? null) as CommandComponentsConfig | null;
  const btn = comps?.buttons?.[btnIdx];
  if (!btn) {
    await interaction.reply({
      content: "Este botão não está mais configurado.",
      ephemeral: true,
    });
    return true;
  }

  const msgs: string[] = [];
  if (btn.role_id && interaction.guild && interaction.member) {
    try {
      const member = await interaction.guild.members.fetch(interaction.user.id);
      if (member.roles.cache.has(btn.role_id)) {
        await member.roles.remove(btn.role_id, `Botão comando ${cmd?.trigger ?? cmdId}`);
        msgs.push("Cargo removido com sucesso.");
      } else {
        await member.roles.add(btn.role_id, `Botão comando ${cmd?.trigger ?? cmdId}`);
        msgs.push("Cargo atribuído com sucesso.");
      }
    } catch (err) {
      msgs.push(`Não foi possível atualizar o cargo (${formatDiscordError(err)}).`);
    }
  }
  if (btn.reply_text) {
    msgs.unshift(btn.reply_text);
  }

  await interaction.reply({
    content: msgs.join("\n\n") || "Ação executada!",
    ephemeral: true,
  });
  return true;
}
