import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ChannelType,
  PermissionFlagsBits,
  type ButtonInteraction,
  type Client,
  type Guild,
  type User,
} from "discord.js";
import { workerCaches } from "./cache.js";
import { WORKER_POLL_INTERVALS } from "./consumption.js";
import { emitEvent } from "./events.js";
import { logWorker, shouldEmitRealtimeStatusLog } from "./logger.js";
import type { CommunityTaskQueue } from "./queue.js";
import {
  computeJitteredDelayMs,
  type WorkerRuntimeState,
} from "./runtime-state.js";
import { evaluateWorkerAutomationConditions } from "./shared-events.js";
import { validateSafeWebhookUrl } from "./ssrf.js";
import { triggerTelegramOutboxDrain } from "./telegram-outbox.js";

/**
 * Conjunto canônico sincronizado com lib/automations/actions.ts
 */
export const WORKER_REACTIVE_ACTION_TYPES = [
  "send_message",
  "delete_message",
  "mute",
  "kick",
  "ban",
  "add_role",
  "remove_role",
  "send_dm",
  "telegram_captcha",
  "call_webhook",
] as const;

export function normalizeWorkerActionType(rawType: unknown): string {
  const t = typeof rawType === "string" ? rawType.trim() : "";
  if (t === "mute_user") return "mute";
  if (t === "send_webhook") return "call_webhook";
  return t;
}

interface AutomationAction {
  type: string;
  channel_id?: string;
  text?: string;
  role_id?: string;
  duration_minutes?: number;
  url?: string;
}

interface AutomationRow {
  id: string;
  workspace_id: string;
  community_id: string | null;
  name: string;
  trigger_event: string;
  conditions: Record<string, unknown>;
  actions: AutomationAction[];
}

interface EventRow {
  id: string;
  workspace_id: string;
  community_id: string | null;
  type: string;
  payload: Record<string, unknown>;
}

const spamTracker = new Map<string, Array<{ text: string; ts: number }>>();

function matchesConditions(
  event: EventRow,
  conditions: Record<string, unknown>
): boolean {
  return evaluateWorkerAutomationConditions(
    {
      workspaceId: event.workspace_id,
      communityId: event.community_id ?? event.workspace_id,
      actor: {
        externalUserId:
          typeof event.payload.external_user_id === "string"
            ? event.payload.external_user_id
            : undefined,
      },
      message: {
        content:
          typeof event.payload.content === "string"
            ? event.payload.content
            : "",
      },
    },
    conditions,
    spamTracker
  );
}

async function runDiscordAutomation(
  admin: SupabaseClient,
  client: Client,
  queue: CommunityTaskQueue,
  auto: AutomationRow,
  event: EventRow
): Promise<void> {
  if (!event.community_id) return;

  const { data: community } = await admin
    .from("communities")
    .select("id, platform, external_id")
    .eq("id", event.community_id)
    .maybeSingle();

  if (!community || community.platform !== "discord") return;

  const targetUserId =
    typeof event.payload.external_user_id === "string"
      ? event.payload.external_user_id
      : null;

  for (const action of auto.actions ?? []) {
    const actionType = normalizeWorkerActionType(action.type);
    try {
      if (actionType === "send_message" && action.text) {
        let channelId = action.channel_id ?? (event.payload.channel_id as string | undefined);
        if (!channelId) {
          const { data: firstCh } = await admin
            .from("channels")
            .select("id")
            .eq("community_id", community.id)
            .limit(1)
            .maybeSingle();
          channelId = firstCh?.id;
        }
        if (channelId) {
          const username = String(
            event.payload.username ?? event.payload.display_name ?? "membro"
          );
          const rendered = action.text.replace(
            /\{\{usuario\}\}|\{user\}/gi,
            targetUserId ? `<@${targetUserId}>` : username
          );
          await admin.from("outbox").insert({
            community_id: community.id,
            channel_id: channelId,
            kind: "send",
            payload: { content: rendered },
            status: "pending",
          });
        }
      } else if (actionType === "send_dm" && action.text && targetUserId) {
        await queue.enqueue(community.id, async () => {
          const user = await client.users.fetch(targetUserId);
          await user.send(action.text!);
        });
      } else if (
        (actionType === "add_role" || actionType === "remove_role") &&
        action.role_id &&
        targetUserId
      ) {
        await admin.from("outbox").insert({
          community_id: community.id,
          channel_id: null,
          kind: actionType === "add_role" ? "role_add" : "role_remove",
          payload: {
            identity_id: event.payload.identity_id ?? null,
            external_user_id: targetUserId,
            role_id: action.role_id,
            reason: `Automação: ${auto.name}`,
          },
          status: "pending",
        });
      } else if (actionType === "delete_message" && event.payload.external_message_id) {
        await admin.from("outbox").insert({
          community_id: community.id,
          channel_id: (event.payload.channel_id as string | null) ?? null,
          kind: "delete",
          payload: {
            message_id: event.payload.message_id ?? null,
            external_message_id: event.payload.external_message_id,
          },
          status: "pending",
        });
      } else if (
        (actionType === "mute" || actionType === "kick" || actionType === "ban") &&
        targetUserId
      ) {
        await admin.from("outbox").insert({
          community_id: community.id,
          channel_id: null,
          kind: actionType,
          payload: {
            identity_id: event.payload.identity_id ?? null,
            external_user_id: targetUserId,
            duration_minutes: action.duration_minutes ?? 10,
            reason: `Automação: ${auto.name}`,
          },
          status: "pending",
        });
      } else if (actionType === "call_webhook" && action.url) {
        const safeCheck = await validateSafeWebhookUrl(action.url);
        if (safeCheck.safe) {
          await fetch(safeCheck.url.toString(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ event }),
            signal: AbortSignal.timeout(5000),
          }).catch(() => undefined);
        }
      }
    } catch (err) {
      console.warn(`[Worker Automations] Erro na ação ${actionType}:`, err);
    }
  }

  await admin.rpc("increment_automation_runs", { auto_id: auto.id });
  await emitEvent(admin, {
    workspaceId: auto.workspace_id,
    communityId: community.id,
    type: "automation.ran",
    payload: {
      automation_id: auto.id,
      name: auto.name,
      trigger_event: auto.trigger_event,
      platform: "discord",
    },
  });
}

export async function handleDiscordButtonInteraction(
  admin: SupabaseClient,
  interaction: ButtonInteraction
): Promise<void> {
  if (!interaction.guild || !interaction.member) return;

  // 1. Botão de verificação (dá cargo)
  if (interaction.customId.startsWith("verify_role:")) {
    const roleId = interaction.customId.slice("verify_role:".length);
    try {
      const member = await interaction.guild.members.fetch(interaction.user.id);
      await member.roles.add(roleId, "Verificação via botão do painel");
      await interaction.reply({
        content: "Verificação concluída! Seu acesso foi liberado.",
        ephemeral: true,
      });
    } catch {
      await interaction.reply({
        content:
          "Não foi possível atribuir o cargo. Verifique as permissões do bot.",
        ephemeral: true,
      });
    }
    return;
  }

  // 2. Botão de alternância de cargo (menu_cargos)
  if (interaction.customId.startsWith("toggle_role:")) {
    const roleId = interaction.customId.slice("toggle_role:".length);
    try {
      const member = await interaction.guild.members.fetch(interaction.user.id);
      if (member.roles.cache.has(roleId)) {
        await member.roles.remove(roleId, "Remoção de cargo via painel");
        await interaction.reply({
          content: "Cargo removido do seu perfil.",
          ephemeral: true,
        });
      } else {
        await member.roles.add(roleId, "Atribuição de cargo via painel");
        await interaction.reply({
          content: "Cargo adicionado ao seu perfil!",
          ephemeral: true,
        });
      }
    } catch {
      await interaction.reply({
        content:
          "Não foi possível alterar o cargo. Verifique as permissões do bot.",
        ephemeral: true,
      });
    }
    return;
  }

  // 3. Botão "Abrir ticket"
  if (interaction.customId === "open_ticket") {
    try {
      const channelId = await createDiscordTicketForUser(
        admin,
        interaction.guild,
        interaction.user
      );
      if (!channelId) return;
      await interaction.reply({
        content: `Ticket criado em <#${channelId}>!`,
        ephemeral: true,
      });
    } catch {
      await interaction.reply({
        content:
          "Não foi possível criar o canal do ticket. Verifique se o bot tem permissão Manage Channels.",
        ephemeral: true,
      });
    }
  }
}

export async function createDiscordTicketForUser(
  admin: SupabaseClient,
  guild: Guild,
  user: User
): Promise<string | null> {
  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("platform", "discord")
    .eq("external_id", guild.id)
    .maybeSingle();

  if (!community) return null;

  const cleanUser = user.username
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 18);

  const ticketChannel = await guild.channels.create({
    name: `ticket-${cleanUser || user.id.slice(-4)}`,
    type: ChannelType.GuildText,
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        deny: [PermissionFlagsBits.ViewChannel],
      },
      {
        id: user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      },
    ],
  });

  const { data: chRow } = await admin
    .from("channels")
    .upsert(
      {
        community_id: community.id,
        external_id: ticketChannel.id,
        name: ticketChannel.name,
        type: "ticket",
      },
      { onConflict: "community_id,external_id" }
    )
    .select("id")
    .single();

  const { data: ident } = await admin
    .from("identities")
    .select("id, person_id")
    .eq("community_id", community.id)
    .eq("external_user_id", user.id)
    .maybeSingle();

  await admin.from("tickets").insert({
    workspace_id: community.workspace_id,
    community_id: community.id,
    channel_id: chRow?.id ?? null,
    external_channel_id: ticketChannel.id,
    opener_person_id: ident?.person_id ?? null,
    opener_identity_id: ident?.id ?? null,
    title: `Ticket de ${user.username}`,
    status: "open",
  });

  await ticketChannel.send(
    `Olá <@${user.id}>! Nossa equipe responderá por aqui em breve.`
  );

  return ticketChannel.id;
}

async function expirePendingTelegramCaptchas(
  admin: SupabaseClient
): Promise<void> {
  const nowIso = new Date().toISOString();
  const { data: expired } = await admin
    .from("telegram_captchas")
    .select("*")
    .eq("status", "pending")
    .lte("expires_at", nowIso)
    .limit(20);

  for (const row of expired ?? []) {
    await admin.from("outbox").insert({
      community_id: row.community_id,
      channel_id: null,
      kind: "kick",
      payload: {
        channel_external_id: row.chat_external_id,
        external_user_id: row.user_external_id,
        reason: "Captcha não respondido em 2 minutos",
      },
      status: "pending",
    });

    await admin
      .from("telegram_captchas")
      .update({ status: "kicked" })
      .eq("id", row.id);
  }

  if ((expired ?? []).length > 0) {
    void triggerTelegramOutboxDrain();
  }
}

export function startAutomationEngine(
  admin: SupabaseClient,
  getClientForCommunity: (communityId: string) => Client | null,
  queue: CommunityTaskQueue,
  runtimeState?: WorkerRuntimeState
): void {
  admin
    .channel("discord-worker-automations-events")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "events",
      },
      async (payload) => {
        const event = payload.new as EventRow;
        if (event.type === "automation.ran") return;
        if (event.payload.platform === "telegram") return; // Telegram já executa síncrono no webhook

        // Evita disparo em loop para mensagens outbound do próprio painel
        if (event.type === "message.created" && event.payload.direction === "out") {
          return;
        }

        runtimeState?.markActivity();

        const client = event.community_id
          ? getClientForCommunity(event.community_id)
          : null;

        const cacheKey = `${event.workspace_id}:${event.type}`;
        const autos = await workerCaches.automations.getOrLoad(
          cacheKey,
          async () => {
            const { data } = await admin
              .from("automations")
              .select("*")
              .eq("workspace_id", event.workspace_id)
              .eq("trigger_event", event.type)
              .eq("enabled", true);
            return (data ?? []) as Array<Record<string, unknown>>;
          }
        );

        for (const auto of autos as unknown as AutomationRow[]) {
          if (
            auto.community_id &&
            event.community_id &&
            auto.community_id !== event.community_id
          ) {
            continue;
          }
          if (!matchesConditions(event, auto.conditions ?? {})) continue;
          if (!client) continue;
          await runDiscordAutomation(admin, client, queue, auto, event);
        }
      }
    )
    .subscribe((status) => {
      runtimeState?.realtime.updateStatus("automations-events", status);
      if (shouldEmitRealtimeStatusLog(status)) {
        logWorker(
          status === "CHANNEL_ERROR" || status === "TIMED_OUT" ? "warn" : "info",
          "Worker",
          `Supabase Realtime automations: ${status}`,
          undefined,
          `rt_automations_${status}`
        );
      }
    });

  const scheduleCaptchaSweep = () => {
    const delayMs = computeJitteredDelayMs(
      WORKER_POLL_INTERVALS.telegramCaptchasMs,
      0.1
    );
    const timer = setTimeout(async () => {
      if (!runtimeState || runtimeState.activeTelegramCommunities > 0) {
        await expirePendingTelegramCaptchas(admin).catch(() => {});
      }
      scheduleCaptchaSweep();
    }, delayMs);
    timer.unref?.();
  };
  scheduleCaptchaSweep();
}
