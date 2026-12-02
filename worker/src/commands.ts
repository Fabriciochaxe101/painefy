import type { SupabaseClient } from "@supabase/supabase-js";
import {
  REST,
  Routes,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
} from "discord.js";
import { formatDiscordError } from "./errors.js";
import { emitEvent } from "./events.js";
import { tryHandleDiscordFlowSlashCommand } from "./flows.js";
import { normalizeGuildMember, upsertDiscordIdentity } from "./members.js";
import type { CommunityTaskQueue } from "./queue.js";

export interface CachedCommand {
  id: string;
  community_id: string;
  trigger: string;
  response_text: string;
  platform_scope: "all" | "discord" | "telegram";
}

const COMMANDS_CACHE_TTL_MS = 30_000;
const commandsCache = new Map<
  string,
  { expiresAt: number; commands: CachedCommand[] }
>();
const lastSlashFingerprint = new Map<string, string>();

export function invalidateCommandsCache(communityId?: string): void {
  if (communityId) {
    commandsCache.delete(communityId);
    return;
  }
  commandsCache.clear();
}

export async function getEnabledDiscordCommands(
  admin: SupabaseClient,
  communityId: string
): Promise<CachedCommand[]> {
  const now = Date.now();
  const cached = commandsCache.get(communityId);
  if (cached && cached.expiresAt > now) {
    return cached.commands;
  }

  const { data, error } = await admin
    .from("commands")
    .select("id, community_id, trigger, response_text, platform_scope")
    .eq("community_id", communityId)
    .eq("enabled", true)
    .in("platform_scope", ["all", "discord"]);

  if (error) {
    console.error(
      `[Worker] Erro ao buscar comandos da comunidade ${communityId}:`,
      error.message
    );
    return cached?.commands ?? [];
  }

  const list = (data ?? []) as CachedCommand[];
  commandsCache.set(communityId, {
    expiresAt: now + COMMANDS_CACHE_TTL_MS,
    commands: list,
  });

  return list;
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

  const sorted = [...commands].sort(
    (a, b) => b.trigger.trim().length - a.trigger.trim().length
  );

  for (const cmd of sorted) {
    const trigger = cmd.trigger.trim();
    if (!trigger) continue;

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
  botToken?: string | null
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

  invalidateCommandsCache(community.id);
  const [commands, { data: flowTriggers }] = await Promise.all([
    getEnabledDiscordCommands(admin, community.id),
    admin
      .from("flows")
      .select("nome, gatilho")
      .eq("workspace_id", community.workspace_id)
      .eq("status", "ativo")
      .or(`community_id.eq.${community.id},community_id.is.null`),
  ]);

  const cmdMap = new Map<string, { name: string; description: string }>();
  for (const cmd of commands) {
    if (!cmd.trigger.trim().startsWith("/")) continue;
    const name = cmd.trigger.trim().slice(1).toLowerCase();
    if (/^[a-z0-9_-]{1,32}$/.test(name)) {
      cmdMap.set(name, {
        name,
        description: `Comando automático ${cmd.trigger.trim()}`.slice(0, 100),
      });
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
  const matched = commands.find(
    (c) => c.trigger.trim().toLowerCase() === expectedTrigger
  );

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

  try {
    await interaction.reply({ content: matched.response_text });

    const replyMsg = await interaction.fetchReply();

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
    if (channel) {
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
  } catch (err) {
    console.error(
      "[Worker] Erro ao responder slash command:",
      formatDiscordError(err)
    );
  }
}
