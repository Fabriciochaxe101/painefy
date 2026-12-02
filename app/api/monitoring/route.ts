import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { auditAndRefreshDiscordBotHealth } from "@/lib/discord/bot-manager";
import { inspectTelegramCommunityHealth } from "@/lib/adapters/telegram";
import type { BotConnectionState } from "@/lib/types/database";

const periodHoursMap: Record<string, number> = {
  "24h": 24,
  "7d": 24 * 7,
  "30d": 24 * 30,
};

export async function GET(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const url = new URL(request.url);
  const communityIdFilter = url.searchParams.get("communityId")?.trim() || null;
  const statusFilter = url.searchParams.get("status")?.trim() || null;
  const period = url.searchParams.get("period")?.trim() || "7d";
  const hours = periodHoursMap[period] ?? 24 * 7;

  const admin = createAdminClient();
  const cutoffIso = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const last24hIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const [
    { data: communities },
    { data: hb },
    { data: metricsRows },
    { data: eventsRows },
    { data: notifications },
    { data: pendingOutbox },
    { data: failedOutbox24h },
  ] = await Promise.all([
    admin
      .from("communities")
      .select(
        "id, name, platform, external_id, bot_status, bot_username, bot_application_id, discord_bot_mode, health_issues, last_event_at, last_health_check_at, bot_offline_since, created_at"
      )
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: true }),
    admin
      .from("worker_heartbeats")
      .select("id, worker_name, status, last_seen_at, metadata")
      .eq("id", "discord-main")
      .maybeSingle(),
    admin
      .from("bot_health_metrics")
      .select("*")
      .eq("workspace_id", ctx.workspace.id),
    (() => {
      let q = admin
        .from("bot_monitoring_events")
        .select("*")
        .eq("workspace_id", ctx.workspace.id)
        .gte("created_at", cutoffIso)
        .order("created_at", { ascending: false })
        .limit(120);
      if (communityIdFilter) q = q.eq("community_id", communityIdFilter);
      if (statusFilter && ["success", "warning", "error"].includes(statusFilter)) {
        q = q.eq("status", statusFilter);
      }
      return q;
    })(),
    admin
      .from("notifications")
      .select("id, community_id, type, severity, title, body, link_href, read_at, created_at")
      .eq("workspace_id", ctx.workspace.id)
      .in("type", ["bot_offline", "token_invalid", "health_warning"])
      .order("created_at", { ascending: false })
      .limit(20),
    admin
      .from("outbox")
      .select("id, community_id, status, communities!inner(workspace_id)")
      .eq("communities.workspace_id", ctx.workspace.id)
      .in("status", ["pending", "processing"]),
    admin
      .from("outbox")
      .select("id, community_id, communities!inner(workspace_id)")
      .eq("communities.workspace_id", ctx.workspace.id)
      .eq("status", "failed")
      .gte("created_at", last24hIso),
  ]);

  const metricsByComm = new Map(
    (metricsRows ?? []).map((m) => [m.community_id as string, m])
  );

  const pendingByComm = new Map<string, number>();
  for (const row of pendingOutbox ?? []) {
    const cid = row.community_id as string;
    pendingByComm.set(cid, (pendingByComm.get(cid) ?? 0) + 1);
  }

  const failedByComm = new Map<string, number>();
  for (const row of failedOutbox24h ?? []) {
    const cid = row.community_id as string;
    failedByComm.set(cid, (failedByComm.get(cid) ?? 0) + 1);
  }

  const hbAgeMs = hb?.last_seen_at
    ? Date.now() - new Date(hb.last_seen_at as string).getTime()
    : null;
  const workerAlive = hbAgeMs !== null && hbAgeMs <= 90_000;

  const bots = (communities ?? []).map((comm) => {
    const m = metricsByComm.get(comm.id as string) as
      | Record<string, unknown>
      | undefined;
    const issues = Array.isArray(comm.health_issues)
      ? (comm.health_issues as Array<{
          code?: string;
          severity?: string;
          message?: string;
        }>)
      : [];

    const hasAuthErr = issues.some(
      (i) =>
        i.code === "discord_auth_failed" ||
        i.code === "token_invalid"
    );
    const hasPermErr = issues.some(
      (i) =>
        i.code === "discord_missing_permissions" ||
        i.code === "role_hierarchy" ||
        i.code === "privacy_mode_enabled"
    );

    let connectionStatus: BotConnectionState = "unknown";
    if (m?.connection_status) {
      connectionStatus = m.connection_status as BotConnectionState;
    } else if (hasAuthErr) {
      connectionStatus = "auth_error";
    } else if (hasPermErr) {
      connectionStatus = "insufficient_permissions";
    } else if (comm.bot_status === "online") {
      connectionStatus =
        comm.platform === "discord" && !workerAlive ? "unknown" : "online";
    } else if (comm.bot_status === "connecting") {
      connectionStatus = "reconnecting";
    } else if (comm.bot_status === "offline" || comm.bot_status === "error") {
      connectionStatus = "offline";
    }

    // Não reportar Discord como online se o worker estiver offline há > 3 min
    if (
      comm.platform === "discord" &&
      connectionStatus === "online" &&
      hbAgeMs !== null &&
      hbAgeMs > 3 * 60_000
    ) {
      connectionStatus = "unknown";
    }

    return {
      communityId: comm.id,
      communityName: comm.name,
      platform: comm.platform,
      botMode:
        comm.platform === "telegram"
          ? "custom"
          : comm.discord_bot_mode === "custom"
            ? "custom"
            : "official",
      botName:
        (m?.bot_name as string | null | undefined) ??
        (comm.bot_username as string | null | undefined) ??
        null,
      botApplicationId:
        (m?.bot_application_id as string | null | undefined) ??
        (comm.bot_application_id as string | null | undefined) ??
        null,
      connectionStatus,
      lastConnectedAt: (m?.last_connected_at as string | null) ?? null,
      lastEventAt:
        (m?.last_event_at as string | null) ??
        (comm.last_event_at as string | null) ??
        null,
      lastErrorCode: (m?.last_error_code as string | null) ?? issues[0]?.code ?? null,
      lastErrorMessage:
        (m?.last_error_message as string | null) ?? issues[0]?.message ?? null,
      gatewayLatencyMs: (m?.gateway_latency_ms as number | null) ?? null,
      eventsProcessedCount: Number(m?.events_processed_count ?? 0),
      messagesSentCount: Number(m?.messages_sent_count ?? 0),
      sendFailuresCount: Number(m?.send_failures_count ?? 0),
      reconnectCount: Number(m?.reconnect_count ?? 0),
      permissionsOk:
        typeof m?.permissions_ok === "boolean"
          ? m.permissions_ok
          : issues.length === 0
            ? comm.last_health_check_at
              ? true
              : null
            : !hasPermErr,
      intentsOk:
        typeof m?.intents_ok === "boolean"
          ? m.intents_ok
          : null,
      conflictDetected: Boolean(m?.conflict_detected),
      conflictNote: (m?.conflict_note as string | null) ?? null,
      outboxPendingCount: pendingByComm.get(comm.id as string) ?? 0,
      outboxFailedLast24h: failedByComm.get(comm.id as string) ?? 0,
      healthIssues: issues,
      lastHealthCheckAt: comm.last_health_check_at ?? null,
    };
  });

  return NextResponse.json({
    worker: {
      alive: workerAlive,
      status: hb?.status ?? "offline",
      lastSeenAt: hb?.last_seen_at ?? null,
      ageMs: hbAgeMs,
      metadata: hb?.metadata ?? {},
    },
    bots,
    events: eventsRows ?? [],
    alerts: notifications ?? [],
  });
}

const auditBodySchema = z.object({
  communityId: z.string().uuid(),
});

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = auditBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: comm } = await admin
    .from("communities")
    .select("id, platform")
    .eq("id", parsed.data.communityId)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!comm) {
    return NextResponse.json({ error: "Comunidade não encontrada." }, { status: 404 });
  }

  if (comm.platform === "telegram") {
    const res = await inspectTelegramCommunityHealth(admin, comm.id);
    return NextResponse.json({ ok: true, result: res });
  }

  const res = await auditAndRefreshDiscordBotHealth(
    admin,
    comm.id,
    ctx.workspace.id
  );
  if (!res.ok) {
    return NextResponse.json({ error: res.error, code: res.code }, { status: 422 });
  }
  return NextResponse.json({ ok: true, result: res });
}
