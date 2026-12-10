import "./load-env.js";
import { createClient } from "@supabase/supabase-js";
import {
  ChannelType,
  Events,
  type Client,
  type Guild,
} from "discord.js";
import { z } from "zod";
import {
  ManagedDiscordBotPool,
  type ManagedBotSession,
} from "./bot-manager.js";
import {
  handleDiscordCommandButton,
  handleSlashCommandInteraction,
  invalidateCommandsCache,
  syncGuildSlashCommands,
} from "./commands.js";
import { emitEvent } from "./events.js";
import {
  flushCommunityLastEvents,
  handleDiscordMessageBulkDelete,
  handleDiscordMessageCreate,
  handleDiscordMessageUpdate,
} from "./ingest.js";
import { BoundedBatchProcessor } from "./batcher.js";
import { workerCaches } from "./cache.js";
import { createInstrumentedWorkerAdmin, workerMetrics } from "./metrics.js";
import {
  computeJitteredDelayMs,
  WorkerRuntimeState,
} from "./runtime-state.js";
import {
  handleGuildMemberRemove,
  handleGuildMemberUpsert,
  syncGuildMembers,
} from "./members.js";
import { processDiscordOutboxItem, type OutboxRecord } from "./outbox.js";
import { CommunityTaskQueue } from "./queue.js";
import {
  handleDiscordButtonInteraction,
  startAutomationEngine,
} from "./automations.js";
import {
  handleDiscordFlowButton,
  handleDiscordFlowModalSubmit,
} from "./flows.js";
import { startAiSummaryScheduler } from "./ai.js";
import { inspectDiscordGuildHealth, startWorkerHealthMonitor } from "./health.js";
import { startDailyRetentionJob } from "./retention.js";
import { reportWorkerError } from "./sentry.js";
import {
  handleTempVoiceStateUpdate,
  startServerBuilderExecutor,
} from "./server-builder.js";
import {
  notifyTelegramOutboxPending,
  startTelegramOutboxProcessor,
} from "./telegram-outbox.js";
import { startWebhookDispatcher } from "./webhooks.js";
import {
  GatewayEventCounterBuffer,
  shouldTriggerReconcileFromCommunityEvent,
  WORKER_POLL_INTERVALS,
} from "./consumption.js";
import { logWorker, shouldEmitRealtimeStatusLog } from "./logger.js";

const envSchema = z.object({
  DISCORD_BOT_TOKEN: z.string().optional(),
  SUPABASE_URL: z.string().url("SUPABASE_URL inválida."),
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .min(10, "SUPABASE_SERVICE_ROLE_KEY é obrigatória."),
});

const parsedEnv = envSchema.safeParse(process.env);
if (!parsedEnv.success) {
  console.error(
    "[Worker] Variáveis de ambiente inválidas:",
    parsedEnv.error.flatten().fieldErrors
  );
  process.exit(1);
}

const env = parsedEnv.data;

const rawAdmin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const admin = createInstrumentedWorkerAdmin(rawAdmin, workerMetrics);
const runtimeState = new WorkerRuntimeState();
const queue = new CommunityTaskQueue();
const inFlightOutbox = new Set<string>();
const WORKER_INSTANCE_ID = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let botPool: ManagedDiscordBotPool;

async function syncGuildInSupabase(
  session: ManagedBotSession,
  guild: Guild
) {
  const community = botPool.resolveOwnedCommunityForGuild(
    session.botKey,
    guild.id
  );

  if (!community) {
    console.warn(
      `[Worker] Aviso: servidor "${guild.name}" (${guild.id}) não pertence à sessão ${session.botKey}.`
    );
    return;
  }

  const healthIssues = await inspectDiscordGuildHealth(
    admin,
    guild,
    community.id
  );
  const hasCritical = healthIssues.some((i) => i.severity === "critical");

  await admin
    .from("communities")
    .update({
      name: guild.name,
      icon_url: guild.iconURL({ size: 128 }),
      bot_status: hasCritical ? "error" : "online",
      health_issues: healthIssues,
      last_health_check_at: new Date().toISOString(),
      bot_offline_since: hasCritical ? new Date().toISOString() : null,
      ...(session.client?.user?.tag
        ? { bot_username: session.client.user.tag }
        : {}),
      ...(session.client?.user?.id
        ? { bot_application_id: session.client.user.id }
        : {}),
    })
    .eq("id", community.id);

  try {
    const [channels, activeThreads] = await Promise.all([
      guild.channels.fetch(),
      guild.channels.fetchActiveThreads().catch(() => null),
    ]);

    const categoriesById = new Map<string, string>();
    const channelParentById = new Map<string, string | null>();

    for (const c of channels.values()) {
      if (!c) continue;
      if (c.type === ChannelType.GuildCategory) {
        categoriesById.set(c.id, c.name);
      } else if (
        c.type === ChannelType.GuildText ||
        c.type === ChannelType.GuildAnnouncement ||
        c.type === ChannelType.GuildForum ||
        c.type === ChannelType.GuildMedia
      ) {
        channelParentById.set(c.id, c.parentId ?? null);
      }
    }

    const channelRows: Array<{
      community_id: string;
      external_id: string;
      parent_id: string | null;
      parent_external_id: string | null;
      category_name: string | null;
      position: number | null;
      name: string;
      type: string;
    }> = [];

    for (const c of channels.values()) {
      if (!c) continue;
      if (
        c.type === ChannelType.GuildText ||
        c.type === ChannelType.GuildAnnouncement ||
        c.type === ChannelType.GuildForum ||
        c.type === ChannelType.GuildMedia
      ) {
        channelRows.push({
          community_id: community.id,
          external_id: c.id,
          parent_id: c.parentId ?? null,
          parent_external_id: c.parentId ?? null,
          category_name: c.parentId
            ? categoriesById.get(c.parentId) ?? null
            : null,
          position:
            "rawPosition" in c && typeof c.rawPosition === "number"
              ? c.rawPosition
              : null,
          name: c.name,
          type:
            c.type === ChannelType.GuildAnnouncement
              ? "announcement"
              : c.type === ChannelType.GuildForum ||
                  c.type === ChannelType.GuildMedia
                ? "forum"
                : "text",
        });
      }
    }

    if (activeThreads) {
      for (const th of activeThreads.threads.values()) {
        const parentCatId = th.parentId
          ? channelParentById.get(th.parentId) ?? null
          : null;
        channelRows.push({
          community_id: community.id,
          external_id: th.id,
          parent_id: th.parentId ?? null,
          parent_external_id: th.parentId ?? null,
          category_name: parentCatId
            ? categoriesById.get(parentCatId) ?? null
            : null,
          position: null,
          name: th.name,
          type: "thread",
        });
      }
    }

    if (channelRows.length > 0) {
      const { error: upsertErr } = await admin
        .from("channels")
        .upsert(channelRows, { onConflict: "community_id,external_id" });

      if (upsertErr && /category_name|position/i.test(upsertErr.message)) {
        await admin.from("channels").upsert(
          channelRows.map((row) => ({
            community_id: row.community_id,
            external_id: row.external_id,
            parent_id: row.parent_id,
            parent_external_id: row.parent_external_id,
            name: row.name,
            type: row.type,
          })),
          { onConflict: "community_id,external_id" }
        );
      }
    }

    const liveChannelIds = new Set(channelParentById.keys());
    const liveThreadIds = activeThreads
      ? new Set(Array.from(activeThreads.threads.values()).map((th) => th.id))
      : null;

    const { data: existingRows } = await admin
      .from("channels")
      .select("id, external_id, type")
      .eq("community_id", community.id);

    const staleIds = (existingRows ?? [])
      .filter((row) => {
        if (row.type === "thread") {
          return liveThreadIds !== null && !liveThreadIds.has(row.external_id);
        }
        return !liveChannelIds.has(row.external_id);
      })
      .map((row) => row.id as string);

    if (staleIds.length > 0) {
      await admin.from("channels").delete().in("id", staleIds);
    }
  } catch (err) {
    console.warn(`[Worker] Falha ao sincronizar canais de ${guild.name}:`, err);
  }
}

const gatewayCounterBatcher = new BoundedBatchProcessor<number>({
  name: "worker:gateway-counters",
  maxBatchSize: 50,
  maxWaitMs: WORKER_POLL_INTERVALS.gatewayCounterFlushMs,
  maxBufferedKeys: 500,
  maxRetries: 2,
  merge: (a, b) => a + b,
  onFlush: async (items) => {
    const results = await Promise.allSettled(
      items.map((item) =>
        admin.rpc("increment_bot_health_counter", {
          p_community_id: item.key,
          p_events_delta: item.value,
        })
      )
    );
    const firstErr = results.find((r) => r.status === "rejected");
    if (firstErr && firstErr.status === "rejected") {
      throw firstErr.reason;
    }
  },
  onError: (err, dropped) => {
    logWorker(
      "warn",
      "Worker Metrics",
      `Falha ao enviar contadores em lote (${dropped} descartados): ${err instanceof Error ? err.message : String(err)}`,
      undefined,
      "gateway_counter_flush_err"
    );
  },
});

function recordGatewayEventCounter(communityId: string) {
  runtimeState.markActivity();
  gatewayCounterBatcher.enqueue(communityId, 1);
}

async function flushGatewayEventCounters(): Promise<void> {
  await gatewayCounterBatcher.shutdownFlush();
}

function bindClientEventHandlers(
  session: ManagedBotSession,
  client: Client
): void {
  client.on(Events.GuildCreate, async (guild) => {
    const owned = botPool.resolveOwnedCommunityForGuild(session.botKey, guild.id);
    if (!owned) return;
    console.log(
      `[Worker] Bot (${session.mode}) entrou/sincronizou servidor: ${guild.name}`
    );
    await syncGuildInSupabase(session, guild);
    await syncGuildMembers(admin, client, guild.id);
    await syncGuildSlashCommands(admin, client, queue, guild.id, session.token);
  });

  client.on(Events.GuildDelete, async (guild) => {
    const owned = botPool.resolveOwnedCommunityForGuild(session.botKey, guild.id);
    if (!owned) return;
    console.log(
      `[Worker] Bot (${session.mode}) removido do servidor: ${guild.id}`
    );
    await admin
      .from("communities")
      .update({
        bot_status: "offline",
        bot_offline_since: new Date().toISOString(),
      })
      .eq("id", owned.id);
  });

  client.on(Events.ChannelCreate, async (ch) => {
    if (ch.isDMBased() || !("guildId" in ch) || !ch.guildId) return;
    const owned = botPool.resolveOwnedCommunityForGuild(session.botKey, ch.guildId);
    if (!owned) return;
    if (
      ch.type !== ChannelType.GuildText &&
      ch.type !== ChannelType.GuildAnnouncement &&
      ch.type !== ChannelType.GuildForum &&
      ch.type !== ChannelType.GuildMedia
    ) {
      return;
    }

    const baseRow = {
      community_id: owned.id,
      external_id: ch.id,
      parent_id: ch.parentId ?? null,
      parent_external_id: ch.parentId ?? null,
      name: ch.name,
      type:
        ch.type === ChannelType.GuildAnnouncement
          ? "announcement"
          : ch.type === ChannelType.GuildForum || ch.type === ChannelType.GuildMedia
            ? "forum"
            : "text",
    };
    const { error } = await admin.from("channels").upsert(
      {
        ...baseRow,
        category_name: ch.parent?.name ?? null,
        position:
          "rawPosition" in ch && typeof ch.rawPosition === "number"
            ? ch.rawPosition
            : null,
      },
      { onConflict: "community_id,external_id" }
    );
    if (error && /category_name|position/i.test(error.message)) {
      await admin
        .from("channels")
        .upsert(baseRow, { onConflict: "community_id,external_id" });
    }
    recordGatewayEventCounter(owned.id);
  });

  client.on(Events.ChannelUpdate, async (_oldCh, newCh) => {
    if (newCh.isDMBased() || !("guildId" in newCh) || !newCh.guildId) return;
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      newCh.guildId
    );
    if (!owned) return;

    if (newCh.type === ChannelType.GuildCategory) {
      await admin
        .from("channels")
        .update({ category_name: newCh.name })
        .eq("community_id", owned.id)
        .eq("parent_external_id", newCh.id);
      return;
    }

    if (
      newCh.type !== ChannelType.GuildText &&
      newCh.type !== ChannelType.GuildAnnouncement &&
      newCh.type !== ChannelType.GuildForum &&
      newCh.type !== ChannelType.GuildMedia
    ) {
      return;
    }

    const baseRow = {
      community_id: owned.id,
      external_id: newCh.id,
      parent_id: newCh.parentId ?? null,
      parent_external_id: newCh.parentId ?? null,
      name: newCh.name,
      type:
        newCh.type === ChannelType.GuildAnnouncement
          ? "announcement"
          : newCh.type === ChannelType.GuildForum ||
              newCh.type === ChannelType.GuildMedia
            ? "forum"
            : "text",
    };
    const { error } = await admin.from("channels").upsert(
      {
        ...baseRow,
        category_name: newCh.parent?.name ?? null,
        position:
          "rawPosition" in newCh && typeof newCh.rawPosition === "number"
            ? newCh.rawPosition
            : null,
      },
      { onConflict: "community_id,external_id" }
    );
    if (error && /category_name|position/i.test(error.message)) {
      await admin
        .from("channels")
        .upsert(baseRow, { onConflict: "community_id,external_id" });
    }
  });

  client.on(Events.ChannelDelete, async (ch) => {
    if (ch.isDMBased() || !("guildId" in ch) || !ch.guildId) return;
    const owned = botPool.resolveOwnedCommunityForGuild(session.botKey, ch.guildId);
    if (!owned) return;
    await admin
      .from("channels")
      .delete()
      .eq("community_id", owned.id)
      .eq("external_id", ch.id);
  });

  client.on(Events.GuildMemberAdd, async (member) => {
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      member.guild.id
    );
    if (!owned) return;
    if (botPool.dedup.seenOrMark(`${session.botKey}:madd:${member.guild.id}:${member.id}`)) {
      return;
    }
    recordGatewayEventCounter(owned.id);
    await handleGuildMemberUpsert(admin, member, "member.joined");
  });

  client.on(Events.GuildMemberRemove, async (member) => {
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      member.guild.id
    );
    if (!owned) return;
    if (botPool.dedup.seenOrMark(`${session.botKey}:mrem:${member.guild.id}:${member.id}`)) {
      return;
    }
    recordGatewayEventCounter(owned.id);
    await handleGuildMemberRemove(admin, member);
  });

  client.on(Events.GuildMemberUpdate, async (_oldMember, newMember) => {
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      newMember.guild.id
    );
    if (!owned) return;
    recordGatewayEventCounter(owned.id);
    await handleGuildMemberUpsert(admin, newMember, "member.updated");
  });

  client.on(Events.MessageCreate, async (message) => {
    if (!message.guildId) return;
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      message.guildId
    );
    if (!owned) return;
    if (botPool.dedup.seenOrMark(`${session.botKey}:msgc:${message.id}`)) {
      return;
    }
    recordGatewayEventCounter(owned.id);
    await handleDiscordMessageCreate(admin, queue, message);
  });

  client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
    if (!newMessage.guildId) return;
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      newMessage.guildId
    );
    if (!owned) return;
    await handleDiscordMessageUpdate(admin, oldMessage, newMessage);
  });

  client.on(Events.MessageBulkDelete, async (messages) => {
    const first = messages.first();
    if (!first?.guildId) return;
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      first.guildId
    );
    if (!owned) return;
    await handleDiscordMessageBulkDelete(admin, messages);
  });

  client.on(Events.ThreadCreate, async (thread) => {
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      thread.guildId
    );
    if (!owned) return;
    await admin.from("channels").upsert(
      {
        community_id: owned.id,
        external_id: thread.id,
        parent_id: thread.parentId ?? null,
        parent_external_id: thread.parentId ?? null,
        name: thread.name,
        type: "thread",
      },
      { onConflict: "community_id,external_id" }
    );
  });

  client.on(Events.ThreadUpdate, async (_oldThread, newThread) => {
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      newThread.guildId
    );
    if (!owned) return;
    await admin
      .from("channels")
      .update({
        name: newThread.name,
        parent_id: newThread.parentId ?? null,
        parent_external_id: newThread.parentId ?? null,
      })
      .eq("community_id", owned.id)
      .eq("external_id", newThread.id);
  });

  client.on(Events.ThreadDelete, async (thread) => {
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      thread.guildId
    );
    if (!owned) return;
    await admin
      .from("channels")
      .delete()
      .eq("community_id", owned.id)
      .eq("external_id", thread.id);
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.guildId) return;
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      interaction.guildId
    );
    if (!owned) return;
    if (botPool.dedup.seenOrMark(`${session.botKey}:int:${interaction.id}`)) {
      return;
    }
    recordGatewayEventCounter(owned.id);

    if (interaction.isModalSubmit()) {
      await handleDiscordFlowModalSubmit(admin, interaction);
      return;
    }
    if (interaction.isButton()) {
      const handledFlow = await handleDiscordFlowButton(admin, interaction);
      if (handledFlow) return;
      const handledCmdBtn = await handleDiscordCommandButton(admin, interaction);
      if (handledCmdBtn) return;
      await handleDiscordButtonInteraction(admin, interaction);
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    await handleSlashCommandInteraction(admin, interaction);
  });

  client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
    const guildId = newState.guild?.id ?? oldState.guild?.id;
    if (!guildId) return;
    const owned = botPool.resolveOwnedCommunityForGuild(session.botKey, guildId);
    if (!owned) return;
    await handleTempVoiceStateUpdate(admin, oldState, newState);
  });

  client.on(Events.MessageDelete, async (message) => {
    if (!message.guild) return;
    const owned = botPool.resolveOwnedCommunityForGuild(
      session.botKey,
      message.guild.id
    );
    if (!owned) return;

    const { data: deletedMsg } = await admin
      .from("messages")
      .update({ deleted_at: new Date().toISOString() })
      .eq("community_id", owned.id)
      .eq("external_message_id", message.id)
      .select("id, channel_id")
      .maybeSingle();

    await emitEvent(admin, {
      workspaceId: owned.workspace_id,
      communityId: owned.id,
      type: "message.deleted",
      payload: {
        message_id: deletedMsg?.id ?? null,
        channel_id: deletedMsg?.channel_id ?? null,
        platform: "discord",
        external_message_id: message.id,
      },
    });
  });
}

botPool = new ManagedDiscordBotPool({
  admin,
  officialToken: env.DISCORD_BOT_TOKEN,
  instanceId: WORKER_INSTANCE_ID,
  runtimeState,
  hooks: {
    onGuildReady: async (session, guild) => {
      await syncGuildInSupabase(session, guild);
      if (session.client) {
        void syncGuildMembers(admin, session.client, guild.id);
        await syncGuildSlashCommands(
          admin,
          session.client,
          queue,
          guild.id,
          session.token
        );
      }
    },
    onBindClientListeners: bindClientEventHandlers,
  },
});

async function dispatchOutbox(item: OutboxRecord) {
  if (inFlightOutbox.has(item.id)) return;
  inFlightOutbox.add(item.id);
  try {
    const client = botPool.getClientForCommunity(item.community_id);
    await processDiscordOutboxItem(admin, client, queue, item);
  } finally {
    inFlightOutbox.delete(item.id);
  }
}

async function flushPendingOutbox() {
  const { data: claimed, error } = await admin.rpc("claim_outbox_items", {
    p_platform: "discord",
    p_limit: 20,
  });

  if (error) {
    const { data: pending } = await admin
      .from("outbox")
      .select(
        "id, community_id, channel_id, kind, payload, status, communities!inner(platform)"
      )
      .eq("status", "pending")
      .eq("communities.platform", "discord")
      .order("created_at", { ascending: true })
      .limit(20);
    for (const row of pending ?? []) {
      await dispatchOutbox(row as unknown as OutboxRecord);
    }
    return;
  }

  for (const row of (claimed ?? []) as OutboxRecord[]) {
    await dispatchOutbox(row);
  }
}

let reconcileDebounceTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleReconcile(delayMs = 1_500) {
  if (reconcileDebounceTimer) {
    clearTimeout(reconcileDebounceTimer);
  }
  reconcileDebounceTimer = setTimeout(() => {
    reconcileDebounceTimer = null;
    void botPool.reconcile();
  }, delayMs);
  reconcileDebounceTimer.unref?.();
}

async function bootstrap() {
  await botPool.reconcile();

  // Escuta alterações em communities, community_secrets, automations, flows e ai_settings em 1 canal multiplexado.
  // Ignora updates puramente de telemetria (last_health_check_at / last_event_at) para evitar loop Realtime CDC.
  admin
    .channel("discord-worker-bots-sync")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "communities" },
      (payload) => {
        const row = (payload.new ?? payload.old) as {
          id?: string;
          workspace_id?: string;
          external_id?: string;
        } | null;
        if (row?.external_id) {
          workerCaches.communitiesByGuild.invalidate(`discord:${row.external_id}`);
        }
        if (row?.workspace_id) {
          workerCaches.aiPrecheck.invalidateByPrefix(`${row.workspace_id}:`);
        }

        const shouldReconcile = shouldTriggerReconcileFromCommunityEvent({
          eventType: payload.eventType,
          newRow: (payload.new as Record<string, unknown> | null) ?? null,
          oldRow: (payload.old as Record<string, unknown> | null) ?? null,
          previousSignatures: botPool.getRoutingSignatures(),
        });
        if (shouldReconcile) {
          scheduleReconcile();
        }
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "community_secrets" },
      () => {
        workerCaches.communitiesByGuild.clear();
        scheduleReconcile();
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "automations" },
      (payload) => {
        const row = (payload.new ?? payload.old) as { workspace_id?: string } | null;
        if (row?.workspace_id) {
          workerCaches.automations.invalidateByPrefix(`${row.workspace_id}:`);
        } else {
          workerCaches.automations.clear();
        }
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "flows" },
      (payload) => {
        const row = (payload.new ?? payload.old) as { workspace_id?: string } | null;
        if (row?.workspace_id) {
          workerCaches.flowTriggers.invalidateByPrefix(`${row.workspace_id}:`);
        } else {
          workerCaches.flowTriggers.clear();
        }
      }
    )
    .subscribe((status) => {
      runtimeState.realtime.updateStatus("bots-sync", status);
      if (shouldEmitRealtimeStatusLog(status)) {
        logWorker(
          status === "CHANNEL_ERROR" || status === "TIMED_OUT" ? "warn" : "info",
          "Worker",
          `Supabase Realtime multi-bot sync: ${status}`,
          undefined,
          `rt_bots_${status}`
        );
      }
    });

  // Escuta novos itens na fila outbox (Discord e Telegram) via Supabase Realtime
  admin
    .channel("discord-worker-outbox")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "outbox",
        filter: "status=eq.pending",
      },
      () => {
        runtimeState.markActivity();
        void flushPendingOutbox();
        void notifyTelegramOutboxPending(admin);
      }
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "outbox",
        filter: "status=eq.pending",
      },
      () => {
        void flushPendingOutbox();
        void notifyTelegramOutboxPending(admin);
      }
    )
    .subscribe((status) => {
      runtimeState.realtime.updateStatus("outbox", status);
      if (shouldEmitRealtimeStatusLog(status)) {
        logWorker(
          status === "CHANNEL_ERROR" || status === "TIMED_OUT" ? "warn" : "info",
          "Worker",
          `Supabase Realtime outbox: ${status}`,
          undefined,
          `rt_outbox_${status}`
        );
      }
    });

  // Escuta alterações na tabela commands para invalidar cache e atualizar Slash Commands usando o bot correto
  admin
    .channel("discord-worker-commands")
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "commands",
      },
      async (payload) => {
        const row = (payload.new ?? payload.old) as {
          community_id?: string;
        } | null;
        const communityId = row?.community_id;
        invalidateCommandsCache(communityId);
        if (!communityId) return;

        const client = botPool.getClientForCommunity(communityId);
        const token = botPool.getTokenForCommunity(communityId);
        const meta = botPool.getCommunityMeta(communityId);
        if (client?.isReady() && meta) {
          await syncGuildSlashCommands(
            admin,
            client,
            queue,
            meta.external_id,
            token,
            { forceRefresh: true }
          );
        }
      }
    )
    .subscribe((status) => {
      runtimeState.realtime.updateStatus("commands", status);
      if (shouldEmitRealtimeStatusLog(status)) {
        logWorker(
          status === "CHANNEL_ERROR" || status === "TIMED_OUT" ? "warn" : "info",
          "Worker",
          `Supabase Realtime commands: ${status}`,
          undefined,
          `rt_commands_${status}`
        );
      }
    });

  if (runtimeState.activeDiscordCommunities > 0) {
    await flushPendingOutbox();
  }

  // Loop de reconciliação adaptativo + jitter (suspende trabalho pesado se sem comunidades, acelera se Realtime degradar)
  const scheduleNextReconcile = () => {
    const mode = runtimeState.getOperationalMode();
    const baseMs =
      mode === "recovering"
        ? WORKER_POLL_INTERVALS.reconcileRecoveringMs
        : mode === "empty"
          ? WORKER_POLL_INTERVALS.reconcileEmptyMs
          : WORKER_POLL_INTERVALS.reconcileMs;
    const delayMs = computeJitteredDelayMs(baseMs, 0.1);
    const t = setTimeout(async () => {
      await botPool.reconcile().catch(() => {});
      scheduleNextReconcile();
    }, delayMs);
    t.unref?.();
  };
  scheduleNextReconcile();

  // Renovação leve apenas de leases ativos (0 chamadas quando 0 sessões Discord conectadas)
  const scheduleNextLeaseRenewal = () => {
    const delayMs = computeJitteredDelayMs(
      WORKER_POLL_INTERVALS.leaseRenewalMs,
      0.08
    );
    const t = setTimeout(async () => {
      if (botPool.hasActiveSessions()) {
        await botPool.renewActiveLeases().catch(() => {});
      }
      scheduleNextLeaseRenewal();
    }, delayMs);
    t.unref?.();
  };
  scheduleNextLeaseRenewal();

  // Fallback econômico de outbox Discord (Realtime garante envio imediato; fallback apenas recuperação)
  const scheduleNextOutboxFallback = () => {
    const realtimeDegraded = runtimeState.realtime.isDegraded();
    const baseMs = realtimeDegraded
      ? WORKER_POLL_INTERVALS.discordOutboxRecoveringMs
      : WORKER_POLL_INTERVALS.discordOutboxMs;
    const delayMs = computeJitteredDelayMs(baseMs, 0.1);
    const t = setTimeout(async () => {
      if (runtimeState.activeDiscordCommunities > 0 || realtimeDegraded) {
        await flushPendingOutbox().catch(() => {});
      }
      scheduleNextOutboxFallback();
    }, delayMs);
    t.unref?.();
  };
  scheduleNextOutboxFallback();

  // Reconciliação de segurança dos Slash Commands (60m + jitter; 0 chamadas quando 0 comunidades)
  const scheduleNextSlashSync = () => {
    const delayMs = computeJitteredDelayMs(
      WORKER_POLL_INTERVALS.slashCommandsMs,
      0.1
    );
    const t = setTimeout(() => {
      for (const snap of botPool.getSessionsSnapshot()) {
        for (const commId of snap.communityIds) {
          const c = botPool.getClientForCommunity(commId);
          const token = botPool.getTokenForCommunity(commId);
          const meta = botPool.getCommunityMeta(commId);
          if (c?.isReady() && meta) {
            void syncGuildSlashCommands(admin, c, queue, meta.external_id, token, {
              forceRefresh: false,
            });
          }
        }
      }
      scheduleNextSlashSync();
    }, delayMs);
    t.unref?.();
  };
  scheduleNextSlashSync();

  const metricsIntervalMs = Number(process.env.WORKER_METRICS_INTERVAL_MS ?? 0);
  if (Number.isFinite(metricsIntervalMs) && metricsIntervalMs >= 10_000) {
    const mt = setInterval(() => {
      logWorker("info", "Worker Metrics", "Resumo operacional Supabase", {
        mode: runtimeState.getOperationalMode(),
        inventory: botPool.getInventoryCounts(),
        metrics: workerMetrics.getSnapshot(),
      });
    }, metricsIntervalMs);
    mt.unref?.();
  }

  startWebhookDispatcher(admin, runtimeState);
  startAutomationEngine(
    admin,
    (cid) => botPool.getClientForCommunity(cid),
    queue,
    runtimeState
  );
  startServerBuilderExecutor(
    admin,
    (cid) => botPool.getClientForCommunity(cid),
    queue,
    runtimeState
  );
  startAiSummaryScheduler(admin);
  startTelegramOutboxProcessor(admin, runtimeState);
  startWorkerHealthMonitor(admin, botPool, runtimeState);
  startDailyRetentionJob(admin);
}

async function shutdown() {
  logWorker("info", "Worker", "Encerrando worker Multi-Bot Discord...");
  try {
    await Promise.allSettled([
      flushGatewayEventCounters(),
      flushCommunityLastEvents(admin),
    ]);
    await botPool.shutdownAll();
    await admin
      .from("worker_heartbeats")
      .update({ status: "offline", last_seen_at: new Date().toISOString() })
      .eq("id", "discord-main");
  } finally {
    process.exit(0);
  }
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

process.on("unhandledRejection", (reason) => {
  void reportWorkerError(admin, "UnhandledRejection no worker", reason);
});

process.on("uncaughtException", (err) => {
  void reportWorkerError(admin, "UncaughtException no worker", err);
});

bootstrap().catch((err) => {
  void reportWorkerError(admin, "Falha ao inicializar worker Multi-Bot", err);
  process.exit(1);
});
