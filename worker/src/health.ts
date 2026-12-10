import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PermissionFlagsBits, type Client, type Guild } from "discord.js";
import type { ManagedDiscordBotPool } from "./bot-manager.js";
import { WORKER_POLL_INTERVALS } from "./consumption.js";
import { decryptWorkerSecret } from "./crypto.js";
import { logWorker } from "./logger.js";
import {
  computeJitteredDelayMs,
  type WorkerRuntimeState,
} from "./runtime-state.js";

export interface HealthIssueRecord {
  code: string;
  severity: "warning" | "critical";
  message: string;
  fixHint: string;
}

const REQUIRED_DISCORD_PERMS: Array<[bigint, string]> = [
  [PermissionFlagsBits.ViewChannel, "Ver canais"],
  [PermissionFlagsBits.SendMessages, "Enviar mensagens"],
  [PermissionFlagsBits.ReadMessageHistory, "Ver histórico de mensagens"],
  [PermissionFlagsBits.ManageMessages, "Gerenciar mensagens"],
  [PermissionFlagsBits.KickMembers, "Expulsar membros"],
  [PermissionFlagsBits.BanMembers, "Banir membros"],
  [PermissionFlagsBits.ModerateMembers, "Silenciar membros (Timeout)"],
  [PermissionFlagsBits.ManageRoles, "Gerenciar cargos"],
  [PermissionFlagsBits.CreateInstantInvite, "Criar convite"],
];

function decryptBotTokenIfConfigured(payload: string): string | null {
  try {
    return decryptWorkerSecret(payload);
  } catch {
    return null;
  }
}

export async function inspectDiscordGuildHealth(
  admin: SupabaseClient,
  guild: Guild,
  communityId: string
): Promise<HealthIssueRecord[]> {
  const issues: HealthIssueRecord[] = [];
  const meMember =
    guild.members.me ?? (await guild.members.fetchMe().catch(() => null));

  if (!meMember) {
    issues.push({
      code: "discord_bot_unreachable",
      severity: "critical",
      message: "Não foi possível localizar o bot dentro deste servidor.",
      fixHint: "Reconecte o bot pelo link oficial em Comunidades.",
    });
    return issues;
  }

  const missing = REQUIRED_DISCORD_PERMS.filter(
    ([flag]) => !meMember.permissions.has(flag)
  ).map(([, label]) => label);

  if (missing.length > 0) {
    issues.push({
      code: "discord_missing_permissions",
      severity:
        missing.includes("Ver canais") || missing.includes("Enviar mensagens")
          ? "critical"
          : "warning",
      message: `Permissões ausentes no servidor: ${missing.join(", ")}.`,
      fixHint:
        "Abra Configurações do Servidor → Cargos no Discord e ative as permissões para o cargo do bot.",
    });
  }

  // Checa se o cargo mais alto do bot está acima dos cargos gerenciados por automações e inbound hooks
  const { data: commRow } = await admin
    .from("communities")
    .select("workspace_id")
    .eq("id", communityId)
    .maybeSingle();

  const managedRoles = new Map<string, string>();
  if (commRow?.workspace_id) {
    const [{ data: automations }, { data: hooks }] = await Promise.all([
      admin
        .from("automations")
        .select("name, community_id, actions")
        .eq("workspace_id", commRow.workspace_id)
        .eq("enabled", true),
      admin
        .from("inbound_hooks")
        .select("name, action")
        .eq("workspace_id", commRow.workspace_id)
        .eq("enabled", true),
    ]);

    for (const auto of automations ?? []) {
      if (auto.community_id && auto.community_id !== communityId) continue;
      const actions = Array.isArray(auto.actions)
        ? (auto.actions as Array<{ type?: string; role_id?: string }>)
        : [];
      for (const act of actions) {
        if (
          (act.type === "add_role" || act.type === "remove_role") &&
          typeof act.role_id === "string" &&
          act.role_id.trim()
        ) {
          if (!managedRoles.has(act.role_id.trim())) {
            managedRoles.set(act.role_id.trim(), `automação "${auto.name}"`);
          }
        }
      }
    }

    for (const hook of hooks ?? []) {
      const act = hook.action as
        | { type?: string; community_id?: string; role_id?: string }
        | null;
      if (!act) continue;
      if (act.community_id && act.community_id !== communityId) continue;
      if (
        (act.type === "add_role" || act.type === "remove_role") &&
        typeof act.role_id === "string" &&
        act.role_id.trim()
      ) {
        if (!managedRoles.has(act.role_id.trim())) {
          managedRoles.set(act.role_id.trim(), `hook "${hook.name}"`);
        }
      }
    }
  }

  const botTopPos = meMember.roles.highest.position;
  const blockedRoles: string[] = [];
  for (const [roleId, sourceLabel] of managedRoles.entries()) {
    const role =
      guild.roles.cache.get(roleId) ??
      (await guild.roles.fetch(roleId).catch(() => null));
    if (role && role.position >= botTopPos) {
      blockedRoles.push(`${role.name} (${sourceLabel})`);
    }
  }

  if (blockedRoles.length > 0) {
    issues.push({
      code: "role_hierarchy",
      severity: "critical",
      message: `O cargo do bot está abaixo dos cargos que precisa gerenciar: ${blockedRoles.join(", ")}.`,
      fixHint:
        "Em Configurações do Servidor → Cargos, arraste o cargo do bot acima dos cargos usados em automações e hooks.",
    });
  }

  return issues;
}

async function emitDeduplicatedWorkerNotification(
  admin: SupabaseClient,
  opts: {
    workspaceId: string;
    communityId: string | null;
    type: "bot_offline" | "token_invalid" | "health_warning";
    severity?: "warning" | "critical";
    title: string;
    body: string;
    linkHref?: string;
    dedupKey: string;
  }
) {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recent } = await admin
    .from("notifications")
    .select("id")
    .eq("workspace_id", opts.workspaceId)
    .eq("dedup_key", opts.dedupKey)
    .gte("created_at", since24h)
    .limit(1)
    .maybeSingle();

  if (recent) return;

  const { data: admins } = await admin
    .from("workspace_members")
    .select("user_id")
    .eq("workspace_id", opts.workspaceId)
    .in("role", ["owner", "admin"]);

  const adminIds = (admins ?? []).map((a) => a.user_id as string);
  const { data: prefs } =
    adminIds.length > 0
      ? await admin
          .from("notification_preferences")
          .select("user_id, in_app_enabled, email_enabled")
          .eq("workspace_id", opts.workspaceId)
          .eq("event_type", opts.type)
          .in("user_id", adminIds)
      : { data: [] };

  const prefMap = new Map(
    (prefs ?? []).map((p) => [p.user_id as string, p])
  );

  const inAppAllowed =
    adminIds.length === 0 ||
    adminIds.some((id) => prefMap.get(id)?.in_app_enabled ?? true);

  let notificationId: string | null = null;
  if (inAppAllowed) {
    const { data: inserted } = await admin
      .from("notifications")
      .insert({
        workspace_id: opts.workspaceId,
        user_id: null,
        community_id: opts.communityId,
        type: opts.type,
        severity: opts.severity ?? "critical",
        title: opts.title,
        body: opts.body,
        link_href: opts.linkHref ?? "/painel/comunidades/monitoramento",
        dedup_key: opts.dedupKey,
      })
      .select("id")
      .maybeSingle();
    notificationId = inserted?.id ?? null;
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (!resendKey || adminIds.length === 0) return;

  const emails: string[] = [];
  for (const uid of adminIds) {
    if ((prefMap.get(uid)?.email_enabled ?? true) === false) continue;
    const { data: u } = await admin.auth.admin.getUserById(uid);
    if (u.user?.email) emails.push(u.user.email);
  }
  if (emails.length === 0) return;

  try {
    const from =
      process.env.RESEND_FROM_EMAIL?.trim() || "Painefy <noreply@painefy.com>";
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: emails,
        subject: `[Painefy Alerta] ${opts.title}`,
        html: `<p><strong>${opts.title}</strong></p><p>${opts.body}</p>`,
      }),
    });

    if (res.ok && notificationId) {
      await admin
        .from("notifications")
        .update({ emailed_at: new Date().toISOString() })
        .eq("id", notificationId);
    }
  } catch {
    // Falha de e-mail não interrompe loop de health check
  }
}

let lastDbHeartbeatDigest = "";
let lastDbHeartbeatAtMs = 0;

function writeLocalAliveFile(): void {
  try {
    const hbFile =
      process.env.WORKER_HEARTBEAT_FILE?.trim() ||
      path.join(os.tmpdir(), "painefy-worker-alive");
    fs.writeFileSync(hbFile, String(Date.now()), "utf8");
  } catch {
    // Sistema de arquivos somente leitura ou restrito não deve parar o heartbeat em banco
  }
}

async function writeHeartbeat(
  admin: SupabaseClient,
  pool: ManagedDiscordBotPool,
  force = false
): Promise<boolean> {
  writeLocalAliveFile();

  const nowMs = Date.now();
  const sessions = pool.getSessionsSnapshot();
  const readyCount = pool.getAnyReadyCount();
  const guilds = pool.getTotalReadyGuildsCount();
  const status = sessions.length === 0 || readyCount > 0 ? "online" : "degraded";
  const digest = `${status}|${guilds}|${sessions.length}|${readyCount}`;

  if (
    !force &&
    digest === lastDbHeartbeatDigest &&
    nowMs - lastDbHeartbeatAtMs < WORKER_POLL_INTERVALS.heartbeatDbMaxAgeMs
  ) {
    return false;
  }

  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  await admin.from("worker_heartbeats").upsert(
    {
      id: "discord-main",
      worker_name: "Discord Multi-Bot & Queue Worker",
      status,
      last_seen_at: new Date(nowMs).toISOString(),
      metadata: {
        guilds,
        wsPingMs: pool.getAverageWsPingMs(),
        activeBotSessions: sessions.length,
        readyBotSessions: readyCount,
        memoryMb: memMb,
        uptimeSec: Math.round(process.uptime()),
      },
    },
    { onConflict: "id" }
  );

  lastDbHeartbeatDigest = digest;
  lastDbHeartbeatAtMs = nowMs;
  return true;
}

const lastHealthDigestByCommunity = new Map<
  string,
  { digest: string; updatedAtMs: number }
>();

function computeIssuesDigest(issues: HealthIssueRecord[]): string {
  if (issues.length === 0) return "";
  return issues.map((i) => `${i.code}:${i.severity}:${i.message}`).join("|");
}

async function runPeriodicHealthAudit(
  admin: SupabaseClient,
  pool: ManagedDiscordBotPool,
  runtimeState?: WorkerRuntimeState
) {
  if (runtimeState && runtimeState.activeTotalCommunities === 0) {
    return;
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const sessionMap = new Map(
    pool
      .getSessionsSnapshot()
      .flatMap((s) => s.communityIds.map((cid) => [cid, s] as const))
  );

  // 1. Checa todas as comunidades cadastradas
  const { data: communities } = await admin
    .from("communities")
    .select(
      "id, workspace_id, platform, external_id, name, bot_status, bot_offline_since, discord_bot_mode, bot_username, bot_application_id"
    );

  if (!communities || communities.length === 0) {
    return;
  }

  for (const comm of communities) {
    if (comm.platform === "discord") {
      const client = pool.getClientForCommunity(comm.id as string);
      const sessionSnap = sessionMap.get(comm.id as string);
      const guild = client?.guilds.cache.get(comm.external_id as string);

      if (!client || !client.isReady() || !guild) {
        const offlineSince = comm.bot_offline_since ?? nowIso;
        const connStatus = sessionSnap?.status ?? "offline";
        const isAuthErr = connStatus === "auth_error";

        await admin
          .from("communities")
          .update({
            bot_status: isAuthErr ? "error" : "offline",
            bot_offline_since: offlineSince,
            last_health_check_at: nowIso,
          })
          .eq("id", comm.id);

        try {
          await admin.from("bot_health_metrics").upsert(
            {
              community_id: comm.id,
              workspace_id: comm.workspace_id,
              platform: "discord",
              bot_mode: comm.discord_bot_mode === "custom" ? "custom" : "official",
              bot_name: sessionSnap?.botUsername ?? comm.bot_username ?? null,
              bot_application_id:
                sessionSnap?.applicationId ?? comm.bot_application_id ?? null,
              connection_status: isAuthErr
                ? "auth_error"
                : connStatus === "reconnecting"
                  ? "reconnecting"
                  : "offline",
              gateway_latency_ms: sessionSnap?.pingMs ?? null,
              conflict_detected: sessionSnap?.conflictDetected ?? false,
              last_error_code: sessionSnap?.lastErrorCode ?? "guild_unreachable",
              last_error_message:
                sessionSnap?.lastErrorMessage ??
                "Bot desconectado ou servidor inacessível via Gateway.",
              updated_at: nowIso,
            },
            { onConflict: "community_id" }
          );
        } catch {
          // ignora antes da 0033
        }

        if (isAuthErr) {
          await emitDeduplicatedWorkerNotification(admin, {
            workspaceId: comm.workspace_id,
            communityId: comm.id,
            type: "token_invalid",
            title: `Falha de autenticação do bot (${comm.name})`,
            body:
              sessionSnap?.lastErrorMessage ??
              `O Discord recusou a sessão do bot de "${comm.name}".`,
            dedupKey: `discord-auth-err-${comm.id}`,
          });
        } else if (now - new Date(offlineSince).getTime() >= 10 * 60 * 1000) {
          await emitDeduplicatedWorkerNotification(admin, {
            workspaceId: comm.workspace_id,
            communityId: comm.id,
            type: "bot_offline",
            title: `Bot Discord fora do ar (${comm.name})`,
            body: `O servidor "${comm.name}" está inacessível ou o bot foi desconectado há mais de 10 minutos.`,
            dedupKey: `bot-offline-${comm.id}`,
          });
        }
        continue;
      }

      const issues = await inspectDiscordGuildHealth(admin, guild, comm.id);
      const hasCritical = issues.some((i) => i.severity === "critical");
      const hasPermMissing = issues.some(
        (i) =>
          i.code === "discord_missing_permissions" ||
          i.code === "role_hierarchy"
      );
      const nextStatus = hasCritical ? "error" : "online";
      const offlineSince = hasCritical ? comm.bot_offline_since ?? nowIso : null;
      const digest = `${nextStatus}|${hasPermMissing ? "perms" : "ok"}|${computeIssuesDigest(issues)}`;
      const prevHealth = lastHealthDigestByCommunity.get(comm.id as string);
      const changed = !prevHealth || prevHealth.digest !== digest || comm.bot_status !== nextStatus;
      const stale = !prevHealth || now - prevHealth.updatedAtMs >= WORKER_POLL_INTERVALS.healthAuditMs;

      if (changed || stale) {
        await admin
          .from("communities")
          .update({
            bot_status: nextStatus,
            health_issues: issues,
            last_health_check_at: nowIso,
            bot_offline_since: offlineSince,
          })
          .eq("id", comm.id);

        try {
          await admin.from("bot_health_metrics").upsert(
            {
              community_id: comm.id,
              workspace_id: comm.workspace_id,
              platform: "discord",
              bot_mode: comm.discord_bot_mode === "custom" ? "custom" : "official",
              bot_name: client.user?.tag ?? comm.bot_username ?? null,
              bot_application_id:
                client.user?.id ?? comm.bot_application_id ?? null,
              connection_status: hasPermMissing
                ? "insufficient_permissions"
                : "online",
              gateway_latency_ms: Math.max(0, Math.round(client.ws.ping)),
              permissions_ok: !hasPermMissing,
              intents_ok: true,
              conflict_detected: sessionSnap?.conflictDetected ?? false,
              last_error_code: issues[0]?.code ?? null,
              last_error_message: issues[0]?.message ?? null,
              updated_at: nowIso,
            },
            { onConflict: "community_id" }
          );
        } catch {
          // ignora antes da 0033
        }
        lastHealthDigestByCommunity.set(comm.id as string, { digest, updatedAtMs: now });
      }

      if (hasPermMissing) {
        await emitDeduplicatedWorkerNotification(admin, {
          workspaceId: comm.workspace_id,
          communityId: comm.id,
          type: "health_warning",
          severity: "warning",
          title: `Permissões pendentes no Discord (${comm.name})`,
          body: issues[0]?.message ?? "Verifique permissões e hierarquia do bot.",
          linkHref: `/painel/comunidades/${comm.id}/permissoes`,
          dedupKey: `discord-perms-${comm.id}`,
        });
      }
    } else if (comm.platform === "telegram") {
      // Se BOT_TOKENS_ENCRYPTION_KEY existir no worker, audita também Telegram a cada 5 min
      const { data: secretRow } = await admin
        .from("community_secrets")
        .select("encrypted_bot_token")
        .eq("community_id", comm.id)
        .maybeSingle();

      const botToken = secretRow?.encrypted_bot_token
        ? decryptBotTokenIfConfigured(secretRow.encrypted_bot_token)
        : null;

      if (botToken) {
        try {
          const [meRes, whRes] = await Promise.all([
            fetch(`https://api.telegram.org/bot${botToken}/getMe`),
            fetch(`https://api.telegram.org/bot${botToken}/getWebhookInfo`),
          ]);

          if (meRes.status === 401) {
            await admin
              .from("communities")
              .update({
                bot_status: "error",
                last_health_check_at: nowIso,
                bot_offline_since: comm.bot_offline_since ?? nowIso,
                health_issues: [
                  {
                    code: "token_invalid",
                    severity: "critical",
                    message: "Token do bot Telegram inválido ou revogado.",
                    fixHint: "Gere um novo token no @BotFather e reconecte no painel.",
                  },
                ],
              })
              .eq("id", comm.id);

            await emitDeduplicatedWorkerNotification(admin, {
              workspaceId: comm.workspace_id,
              communityId: comm.id,
              type: "token_invalid",
              title: `Token Telegram inválido (${comm.name})`,
              body: `O Telegram retornou HTTP 401 para o bot de "${comm.name}". Atualize o token em Comunidades.`,
              dedupKey: `telegram-token-invalid-${comm.id}`,
            });
            continue;
          }

          const meJson = (await meRes.json()) as {
            ok: boolean;
            result?: { username?: string; can_read_all_group_messages?: boolean };
          };
          const whJson = (await whRes.json()) as {
            ok: boolean;
            result?: {
              url?: string;
              pending_update_count?: number;
              last_error_message?: string;
            };
          };

          const tgIssues: HealthIssueRecord[] = [];
          if (meJson.result?.can_read_all_group_messages === false) {
            tgIssues.push({
              code: "privacy_mode_enabled",
              severity: "warning",
              message: "Privacy Mode está ativo no @BotFather.",
              fixHint: "Envie /setprivacy ao @BotFather e selecione Disable.",
            });
          }
          if (!whJson.result?.url) {
            tgIssues.push({
              code: "webhook_not_registered",
              severity: "critical",
              message: "Webhook do Telegram não está configurado.",
              fixHint: "Clique em Verificar de novo ou Sincronizar em Comunidades.",
            });
          }
          if (whJson.result?.last_error_message) {
            tgIssues.push({
              code: "webhook_delivery_error",
              severity: "warning",
              message: `Erro no webhook: ${whJson.result.last_error_message}`,
              fixHint: "Verifique a URL HTTPS pública e clique em Sincronizar.",
            });
          }

          const hasCritical = tgIssues.some((i) => i.severity === "critical");
          const offlineSince = hasCritical
            ? comm.bot_offline_since ?? nowIso
            : null;
          const tgNextStatus = !whJson.result?.url
            ? "offline"
            : hasCritical
              ? "error"
              : "online";
          const tgDigest = `${tgNextStatus}|${meJson.result?.username ?? ""}|${computeIssuesDigest(tgIssues)}`;
          const prevTg = lastHealthDigestByCommunity.get(comm.id as string);
          const tgChanged = !prevTg || prevTg.digest !== tgDigest || comm.bot_status !== tgNextStatus;
          const tgStale = !prevTg || now - prevTg.updatedAtMs >= WORKER_POLL_INTERVALS.healthAuditMs;

          if (tgChanged || tgStale) {
            await admin
              .from("communities")
              .update({
                bot_status: tgNextStatus,
                bot_username: meJson.result?.username ?? null,
                health_issues: tgIssues,
                last_health_check_at: nowIso,
                bot_offline_since: offlineSince,
              })
              .eq("id", comm.id);

            try {
              await admin.from("bot_health_metrics").upsert(
                {
                  community_id: comm.id,
                  workspace_id: comm.workspace_id,
                  platform: "telegram",
                  bot_mode: "custom",
                  bot_name: meJson.result?.username ?? comm.bot_username ?? null,
                  connection_status: !whJson.result?.url
                    ? "offline"
                    : hasCritical
                      ? "insufficient_permissions"
                      : "online",
                  permissions_ok: !hasCritical,
                  intents_ok: meJson.result?.can_read_all_group_messages !== false,
                  last_error_code: tgIssues[0]?.code ?? null,
                  last_error_message: tgIssues[0]?.message ?? null,
                  updated_at: nowIso,
                },
                { onConflict: "community_id" }
              );
            } catch {
              // ignora antes da 0033
            }
            lastHealthDigestByCommunity.set(comm.id as string, {
              digest: tgDigest,
              updatedAtMs: now,
            });
          }

          if (offlineSince && now - new Date(offlineSince).getTime() >= 10 * 60 * 1000) {
            await emitDeduplicatedWorkerNotification(admin, {
              workspaceId: comm.workspace_id,
              communityId: comm.id,
              type: "bot_offline",
              title: `Bot Telegram com falha há mais de 10 min (${comm.name})`,
              body: `O bot de "${comm.name}" está offline ou com webhook desconectado há mais de 10 minutos.`,
              dedupKey: `bot-offline-${comm.id}`,
            });
          }
        } catch {
          // Falha transitória de rede
        }
      } else if (
        (comm.bot_status === "offline" || comm.bot_status === "error") &&
        comm.bot_offline_since &&
        now - new Date(comm.bot_offline_since).getTime() >= 10 * 60 * 1000
      ) {
        await emitDeduplicatedWorkerNotification(admin, {
          workspaceId: comm.workspace_id,
          communityId: comm.id,
          type: "bot_offline",
          title: `Comunidade fora do ar há mais de 10 min (${comm.name})`,
          body: `Verifique a conexão da comunidade "${comm.name}" em Comunidades.`,
          dedupKey: `bot-offline-${comm.id}`,
        });
      }
    }
  }

  // 2. Detecta acúmulo na fila outbox (> 25 itens pendentes há mais de 2 min)
  const twoMinAgo = new Date(now - 2 * 60_000).toISOString();
  const { data: stuckOutbox } = await admin
    .from("outbox")
    .select("community_id, communities!inner(workspace_id, name)")
    .eq("status", "pending")
    .lte("created_at", twoMinAgo)
    .limit(100);

  if (stuckOutbox && stuckOutbox.length >= 25) {
    const countsByComm = new Map<
      string,
      { workspaceId: string; name: string; count: number }
    >();
    for (const row of stuckOutbox) {
      const cRaw = row.communities as
        | { workspace_id: string; name: string }
        | Array<{ workspace_id: string; name: string }>;
      const c = Array.isArray(cRaw) ? cRaw[0] : cRaw;
      if (!c) continue;
      const prev = countsByComm.get(row.community_id as string) ?? {
        workspaceId: c.workspace_id,
        name: c.name,
        count: 0,
      };
      prev.count += 1;
      countsByComm.set(row.community_id as string, prev);
    }
    for (const [commId, info] of countsByComm.entries()) {
      if (info.count >= 25) {
        await emitDeduplicatedWorkerNotification(admin, {
          workspaceId: info.workspaceId,
          communityId: commId,
          type: "health_warning",
          severity: "warning",
          title: `Fila de mensagens acumulada (${info.name})`,
          body: `Há ${info.count} mensagens aguardando envio há mais de 2 minutos. Verifique o status do bot/worker.`,
          dedupKey: `outbox-backlog-${commId}`,
        });
      }
    }
  }
}

export function startWorkerHealthMonitor(
  admin: SupabaseClient,
  pool: ManagedDiscordBotPool,
  runtimeState?: WorkerRuntimeState
) {
  void writeHeartbeat(admin, pool, true);
  if (!runtimeState || runtimeState.activeTotalCommunities > 0) {
    void runPeriodicHealthAudit(admin, pool, runtimeState);
  }

  // Checagem local em 60s; só escreve no Supabase se estado operacional mudou ou após heartbeatDbMaxAgeMs (15m)
  const hbTimer = setInterval(() => {
    void writeHeartbeat(admin, pool, false);
  }, WORKER_POLL_INTERVALS.heartbeatLocalFileMs);
  hbTimer.unref?.();

  // Auditoria periódica adaptativa com jitter (suspensa automaticamente se 0 comunidades)
  const scheduleNextAudit = () => {
    const delayMs = computeJitteredDelayMs(
      WORKER_POLL_INTERVALS.healthAuditMs,
      0.1
    );
    const auditTimer = setTimeout(async () => {
      await runPeriodicHealthAudit(admin, pool, runtimeState).catch(() => {});
      scheduleNextAudit();
    }, delayMs);
    auditTimer.unref?.();
  };
  scheduleNextAudit();

  logWorker(
    "info",
    "Worker",
    `Monitor multi-bot de heartbeat diferencial (${WORKER_POLL_INTERVALS.heartbeatDbMaxAgeMs / 60_000}m máx) e saúde (${WORKER_POLL_INTERVALS.healthAuditMs / 60_000}m) ativo.`
  );
}
