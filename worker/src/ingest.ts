import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ChannelType,
  type ReadonlyCollection,
  type Message,
  type PartialMessage,
  type Snowflake,
} from "discord.js";
import { analyzeDiscordMessageWithAi } from "./ai.js";
import { createDiscordTicketForUser } from "./automations.js";
import { BoundedBatchProcessor } from "./batcher.js";
import { workerCaches } from "./cache.js";
import {
  buildDiscordCommandReplyPayload,
  checkDiscordCommandAccess,
  getEnabledDiscordCommands,
  matchCommandTrigger,
} from "./commands.js";
import { WORKER_POLL_INTERVALS } from "./consumption.js";
import { formatDiscordError } from "./errors.js";
import { emitEvent } from "./events.js";
import { maybeHandleDiscordKeywordFlow } from "./flows.js";
import { logWorker } from "./logger.js";
import { normalizeMessageAuthor, upsertDiscordIdentity } from "./members.js";
import type { CommunityTaskQueue } from "./queue.js";
import {
  buildWorkerEventPayload,
  createNormalizedWorkerEvent,
} from "./shared-events.js";

const lastEventBatchers = new WeakMap<
  SupabaseClient,
  BoundedBatchProcessor<string>
>();

function getLastEventBatcher(
  admin: SupabaseClient
): BoundedBatchProcessor<string> {
  let batcher = lastEventBatchers.get(admin);
  if (!batcher) {
    batcher = new BoundedBatchProcessor<string>({
      name: "worker:last-event-at",
      maxBatchSize: 25,
      maxWaitMs: WORKER_POLL_INTERVALS.lastEventFlushMs,
      maxBufferedKeys: 500,
      maxRetries: 2,
      merge: (_prev, next) => next,
      onFlush: async (items) => {
        await Promise.all(
          items.map(({ key, value }) =>
            admin
              .from("communities")
              .update({
                last_event_at: value,
                bot_status: "online",
                bot_offline_since: null,
              })
              .eq("id", key)
          )
        );
      },
    });
    lastEventBatchers.set(admin, batcher);
  }
  return batcher;
}

export async function flushCommunityLastEvents(
  admin: SupabaseClient
): Promise<void> {
  const batcher = lastEventBatchers.get(admin);
  if (batcher) {
    await batcher.shutdownFlush();
  }
}

async function resolveDiscordCommunityCached(
  admin: SupabaseClient,
  guildExternalId: string
) {
  return workerCaches.communitiesByGuild.getOrLoad(
    `discord:${guildExternalId}`,
    async () => {
      const { data } = await admin
        .from("communities")
        .select("id, workspace_id, platform, external_id, ai_enabled")
        .eq("platform", "discord")
        .eq("external_id", guildExternalId)
        .maybeSingle();
      if (!data) return null;
      return {
        id: data.id as string,
        workspace_id: data.workspace_id as string,
        platform: "discord" as const,
        external_id: data.external_id as string,
        ai_enabled: Boolean(data.ai_enabled),
      };
    }
  );
}

function extractEmbeds(message: Message) {
  return message.embeds.slice(0, 5).map((e) => ({
    title: e.title?.slice(0, 250) ?? undefined,
    description: e.description?.slice(0, 1500) ?? undefined,
    url: e.url ?? undefined,
    color: e.color ?? undefined,
    imageUrl: e.image?.url ?? undefined,
    thumbnailUrl: e.thumbnail?.url ?? undefined,
    footer: e.footer?.text?.slice(0, 300) ?? undefined,
    fields: e.fields?.slice(0, 10).map((f) => ({
      name: f.name.slice(0, 120),
      value: f.value.slice(0, 400),
      inline: f.inline,
    })),
  }));
}

function resolveChannelMeta(message: Message): {
  name: string;
  type: string;
  parentExternalId: string | null;
  threadExternalId: string | null;
  categoryName: string | null;
  position: number | null;
} {
  const ch = message.channel;
  const name =
    "name" in ch && typeof ch.name === "string"
      ? ch.name
      : `canal-${message.channelId}`;
  const position =
    "rawPosition" in ch && typeof ch.rawPosition === "number"
      ? ch.rawPosition
      : null;

  if (
    ch.type === ChannelType.PublicThread ||
    ch.type === ChannelType.PrivateThread ||
    ch.type === ChannelType.AnnouncementThread
  ) {
    return {
      name,
      type: "thread",
      parentExternalId: ch.parentId ?? null,
      threadExternalId: ch.id,
      categoryName: ch.parent?.parent?.name ?? null,
      position: null,
    };
  }

  const categoryName =
    "parent" in ch && ch.parent && "name" in ch.parent
      ? ch.parent.name
      : null;

  if (ch.type === ChannelType.GuildAnnouncement) {
    return {
      name,
      type: "announcement",
      parentExternalId: "parentId" in ch ? ch.parentId ?? null : null,
      threadExternalId: null,
      categoryName,
      position,
    };
  }

  return {
    name,
    type: "text",
    parentExternalId: "parentId" in ch ? ch.parentId ?? null : null,
    threadExternalId: null,
    categoryName,
    position,
  };
}

export async function handleDiscordMessageCreate(
  admin: SupabaseClient,
  queue: CommunityTaskQueue,
  message: Message
): Promise<void> {
  if (!message.guild) return;
  if (message.author.id === message.client.user?.id) return;

  const isExternalBot = Boolean(message.author.bot || message.webhookId);

  const community = await resolveDiscordCommunityCached(admin, message.guild.id);

  if (!community) {
    logWorker(
      "warn",
      "Worker",
      `Servidor "${message.guild.name}" (${message.guild.id}) não cadastrado em communities.`,
      undefined,
      `unreg_guild_${message.guild.id}`
    );
    return;
  }

  const chMeta = resolveChannelMeta(message);
  const channelCacheKey = `${community.id}:${message.channelId}`;
  const cachedChannel = workerCaches.channels.get(channelCacheKey);
  let channelId = cachedChannel?.id ?? null;

  const channelMetaChanged =
    !cachedChannel ||
    cachedChannel.name !== chMeta.name ||
    cachedChannel.type !== chMeta.type ||
    cachedChannel.parentExternalId !== chMeta.parentExternalId ||
    cachedChannel.categoryName !== chMeta.categoryName ||
    cachedChannel.position !== chMeta.position;

  if (!channelId || channelMetaChanged) {
    let { data: channel, error: chError } = await admin
      .from("channels")
      .upsert(
        {
          community_id: community.id,
          external_id: message.channelId,
          parent_id: chMeta.parentExternalId,
          parent_external_id: chMeta.parentExternalId,
          category_name: chMeta.categoryName,
          position: chMeta.position,
          name: chMeta.name,
          type: chMeta.type,
        },
        { onConflict: "community_id,external_id" }
      )
      .select("id")
      .single();

    if (chError && /category_name|position/i.test(chError.message)) {
      const fallback = await admin
        .from("channels")
        .upsert(
          {
            community_id: community.id,
            external_id: message.channelId,
            parent_id: chMeta.parentExternalId,
            parent_external_id: chMeta.parentExternalId,
            name: chMeta.name,
            type: chMeta.type,
          },
          { onConflict: "community_id,external_id" }
        )
        .select("id")
        .single();
      channel = fallback.data;
      chError = fallback.error;
    }

    if (chError || !channel) {
      logWorker(
        "error",
        "Discord Ingest",
        `Erro ao salvar canal: ${chError?.message ?? "desconhecido"}`,
        { communityId: community.id },
        `ch_err_${community.id}`
      );
      return;
    }

    channelId = channel.id as string;
    workerCaches.channels.set(channelCacheKey, {
      id: channelId,
      communityId: community.id,
      externalId: message.channelId,
      name: chMeta.name,
      type: chMeta.type,
      parentExternalId: chMeta.parentExternalId,
      categoryName: chMeta.categoryName,
      position: chMeta.position,
    });
  }

  const channel = { id: channelId };

  const createdAt = message.createdAt.toISOString();
  const identityId = await upsertDiscordIdentity(
    admin,
    community,
    normalizeMessageAuthor(message.author, message.member, createdAt)
  );

  if (!identityId) return;

  let replyToId: string | null = null;
  if (message.reference?.messageId) {
    const { data: parent } = await admin
      .from("messages")
      .select("id")
      .eq("community_id", community.id)
      .eq("external_message_id", message.reference.messageId)
      .maybeSingle();
    replyToId = parent?.id ?? null;
  }

  const attachments = Array.from(message.attachments.values()).map((att) => ({
    url: att.url,
    name: att.name,
    contentType: att.contentType ?? undefined,
    size: att.size,
  }));

  const embeds = extractEmbeds(message);

  const content =
    message.content ||
    (embeds.length > 0 && embeds[0].title ? `[Embed: ${embeds[0].title}]` : "") ||
    (attachments.length > 0 ? `[Anexo: ${attachments[0].name}]` : "");

  const { data: savedMsg, error: msgError } = await admin
    .from("messages")
    .upsert(
      {
        community_id: community.id,
        channel_id: channel.id,
        identity_id: identityId,
        external_message_id: message.id,
        thread_id: chMeta.threadExternalId,
        thread_external_id: chMeta.threadExternalId,
        author_is_bot: isExternalBot,
        content,
        attachments,
        embeds,
        direction: "in",
        reply_to: replyToId,
        created_at: createdAt,
      },
      { onConflict: "community_id,external_message_id" }
    )
    .select("id")
    .single();

  if (msgError || !savedMsg) {
    console.error("[Discord Ingest] Erro ao salvar mensagem:", msgError?.message);
    return;
  }

  getLastEventBatcher(admin).enqueue(community.id, new Date().toISOString());

  const inboundEvent = createNormalizedWorkerEvent({
    platform: "discord",
    workspaceId: community.workspace_id,
    communityId: community.id,
    type: "message.created",
    actor: {
      externalUserId: message.author.id,
      identityId,
      username: message.author.username,
      displayName: message.member?.displayName ?? message.author.globalName ?? message.author.username,
      isBot: isExternalBot,
    },
    channel: {
      channelId: channel.id,
      externalChannelId: message.channelId,
      threadExternalId: chMeta.threadExternalId,
    },
    message: {
      messageId: savedMsg.id,
      externalMessageId: message.id,
      content,
      direction: "in",
    },
  });

  await emitEvent(admin, {
    workspaceId: community.workspace_id,
    communityId: community.id,
    type: "message.created",
    payload: buildWorkerEventPayload(inboundEvent),
  });

  // Nunca dispara comandos, tickets ou IA em mensagens de bots/webhooks (evita loops)
  if (isExternalBot) return;

  // Análise assíncrona de IA (classificador spam/toxicidade + FAQ)
  void analyzeDiscordMessageWithAi(admin, queue, {
    workspaceId: community.workspace_id,
    communityId: community.id,
    channelId: channel.id,
    messageId: savedMsg.id,
    message,
    content,
  });

  // Gatilho nativo de ticket (!ticket ou "abrir ticket")
  const trimmedLower = message.content.trim().toLowerCase();
  if (trimmedLower === "!ticket" || trimmedLower === "abrir ticket") {
    try {
      const ticketChannelId = await createDiscordTicketForUser(
        admin,
        message.guild,
        message.author
      );
      if (ticketChannelId) {
        await queue.enqueue(community.id, () =>
          message.reply(`Ticket criado em <#${ticketChannelId}>!`)
        );
        return;
      }
    } catch (err) {
      console.warn("[Discord Ticket Trigger Error]", formatDiscordError(err));
    }
  }

  // Verifica gatilho de comandos automáticos (com cache TTL de 30s)
  const commands = await getEnabledDiscordCommands(admin, community.id);
  const matched = matchCommandTrigger(message.content, commands);
  if (!matched) {
    await maybeHandleDiscordKeywordFlow(admin, community, message);
    return;
  }

  const memberRoles = message.member
    ? [...message.member.roles.cache.keys()]
    : [];
  const access = checkDiscordCommandAccess(matched, {
    userId: message.author.id,
    channelId: message.channelId,
    roleIds: memberRoles,
    isDm: !message.guildId,
  });
  if (!access.ok) {
    return;
  }

  try {
    const replyPayload = buildDiscordCommandReplyPayload(matched);
    const sent = await queue.enqueue(community.id, () =>
      message.reply(replyPayload)
    );

    const { error: rpcError } = await admin.rpc("increment_command_uses", {
      cmd_id: matched.id,
    });
    if (rpcError) {
      console.warn(
        `[Worker] Falha ao incrementar uses_count do comando ${matched.trigger}:`,
        rpcError.message
      );
    }

    const { data: replySaved } = await admin
      .from("messages")
      .upsert(
        {
          community_id: community.id,
          channel_id: channel.id,
          identity_id: null,
          external_message_id: sent.id,
          thread_external_id: chMeta.threadExternalId,
          content: matched.response_text,
          attachments: [],
          embeds: [],
          direction: "out",
          reply_to: savedMsg.id,
          created_at: sent.createdAt.toISOString(),
        },
        { onConflict: "community_id,external_message_id" }
      )
      .select("id")
      .single();

    getLastEventBatcher(admin).enqueue(community.id, new Date().toISOString());

    await emitEvent(admin, {
      workspaceId: community.workspace_id,
      communityId: community.id,
      type: "command.used",
      payload: {
        command_id: matched.id,
        trigger: matched.trigger,
        channel_id: channel.id,
        identity_id: identityId,
        platform: "discord",
      },
    });

    await emitEvent(admin, {
      workspaceId: community.workspace_id,
      communityId: community.id,
      type: "message.created",
      payload: buildWorkerEventPayload(
        createNormalizedWorkerEvent({
          platform: "discord",
          workspaceId: community.workspace_id,
          communityId: community.id,
          type: "message.created",
          actor: { isBot: true },
          channel: {
            channelId: channel.id,
            externalChannelId: message.channelId,
            threadExternalId: chMeta.threadExternalId,
          },
          message: {
            messageId: replySaved?.id ?? null,
            externalMessageId: sent.id,
            content: matched.response_text,
            direction: "out",
          },
        })
      ),
    });
  } catch (err) {
    console.error(
      "[Discord Command Reply Error]",
      formatDiscordError(err)
    );
  }
}

export async function handleDiscordMessageUpdate(
  admin: SupabaseClient,
  _oldMessage: Message | PartialMessage,
  newMessage: Message | PartialMessage
): Promise<void> {
  let resolved: Message;
  try {
    resolved = newMessage.partial ? await newMessage.fetch() : newMessage;
  } catch {
    return;
  }

  if (!resolved.guild) return;
  if (resolved.author?.id === resolved.client.user?.id) return;

  const community = await resolveDiscordCommunityCached(admin, resolved.guild.id);
  if (!community) return;

  const attachments = Array.from(resolved.attachments.values()).map((att) => ({
    url: att.url,
    name: att.name,
    contentType: att.contentType ?? undefined,
    size: att.size,
  }));
  const embeds = extractEmbeds(resolved);
  const content =
    resolved.content ||
    (embeds.length > 0 && embeds[0].title ? `[Embed: ${embeds[0].title}]` : "") ||
    (attachments.length > 0 ? `[Anexo: ${attachments[0].name}]` : "");

  const editedAt =
    resolved.editedAt?.toISOString() ?? new Date().toISOString();

  const { data: updatedMsg } = await admin
    .from("messages")
    .update({
      content,
      attachments,
      embeds,
      edited_at: editedAt,
    })
    .eq("community_id", community.id)
    .eq("external_message_id", resolved.id)
    .select("id, channel_id")
    .maybeSingle();

  await emitEvent(admin, {
    workspaceId: community.workspace_id,
    communityId: community.id,
    type: "message.updated",
    payload: {
      message_id: updatedMsg?.id ?? null,
      channel_id: updatedMsg?.channel_id ?? null,
      platform: "discord",
      external_message_id: resolved.id,
      edited_at: editedAt,
    },
  });
}

export async function handleDiscordMessageBulkDelete(
  admin: SupabaseClient,
  messages: ReadonlyCollection<Snowflake, Message | PartialMessage>
): Promise<void> {
  const first = messages.first();
  if (!first?.guild) return;

  const community = await resolveDiscordCommunityCached(admin, first.guild.id);
  if (!community) return;

  const extIds = Array.from(messages.keys());
  if (extIds.length === 0) return;

  const { data: deletedRows } = await admin
    .from("messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("community_id", community.id)
    .in("external_message_id", extIds)
    .select("id, channel_id, external_message_id");

  for (const row of deletedRows ?? []) {
    await emitEvent(admin, {
      workspaceId: community.workspace_id,
      communityId: community.id,
      type: "message.deleted",
      payload: {
        message_id: row.id,
        channel_id: row.channel_id,
        platform: "discord",
        external_message_id: row.external_message_id,
      },
    });
  }
}
