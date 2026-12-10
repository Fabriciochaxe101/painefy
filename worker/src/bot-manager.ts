import type { SupabaseClient } from "@supabase/supabase-js";
import {
  Client,
  Events,
  GatewayIntentBits,
  type Guild,
} from "discord.js";
import { decryptWorkerSecret } from "./crypto.js";
import {
  seedCommunityRoutingSignatures,
  WORKER_POLL_INTERVALS,
} from "./consumption.js";
import { logWorker } from "./logger.js";
import type { WorkerRuntimeState } from "./runtime-state.js";
import { reportWorkerError } from "./sentry.js";
import {
  computeBackoffDelayMs,
  EventDeduplicator,
  hashBotTokenKey,
  isAuthFailureError,
  sanitizeWorkerErrorSummary,
} from "./bot-primitives.js";

export {
  computeBackoffDelayMs,
  EventDeduplicator,
  hashBotTokenKey,
  isAuthFailureError,
  sanitizeWorkerErrorSummary,
};

export type WorkerBotMode = "official" | "custom";

export type WorkerBotConnectionStatus =
  | "online"
  | "offline"
  | "reconnecting"
  | "auth_error"
  | "insufficient_permissions"
  | "unknown";

export interface ManagedCommunityEntry {
  id: string;
  workspace_id: string;
  external_id: string;
  name: string;
  discord_bot_mode: WorkerBotMode;
  bot_application_id: string | null;
  bot_username: string | null;
}

export interface BotSessionSnapshot {
  botKey: string;
  mode: WorkerBotMode;
  applicationId: string | null;
  botUsername: string | null;
  status: WorkerBotConnectionStatus;
  hasLease: boolean;
  pingMs: number | null;
  guildCount: number;
  reconnectCount: number;
  invalidSessionTimestamps: number[];
  conflictDetected: boolean;
  lastConnectedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  communityIds: string[];
}

export interface ManagedBotSession {
  botKey: string;
  mode: WorkerBotMode;
  token: string;
  client: Client | null;
  status: WorkerBotConnectionStatus;
  hasLease: boolean;
  reconnectAttempts: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  invalidSessionTimestamps: number[];
  conflictDetected: boolean;
  lastConnectedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  authFatal: boolean;
  destroyed: boolean;
  communityIds: Set<string>;
  guildToCommunityId: Map<string, string>;
}

export interface SessionLifecycleHooks {
  onGuildReady: (session: ManagedBotSession, guild: Guild) => Promise<void>;
  onBindClientListeners: (session: ManagedBotSession, client: Client) => void;
}

/**
 * Gerenciador central de múltiplas sessões Discord Gateway no Worker:
 * - 1 sessão Gateway por token único (bot oficial + 1 por token próprio único).
 * - Se um mesmo bot próprio administra múltiplos servidores no workspace, compartilha 1 sessão.
 * - Isolamento estrito de comunidade/workspace: nunca faz fallback para bot oficial quando `custom`.
 * - Leases distribuídos por bot via `acquire_worker_lease` para múltiplas instâncias de worker.
 */
export class ManagedDiscordBotPool {
  readonly instanceId: string;
  readonly dedup = new EventDeduplicator(60_000, 8_000);
  private readonly admin: SupabaseClient;
  private readonly officialToken: string | null;
  private readonly hooks: SessionLifecycleHooks;

  private readonly sessions = new Map<string, ManagedBotSession>();
  private readonly communityToBotKey = new Map<string, string>();
  private readonly communityToToken = new Map<string, string>();
  private readonly communityMeta = new Map<string, ManagedCommunityEntry>();
  private readonly routingSignatures = new Map<string, string>();
  private readonly runtimeState: WorkerRuntimeState | null;
  private reconciling = false;
  private renewingLeases = false;
  private discordCommunityCount = 0;
  private telegramCommunityCount = 0;

  getRoutingSignatures(): Map<string, string> {
    return this.routingSignatures;
  }

  getInventoryCounts(): { discord: number; telegram: number; sessions: number } {
    return {
      discord: this.discordCommunityCount,
      telegram: this.telegramCommunityCount,
      sessions: this.sessions.size,
    };
  }

  hasActiveSessions(): boolean {
    return this.sessions.size > 0;
  }

  constructor(params: {
    admin: SupabaseClient;
    officialToken?: string | null;
    instanceId: string;
    hooks: SessionLifecycleHooks;
    runtimeState?: WorkerRuntimeState;
  }) {
    this.admin = params.admin;
    this.officialToken = params.officialToken?.trim() || null;
    this.instanceId = params.instanceId;
    this.hooks = params.hooks;
    this.runtimeState = params.runtimeState ?? null;
  }

  getClientForCommunity(communityId: string): Client | null {
    const botKey = this.communityToBotKey.get(communityId);
    if (!botKey) return null;
    const session = this.sessions.get(botKey);
    if (!session || !session.client || session.destroyed) return null;
    return session.client;
  }

  getTokenForCommunity(communityId: string): string | null {
    return this.communityToToken.get(communityId) ?? null;
  }

  getCommunityMeta(communityId: string): ManagedCommunityEntry | null {
    return this.communityMeta.get(communityId) ?? null;
  }

  /**
   * Garante que uma sessão só processe eventos da guild se aquela comunidade
   * estiver explicitamente vinculada a este mesmo `botKey` (isolamento entre workspaces/bots).
   */
  resolveOwnedCommunityForGuild(
    botKey: string,
    guildExternalId: string
  ): ManagedCommunityEntry | null {
    const session = this.sessions.get(botKey);
    if (!session) return null;
    const commId = session.guildToCommunityId.get(guildExternalId);
    if (!commId) return null;
    return this.communityMeta.get(commId) ?? null;
  }

  getSessionsSnapshot(): BotSessionSnapshot[] {
    const list: BotSessionSnapshot[] = [];
    for (const session of this.sessions.values()) {
      const pingRaw = session.client?.ws.ping;
      list.push({
        botKey: session.botKey,
        mode: session.mode,
        applicationId: session.client?.user?.id ?? null,
        botUsername: session.client?.user?.tag ?? null,
        status: session.status,
        hasLease: session.hasLease,
        pingMs:
          typeof pingRaw === "number" && Number.isFinite(pingRaw) && pingRaw >= 0
            ? Math.round(pingRaw)
            : null,
        guildCount: session.client?.guilds.cache.size ?? 0,
        reconnectCount: session.reconnectAttempts,
        invalidSessionTimestamps: [...session.invalidSessionTimestamps],
        conflictDetected: session.conflictDetected,
        lastConnectedAt: session.lastConnectedAt,
        lastErrorCode: session.lastErrorCode,
        lastErrorMessage: session.lastErrorMessage,
        communityIds: Array.from(session.communityIds),
      });
    }
    return list;
  }

  getTotalReadyGuildsCount(): number {
    let total = 0;
    for (const s of this.sessions.values()) {
      total += s.client?.guilds.cache.size ?? 0;
    }
    return total;
  }

  getAnyReadyCount(): number {
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.client?.isReady()) count += 1;
    }
    return count;
  }

  getAverageWsPingMs(): number {
    const pings: number[] = [];
    for (const s of this.sessions.values()) {
      const p = s.client?.ws.ping;
      if (typeof p === "number" && Number.isFinite(p) && p >= 0) {
        pings.push(p);
      }
    }
    if (pings.length === 0) return -1;
    return Math.round(pings.reduce((a, b) => a + b, 0) / pings.length);
  }

  private async acquireBotLease(botKey: string): Promise<boolean> {
    try {
      const { data, error } = await this.admin.rpc("acquire_worker_lease", {
        p_lock_name: `discord-bot:${botKey}`,
        p_instance_id: this.instanceId,
        p_ttl_seconds: WORKER_POLL_INTERVALS.lockTtlSeconds,
      });
      if (error) return true;
      return Boolean(data);
    } catch {
      return true;
    }
  }

  private async releaseBotLease(botKey: string): Promise<void> {
    try {
      await this.admin.rpc("release_worker_lease", {
        p_lock_name: `discord-bot:${botKey}`,
        p_instance_id: this.instanceId,
      });
    } catch {
      // RPC pode não existir antes de aplicar migration 0033
    }
  }

  private async markCustomBotError(
    comm: ManagedCommunityEntry,
    status: WorkerBotConnectionStatus,
    errorCode: string,
    message: string
  ) {
    const nowIso = new Date().toISOString();
    await this.admin
      .from("communities")
      .update({
        bot_status: status === "online" ? "online" : "error",
        last_health_check_at: nowIso,
      })
      .eq("id", comm.id);

    try {
      await this.admin.from("bot_health_metrics").upsert(
        {
          community_id: comm.id,
          workspace_id: comm.workspace_id,
          platform: "discord",
          bot_mode: comm.discord_bot_mode,
          bot_name: comm.bot_username,
          bot_application_id: comm.bot_application_id,
          connection_status: status,
          last_error_code: errorCode,
          last_error_message: message.slice(0, 280),
          updated_at: nowIso,
        },
        { onConflict: "community_id" }
      );
    } catch {
      // ignora antes da 0033
    }
  }

  /**
   * Reconcilia as comunidades Discord do banco com as sessões Gateway ativas:
   * - Cria sessões para bots novos
   * - Atualiza roteamento guild -> community
   * - Destrói sessões cujo token mudou ou não possui mais comunidades ativas
   */
  async reconcile(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;

    try {
      const { data: allComms } = await this.admin
        .from("communities")
        .select(
          "id, workspace_id, platform, external_id, name, bot_status, discord_bot_mode, bot_application_id, bot_username"
        );

      const allRows = allComms ?? [];
      const telegramRows = allRows.filter((c) => c.platform === "telegram");
      const comms = allRows.filter((c) => c.platform === "discord");
      this.discordCommunityCount = comms.length;
      this.telegramCommunityCount = telegramRows.length;

      const commList = comms.map((c) => ({
        id: c.id as string,
        workspace_id: c.workspace_id as string,
        external_id: c.external_id as string,
        name: c.name as string,
        bot_status: (c.bot_status as string | null) ?? "connecting",
        discord_bot_mode:
          c.discord_bot_mode === "custom" ? ("custom" as const) : ("official" as const),
        bot_application_id: (c.bot_application_id as string | null) ?? null,
        bot_username: (c.bot_username as string | null) ?? null,
      }));

      const customIds = commList
        .filter((c) => c.discord_bot_mode === "custom")
        .map((c) => c.id);

      const secretMap = new Map<string, string>();
      if (customIds.length > 0) {
        const { data: secrets } = await this.admin
          .from("community_secrets")
          .select("community_id, encrypted_bot_token")
          .in("community_id", customIds);

        for (const s of secrets ?? []) {
          if (s.encrypted_bot_token) {
            secretMap.set(
              s.community_id as string,
              s.encrypted_bot_token as string
            );
          }
        }
      }

      seedCommunityRoutingSignatures(
        this.routingSignatures,
        commList.map((c) => ({
          id: c.id,
          platform: "discord",
          workspace_id: c.workspace_id,
          external_id: c.external_id,
          discord_bot_mode: c.discord_bot_mode,
          bot_application_id: c.bot_application_id,
          bot_token_encrypted: secretMap.get(c.id) ?? "",
        }))
      );

      const desiredBots = new Map<
        string,
        {
          mode: WorkerBotMode;
          token: string;
          communities: Array<ManagedCommunityEntry & { bot_status: string }>;
        }
      >();

      this.communityToBotKey.clear();
      this.communityToToken.clear();
      this.communityMeta.clear();

      for (const comm of commList) {
        this.communityMeta.set(comm.id, comm);

        if (comm.discord_bot_mode === "custom") {
          const enc = secretMap.get(comm.id);
          if (!enc) {
            // NUNCA cai para o token oficial se o cliente selecionou bot próprio
            await this.markCustomBotError(
              comm,
              "auth_error",
              "custom_bot_token_missing",
              "Bot próprio selecionado, mas o token não está configurado. Reconecte em Comunidades."
            );
            continue;
          }

          let plain = "";
          try {
            plain = decryptWorkerSecret(enc).trim();
          } catch {
            await this.markCustomBotError(
              comm,
              "auth_error",
              "custom_bot_decrypt_failed",
              "Falha ao descriptografar token do bot próprio no worker."
            );
            continue;
          }

          if (!plain) {
            await this.markCustomBotError(
              comm,
              "auth_error",
              "custom_bot_token_missing",
              "Token do bot próprio vazio."
            );
            continue;
          }

          const botKey = hashBotTokenKey(plain);
          this.communityToBotKey.set(comm.id, botKey);
          this.communityToToken.set(comm.id, plain);

          const group = desiredBots.get(botKey) ?? {
            mode: "custom" as const,
            token: plain,
            communities: [],
          };
          group.communities.push(comm);
          desiredBots.set(botKey, group);
        } else if (this.officialToken) {
          const botKey = "official";
          this.communityToBotKey.set(comm.id, botKey);
          this.communityToToken.set(comm.id, this.officialToken);

          const group = desiredBots.get(botKey) ?? {
            mode: "official" as const,
            token: this.officialToken,
            communities: [],
          };
          group.communities.push(comm);
          desiredBots.set(botKey, group);
        }
      }

      // Repouso inteligente: NÃO abre sessão Discord Gateway quando não há comunidades oficiais ativas,
      // a menos que DISCORD_KEEP_OFFICIAL_ALWAYS_ON=true seja solicitado explicitamente.
      const keepOfficialIdle = process.env.DISCORD_KEEP_OFFICIAL_ALWAYS_ON === "true";
      if (keepOfficialIdle && this.officialToken && !desiredBots.has("official")) {
        desiredBots.set("official", {
          mode: "official",
          token: this.officialToken,
          communities: [],
        });
      }

      // Remove sessões obsoletas
      for (const [existingKey, session] of this.sessions.entries()) {
        if (!desiredBots.has(existingKey)) {
          await this.destroySession(existingKey, session);
        }
      }

      // Cria ou atualiza sessões desejadas
      for (const [botKey, spec] of desiredBots.entries()) {
        let session = this.sessions.get(botKey);
        if (!session) {
          session = {
            botKey,
            mode: spec.mode,
            token: spec.token,
            client: null,
            status: "reconnecting",
            hasLease: false,
            reconnectAttempts: 0,
            reconnectTimer: null,
            invalidSessionTimestamps: [],
            conflictDetected: false,
            lastConnectedAt: null,
            lastErrorCode: null,
            lastErrorMessage: null,
            authFatal: false,
            destroyed: false,
            communityIds: new Set(),
            guildToCommunityId: new Map(),
          };
          this.sessions.set(botKey, session);
        }

        session.communityIds = new Set(spec.communities.map((c) => c.id));
        session.guildToCommunityId = new Map(
          spec.communities.map((c) => [c.external_id, c.id])
        );

        // Se o usuário pediu reconexão manual ("connecting"), limpa falha fatal anterior (ex.: após ativar Intents 4014)
        if (
          session.authFatal &&
          spec.communities.some((c) => c.bot_status === "connecting")
        ) {
          session.authFatal = false;
          session.reconnectAttempts = 0;
          session.lastErrorCode = null;
          session.lastErrorMessage = null;
        }

        const leaseOk = await this.acquireBotLease(botKey);
        session.hasLease = leaseOk;

        if (!leaseOk) {
          if (session.client) {
            await this.teardownClientOnly(session);
            session.status = "offline";
          }
          continue;
        }

        if (!session.client && !session.authFatal && !session.reconnectTimer) {
          await this.connectSession(session);
        }
      }
      this.runtimeState?.updateInventory({
        discord: this.discordCommunityCount,
        telegram: this.telegramCommunityCount,
        sessions: this.sessions.size,
      });
    } finally {
      this.reconciling = false;
    }
  }

  /**
   * Renova apenas os leases dos bots atualmente conectados, sem consultar
   * novamente `communities` ou `community_secrets`. Zero chamadas quando 0 sessões.
   */
  async renewActiveLeases(): Promise<void> {
    if (this.renewingLeases || this.reconciling || this.sessions.size === 0) return;
    this.renewingLeases = true;
    try {
      for (const [botKey, session] of this.sessions.entries()) {
        if (session.destroyed) continue;
        const leaseOk = await this.acquireBotLease(botKey);
        session.hasLease = leaseOk;
        if (!leaseOk && session.client) {
          await this.teardownClientOnly(session);
          session.status = "offline";
        } else if (
          leaseOk &&
          !session.client &&
          !session.authFatal &&
          !session.reconnectTimer
        ) {
          await this.connectSession(session);
        }
      }
    } finally {
      this.renewingLeases = false;
    }
  }

  private async connectSession(session: ManagedBotSession): Promise<void> {
    if (session.destroyed || session.authFatal || !session.hasLease) return;

    const client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.GuildVoiceStates,
      ],
    });
    session.client = client;
    session.status = "reconnecting";

    this.hooks.onBindClientListeners(session, client);

    client.once(Events.ClientReady, async (readyClient) => {
      session.status = "online";
      session.reconnectAttempts = 0;
      session.lastConnectedAt = new Date().toISOString();
      session.lastErrorCode = null;
      session.lastErrorMessage = null;

      logWorker(
        "info",
        "Worker",
        `Bot (${session.mode}:${session.botKey}) conectado como ${readyClient.user.tag} em ${readyClient.guilds.cache.size} servidor(es)`,
        undefined,
        `ready_${session.botKey}`
      );

      for (const commId of session.communityIds) {
        const comm = this.communityMeta.get(commId);
        if (!comm) continue;
        try {
          await this.admin.from("bot_health_metrics").upsert(
            {
              community_id: comm.id,
              workspace_id: comm.workspace_id,
              platform: "discord",
              bot_mode: session.mode,
              bot_name: readyClient.user.tag,
              bot_application_id: readyClient.user.id,
              connection_status: "online",
              gateway_latency_ms: Math.max(0, Math.round(readyClient.ws.ping)),
              last_connected_at: session.lastConnectedAt,
              conflict_detected: session.conflictDetected,
              conflict_note: session.conflictDetected
                ? "Sessões invalidadas recentes: confirme se este token não está em uso simultâneo em outro processo."
                : null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "community_id" }
          );
          await this.admin.from("bot_monitoring_events").insert({
            workspace_id: comm.workspace_id,
            community_id: comm.id,
            bot_name: readyClient.user.tag,
            bot_mode: session.mode,
            event_type: "gateway.ready",
            status: "success",
            correlation_id: `gw_${Date.now().toString(36)}_${session.botKey}`,
            metadata: {
              ping_ms: Math.round(readyClient.ws.ping),
              guilds: readyClient.guilds.cache.size,
            },
          });
        } catch {
          // tabelas opcionais antes de 0033
        }
      }

      for (const guild of readyClient.guilds.cache.values()) {
        if (session.guildToCommunityId.has(guild.id)) {
          await this.hooks.onGuildReady(session, guild);
        }
      }
    });

    client.on(Events.ShardDisconnect, (closeEvent) => {
      if (session.destroyed) return;
      const code = closeEvent?.code;
      const reason = sanitizeWorkerErrorSummary(
        closeEvent?.reason || `Shard disconnect HTTP/WS ${code ?? "desconhecido"}`
      );
      session.lastErrorCode = code ? String(code) : "shard_disconnect";
      session.lastErrorMessage = reason;

      if (code === 4004 || code === 4014) {
        session.authFatal = true;
        session.status = "auth_error";
        void this.handleFatalSessionError(
          session,
          String(code),
          code === 4014
            ? "Intents privilegiados (Message Content / Server Members) não habilitados no Discord Developer Portal."
            : "Token do bot inválido ou revogado pelo Discord (WS 4004)."
        );
        return;
      }

      const now = Date.now();
      session.invalidSessionTimestamps = session.invalidSessionTimestamps
        .filter((ts) => now - ts < 5 * 60_000)
        .concat(now);

      if (session.invalidSessionTimestamps.length >= 3) {
        session.conflictDetected = true;
      }

      this.scheduleReconnect(session);
    });

    client.on(Events.Error, (err) => {
      if (session.destroyed) return;
      const summary = sanitizeWorkerErrorSummary(err);
      session.lastErrorMessage = summary;
      logWorker(
        "warn",
        "Worker",
        `Erro Gateway (${session.mode}:${session.botKey}): ${summary}`,
        undefined,
        `gw_err_${session.botKey}`
      );
      if (isAuthFailureError(err)) {
        session.authFatal = true;
        session.status = "auth_error";
        void this.handleFatalSessionError(session, "auth_error", summary);
      }
    });

    try {
      await client.login(session.token);
    } catch (err) {
      const summary = sanitizeWorkerErrorSummary(err);
      session.lastErrorMessage = summary;

      if (isAuthFailureError(err)) {
        session.authFatal = true;
        session.status = "auth_error";
        session.lastErrorCode = "4004";
        await this.handleFatalSessionError(session, "auth_error", summary);
        await this.teardownClientOnly(session);
        return;
      }

      this.scheduleReconnect(session);
      await reportWorkerError(
        this.admin,
        `Falha ao conectar Gateway (${session.mode}:${session.botKey})`,
        err
      );
    }
  }

  private scheduleReconnect(session: ManagedBotSession): void {
    if (session.destroyed || session.authFatal || session.reconnectTimer) return;

    session.status = "reconnecting";
    const delayMs = computeBackoffDelayMs(session.reconnectAttempts);
    session.reconnectAttempts += 1;

    for (const commId of session.communityIds) {
      const comm = this.communityMeta.get(commId);
      if (!comm) continue;
      void this.admin.rpc("increment_bot_health_counter", {
        p_community_id: comm.id,
        p_reconnect_delta: 1,
      });
    }

    session.reconnectTimer = setTimeout(async () => {
      session.reconnectTimer = null;
      await this.teardownClientOnly(session);
      const leaseOk = await this.acquireBotLease(session.botKey);
      session.hasLease = leaseOk;
      if (leaseOk && !session.destroyed && !session.authFatal) {
        await this.connectSession(session);
      }
    }, delayMs);
  }

  private async handleFatalSessionError(
    session: ManagedBotSession,
    errorCode: string,
    message: string
  ) {
    for (const commId of session.communityIds) {
      const comm = this.communityMeta.get(commId);
      if (!comm) continue;
      await this.markCustomBotError(comm, "auth_error", errorCode, message);
      try {
        await this.admin.from("bot_monitoring_events").insert({
          workspace_id: comm.workspace_id,
          community_id: comm.id,
          bot_name: comm.bot_username,
          bot_mode: session.mode,
          event_type: "gateway.auth_error",
          status: "error",
          error_code: errorCode,
          error_summary: message.slice(0, 280),
          correlation_id: `gw_err_${Date.now().toString(36)}`,
        });
      } catch {
        // ignora se 0033 não aplicada
      }
    }
  }

  private async teardownClientOnly(session: ManagedBotSession): Promise<void> {
    if (session.reconnectTimer) {
      clearTimeout(session.reconnectTimer);
      session.reconnectTimer = null;
    }
    if (session.client) {
      try {
        session.client.removeAllListeners();
        session.client.destroy();
      } catch {
        // ignore
      }
      session.client = null;
    }
  }

  private async destroySession(
    botKey: string,
    session: ManagedBotSession
  ): Promise<void> {
    session.destroyed = true;
    await this.teardownClientOnly(session);
    await this.releaseBotLease(botKey);
    this.sessions.delete(botKey);
  }

  async shutdownAll(): Promise<void> {
    const guildIds: string[] = [];
    for (const session of this.sessions.values()) {
      for (const gId of session.guildToCommunityId.keys()) {
        guildIds.push(gId);
      }
    }

    if (guildIds.length > 0) {
      await this.admin
        .from("communities")
        .update({
          bot_status: "offline",
          bot_offline_since: new Date().toISOString(),
        })
        .eq("platform", "discord")
        .in("external_id", guildIds);
    }

    const keys = Array.from(this.sessions.entries());
    for (const [k, s] of keys) {
      await this.destroySession(k, s);
    }
  }
}
