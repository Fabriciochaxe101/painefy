import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { invalidateWorkspaceMonitoringCache } from "@/lib/billing/usage";
import { BILLING_PRICING_VERSION } from "@/lib/plans";
import {
  ADMIN_DASHBOARD_CACHE_TTL_MS,
  getAdminDashboardCache,
  invalidateAdminDashboardCache,
  setAdminDashboardCache,
} from "@/lib/admin/cache";

async function requireSuperAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const admin = createAdminClient();
  const { data: adminRow } = await admin
    .from("app_admins")
    .select("user_id, role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!adminRow) return null;
  return { user, admin, adminRole: adminRow.role as string };
}

const adminActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_subscription"),
    workspaceId: z.string().uuid(),
    plan: z.enum(["free", "creator", "pro", "enterprise"]),
    status: z.enum(["trialing", "active", "past_due", "canceled"]),
    enterpriseContract: z
      .object({
        monthlyPriceCents: z.number().int().min(89900).max(50_000_000),
        includedMembers: z.number().int().min(1000).max(50_000_000),
        maxCommunities: z.number().int().min(1).max(10_000),
        maxWorkspaces: z.number().int().min(1).max(1_000),
        maxTeamMembers: z.number().int().min(1).max(1_000).default(50),
        maxApiKeys: z.number().int().min(1).max(1_000).default(50),
        retentionDays: z.number().int().min(30).max(3650).default(730),
        overageBlockSizeMembers: z.number().int().min(1000).max(5_000_000).default(50000),
        overageBlockPriceCents: z.number().int().min(0).max(10_000_000).default(14900),
        graceDays: z.number().int().min(3).max(7).default(5),
        notes: z.string().trim().max(1000).optional(),
      })
      .optional(),
  }),
  z.object({
    action: z.literal("retry_outbox"),
    outboxId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal("retry_webhook"),
    deliveryId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("clear_old_errors"),
    errorId: z.string().uuid().optional(),
    days: z.number().int().min(1).max(365).optional().default(7),
  }),
  z.object({
    action: z.literal("update_lgpd_status"),
    requestId: z.string().uuid(),
    status: z.enum(["in_progress", "completed", "rejected"]),
    resolutionNotes: z.string().trim().max(1000).optional(),
  }),
]);

export async function GET(request: Request) {
  const ctx = await requireSuperAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "Acesso restrito." }, { status: 403 });
  }

  const { admin, user } = ctx;
  const url = new URL(request.url);
  const inspectWorkspaceId = url.searchParams.get("inspectWorkspaceId")?.trim();
  const forceRefresh = url.searchParams.get("force") === "1";

  // Modo "ver como cliente" somente leitura com trilha obrigatória em audit_logs
  if (inspectWorkspaceId) {
    const [
      { data: workspace },
      { data: communities },
      { count: peopleCount },
      { count: auditEventsCount },
      { data: sub },
      { count: flowsCount },
      { count: commandsCount },
      { count: webhooksCount },
      { count: pendingActionsCount },
      { data: wsInvoices },
      { data: wsErrors },
    ] = await Promise.all([
      admin
        .from("workspaces")
        .select("*")
        .eq("id", inspectWorkspaceId)
        .maybeSingle(),
      admin
        .from("communities")
        .select("id, name, platform, bot_status, health_issues, last_event_at, discord_bot_mode")
        .eq("workspace_id", inspectWorkspaceId),
      admin
        .from("people")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", inspectWorkspaceId),
      admin
        .from("audit_logs")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", inspectWorkspaceId),
      admin
        .from("workspace_subscriptions")
        .select("*")
        .eq("workspace_id", inspectWorkspaceId)
        .maybeSingle(),
      admin
        .from("flows")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", inspectWorkspaceId),
      admin
        .from("commands")
        .select("id, communities!inner(workspace_id)", { count: "exact", head: true })
        .eq("communities.workspace_id", inspectWorkspaceId),
      admin
        .from("webhook_endpoints")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", inspectWorkspaceId),
      admin
        .from("pending_actions")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", inspectWorkspaceId)
        .eq("status", "pending"),
      admin
        .from("saas_invoices")
        .select("id, plan, billing_cycle, billing_type, amount_cents, status, due_date, paid_at, created_at")
        .eq("workspace_id", inspectWorkspaceId)
        .order("created_at", { ascending: false })
        .limit(10),
      admin
        .from("system_error_logs")
        .select("id, source, level, message, created_at")
        .eq("workspace_id", inspectWorkspaceId)
        .order("created_at", { ascending: false })
        .limit(10),
    ]);

    if (!workspace) {
      return NextResponse.json(
        { error: "Workspace não encontrado." },
        { status: 404 }
      );
    }

    await recordAuditLog(admin, {
      workspaceId: inspectWorkspaceId,
      actorId: user.id,
      actorType: "user",
      action: "admin.impersonate_view",
      targetType: "workspace",
      targetId: inspectWorkspaceId,
      metadata: { readonly: true, super_admin_role: ctx.adminRole },
      ip: extractRequestIp(request),
    });

    return NextResponse.json({
      inspection: {
        workspace,
        subscription: sub ?? { plan: "free", status: "active", billing_cycle: "monthly" },
        communities: communities ?? [],
        peopleCount: peopleCount ?? 0,
        auditEventsCount: auditEventsCount ?? 0,
        flowsCount: flowsCount ?? 0,
        commandsCount: commandsCount ?? 0,
        webhooksCount: webhooksCount ?? 0,
        pendingActionsCount: pendingActionsCount ?? 0,
        invoices: wsInvoices ?? [],
        recentErrors: wsErrors ?? [],
      },
    });
  }

  if (!forceRefresh) {
    const cached = getAdminDashboardCache(ctx.adminRole);
    if (cached) {
      const ifNoneMatch = request.headers.get("if-none-match")?.trim();
      if (ifNoneMatch && ifNoneMatch === cached.etag) {
        return new NextResponse(null, {
          status: 304,
          headers: {
            ETag: cached.etag,
            "Cache-Control": `private, max-age=${Math.floor(ADMIN_DASHBOARD_CACHE_TTL_MS / 1000)}`,
          },
        });
      }
      return NextResponse.json(
        {
          ...cached.payload,
          meta: {
            cached: true,
            generatedAt: cached.generatedAt,
            ttlSeconds: Math.floor(ADMIN_DASHBOARD_CACHE_TTL_MS / 1000),
          },
        },
        {
          headers: {
            ETag: cached.etag,
            "Cache-Control": `private, max-age=${Math.floor(ADMIN_DASHBOARD_CACHE_TTL_MS / 1000)}`,
          },
        }
      );
    }
  }

  const since24hIso = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

  const [
    workspacesRes,
    subsRes,
    communitiesRes,
    errorsRes,
    heartbeatsRes,
    locksRes,
    invoicesRes,
    outboxRes,
    outboxPendingCountRes,
    outboxFailedCountRes,
    deliveriesRes,
    deliveriesFailedCountRes,
    blueprintRunsRes,
    flowSessionsRes,
    flowsActiveCountRes,
    messages24hCountRes,
    peopleTotalCountRes,
    botMetricsRes,
    botEventsRes,
    contactsRes,
    lgpdRes,
    auditLogsRes,
    mcpLogsRes,
  ] = await Promise.all([
    admin
      .from("workspaces")
      .select("id, name, owner_id, created_at")
      .order("created_at", { ascending: false })
      .limit(200),
    admin
      .from("workspace_subscriptions")
      .select("workspace_id, plan, status, billing_cycle, provider, current_period_end, grace_until, updated_at"),
    admin
      .from("communities")
      .select("id, workspace_id, name, platform, bot_status, health_issues, discord_bot_mode, last_event_at"),
    admin
      .from("system_error_logs")
      .select("id, source, level, workspace_id, community_id, message, context, created_at")
      .order("created_at", { ascending: false })
      .limit(80),
    admin
      .from("worker_heartbeats")
      .select("*")
      .order("last_seen_at", { ascending: false }),
    admin
      .from("worker_instance_locks")
      .select("lock_key, owner_id, acquired_at, expires_at")
      .order("expires_at", { ascending: false })
      .limit(20),
    admin
      .from("saas_invoices")
      .select("id, workspace_id, plan, billing_cycle, billing_type, amount_cents, status, due_date, paid_at, created_at, invoice_kind, additional_blocks")
      .order("created_at", { ascending: false })
      .limit(80),
    admin
      .from("outbox")
      .select("id, community_id, kind, status, attempts, error, next_attempt_at, created_at")
      .in("status", ["pending", "processing", "failed"])
      .order("created_at", { ascending: false })
      .limit(60),
    admin
      .from("outbox")
      .select("id", { count: "exact", head: true })
      .in("status", ["pending", "processing"]),
    admin
      .from("outbox")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed"),
    admin
      .from("webhook_deliveries")
      .select("id, endpoint_id, status, attempts, response_status, response_ms, last_error, created_at")
      .in("status", ["pending", "failed"])
      .order("created_at", { ascending: false })
      .limit(50),
    admin
      .from("webhook_deliveries")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed"),
    admin
      .from("blueprint_runs")
      .select("id, workspace_id, community_id, status, progresso, total_itens, concluidos, erro, created_at, finalizado_em")
      .order("created_at", { ascending: false })
      .limit(30),
    admin
      .from("flow_sessions")
      .select("estado")
      .gte("criado_em", since24hIso)
      .limit(1000),
    admin
      .from("flows")
      .select("id", { count: "exact", head: true })
      .eq("status", "ativo"),
    admin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .gte("created_at", since24hIso),
    admin
      .from("people")
      .select("id", { count: "exact", head: true }),
    admin
      .from("bot_health_metrics")
      .select("community_id, workspace_id, platform, bot_mode, bot_name, connection_status, gateway_latency_ms, events_processed_count, send_failures_count, permissions_ok, intents_ok, conflict_detected, last_error_message, updated_at")
      .order("updated_at", { ascending: false })
      .limit(60),
    admin
      .from("bot_monitoring_events")
      .select("id, workspace_id, community_id, bot_name, bot_mode, event_type, status, duration_ms, error_code, error_summary, created_at")
      .order("created_at", { ascending: false })
      .limit(40),
    admin
      .from("contact_submissions")
      .select("id, kind, name, email, message, company, estimated_members, estimated_communities, created_at")
      .order("created_at", { ascending: false })
      .limit(50),
    admin
      .from("data_requests")
      .select("id, workspace_id, community_id, platform, request_type, status, details, resolution_notes, due_at, created_at, completed_at")
      .order("created_at", { ascending: false })
      .limit(50),
    admin
      .from("audit_logs")
      .select("id, workspace_id, actor_type, action, target_type, target_id, created_at")
      .order("created_at", { ascending: false })
      .limit(60),
    admin
      .from("mcp_audit_logs")
      .select("id, workspace_id, tool_name, status, result_summary, created_at")
      .order("created_at", { ascending: false })
      .limit(40),
  ]);

  const workspaces = workspacesRes.data ?? [];
  const subs = subsRes.data ?? [];
  const communities = communitiesRes.data ?? [];
  const invoices = invoicesRes.data ?? [];
  const heartbeats = heartbeatsRes.data ?? [];

  const wsNameById = new Map(workspaces.map((w) => [w.id as string, w.name as string]));
  const subByWs = new Map(subs.map((s) => [s.workspace_id as string, s]));
  const commByWs = new Map<string, Array<Record<string, unknown>>>();
  const commById = new Map<string, Record<string, unknown>>();

  for (const c of communities) {
    commById.set(c.id as string, c);
    const arr = commByWs.get(c.workspace_id as string) ?? [];
    arr.push(c);
    commByWs.set(c.workspace_id as string, arr);
  }

  const enrichedWorkspaces = workspaces.map((ws) => ({
    ...ws,
    subscription: subByWs.get(ws.id) ?? {
      plan: "free",
      status: "active",
      billing_cycle: "monthly",
    },
    communities: commByWs.get(ws.id) ?? [],
  }));

  // Métricas agregadas globais
  const planCounts = { free: 0, creator: 0, pro: 0, enterprise: 0 };
  const subStatusCounts = { active: 0, trialing: 0, past_due: 0, canceled: 0 };
  for (const ws of enrichedWorkspaces) {
    const p = String((ws.subscription as { plan?: string }).plan ?? "free");
    const st = String((ws.subscription as { status?: string }).status ?? "active");
    if (p === "free" || p === "creator" || p === "pro" || p === "enterprise") planCounts[p] += 1;
    if (st === "active" || st === "trialing" || st === "past_due" || st === "canceled") {
      subStatusCounts[st] += 1;
    }
  }

  const botCounts = {
    total: communities.length,
    discord: 0,
    telegram: 0,
    online: 0,
    offline: 0,
    error: 0,
    other: 0,
  };
  for (const c of communities) {
    if (c.platform === "discord") botCounts.discord += 1;
    else if (c.platform === "telegram") botCounts.telegram += 1;
    if (c.bot_status === "online") botCounts.online += 1;
    else if (c.bot_status === "offline") botCounts.offline += 1;
    else if (c.bot_status === "error" || c.bot_status === "removed") botCounts.error += 1;
    else botCounts.other += 1;
  }

  const billingSummary = {
    paidCents: 0,
    pendingCents: 0,
    overdueCents: 0,
    refundedCents: 0,
    totalInvoices: invoices.length,
  };
  for (const inv of invoices) {
    const amt = Number(inv.amount_cents ?? 0);
    if (inv.status === "paid") billingSummary.paidCents += amt;
    else if (inv.status === "pending") billingSummary.pendingCents += amt;
    else if (inv.status === "overdue") billingSummary.overdueCents += amt;
    else if (inv.status === "refunded") billingSummary.refundedCents += amt;
  }

  const flowSessionsByStatus: Record<string, number> = {};
  for (const fs of flowSessionsRes.data ?? []) {
    const k = String(fs.estado ?? "desconhecido");
    flowSessionsByStatus[k] = (flowSessionsByStatus[k] ?? 0) + 1;
  }

  const enrichedInvoices = invoices.map((inv) => ({
    ...inv,
    workspace_name: wsNameById.get(inv.workspace_id as string) ?? "Workspace",
  }));

  const enrichedOutbox = (outboxRes.data ?? []).map((item) => {
    const comm = commById.get(item.community_id as string) as
      | { name?: string; platform?: string }
      | undefined;
    return {
      ...item,
      community_name: comm?.name ?? "Comunidade",
      platform: comm?.platform ?? "unknown",
    };
  });

  const enrichedBlueprintRuns = (blueprintRunsRes.data ?? []).map((r) => ({
    ...r,
    workspace_name: wsNameById.get(r.workspace_id as string) ?? "Workspace",
    community_name:
      (commById.get(r.community_id as string) as { name?: string } | undefined)?.name ??
      "Comunidade",
  }));

  const heartbeatMain =
    heartbeats.find((h) => h.id === "discord-main") ?? heartbeats[0] ?? null;

  const responsePayload = {
    adminRole: ctx.adminRole,
    summary: {
      totalWorkspaces: enrichedWorkspaces.length,
      planCounts,
      subStatusCounts,
      botCounts,
      billingSummary,
      messages24h: messages24hCountRes.count ?? 0,
      peopleTotal: peopleTotalCountRes.count ?? 0,
      activeFlows: flowsActiveCountRes.count ?? 0,
      flowSessions24h: (flowSessionsRes.data ?? []).length,
      flowSessionsByStatus,
      outboxPending: outboxPendingCountRes.count ?? 0,
      outboxFailed: outboxFailedCountRes.count ?? 0,
      webhookDeliveriesFailed: deliveriesFailedCountRes.count ?? 0,
      errorsCount: (errorsRes.data ?? []).length,
      contactsCount: (contactsRes.data ?? []).length,
      lgpdPendingCount: (lgpdRes.data ?? []).filter(
        (d) => d.status !== "completed" && d.status !== "rejected"
      ).length,
    },
    workspaces: enrichedWorkspaces,
    errors: errorsRes.data ?? [],
    workerHeartbeat: heartbeatMain,
    workers: heartbeats,
    workerLocks: locksRes.data ?? [],
    billing: enrichedInvoices,
    queues: {
      outbox: enrichedOutbox,
      webhookDeliveries: deliveriesRes.data ?? [],
      blueprintRuns: enrichedBlueprintRuns,
    },
    botHealth: {
      metrics: (botMetricsRes.data ?? []).map((m) => ({
        ...m,
        workspace_name: wsNameById.get(m.workspace_id as string) ?? "Workspace",
        community_name:
          (commById.get(m.community_id as string) as { name?: string } | undefined)?.name ??
          "Comunidade",
      })),
      events: (botEventsRes.data ?? []).map((e) => ({
        ...e,
        workspace_name: wsNameById.get(e.workspace_id as string) ?? "Workspace",
      })),
    },
    contacts: contactsRes.data ?? [],
    lgpdRequests: (lgpdRes.data ?? []).map((d) => ({
      ...d,
      workspace_name: d.workspace_id
        ? wsNameById.get(d.workspace_id as string) ?? "Workspace"
        : "N/A",
    })),
    auditLogs: (auditLogsRes.data ?? []).map((a) => ({
      ...a,
      workspace_name: a.workspace_id
        ? wsNameById.get(a.workspace_id as string) ?? "Workspace"
        : "Sistema",
    })),
    mcpLogs: (mcpLogsRes.data ?? []).map((m) => ({
      ...m,
      workspace_name: wsNameById.get(m.workspace_id as string) ?? "Workspace",
    })),
  };

  const savedCache = setAdminDashboardCache(ctx.adminRole, responsePayload);
  return NextResponse.json(
    {
      ...responsePayload,
      meta: {
        cached: false,
        generatedAt: savedCache.generatedAt,
        ttlSeconds: Math.floor(ADMIN_DASHBOARD_CACHE_TTL_MS / 1000),
      },
    },
    {
      headers: {
        ETag: savedCache.etag,
        "Cache-Control": `private, max-age=${Math.floor(ADMIN_DASHBOARD_CACHE_TTL_MS / 1000)}`,
      },
    }
  );
}

export async function POST(request: Request) {
  const ctx = await requireSuperAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "Acesso restrito." }, { status: 403 });
  }
  if (ctx.adminRole !== "super_admin") {
    return NextResponse.json(
      { error: "Seu perfil admin é somente leitura (support_readonly)." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = adminActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Payload inválido." },
      { status: 400 }
    );
  }

  const { admin, user } = ctx;
  const ip = extractRequestIp(request);
  const data = parsed.data;

  if (data.action === "update_subscription") {
    const nowIso = new Date().toISOString();
    const { data: existingSub } = await admin
      .from("workspace_subscriptions")
      .select("current_period_end")
      .eq("workspace_id", data.workspaceId)
      .maybeSingle();

    const nextPeriodEnd =
      data.plan === "free"
        ? null
        : existingSub?.current_period_end &&
            new Date(existingSub.current_period_end).getTime() > Date.now()
          ? existingSub.current_period_end
          : new Date(Date.now() + 30 * 86400_000).toISOString();

    const { error } = await admin.from("workspace_subscriptions").upsert(
      {
        workspace_id: data.workspaceId,
        plan: data.plan,
        status: data.status,
        current_period_end: nextPeriodEnd,
        updated_at: nowIso,
      },
      { onConflict: "workspace_id" }
    );
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (data.plan === "enterprise") {
      const c = data.enterpriseContract;
      await admin
        .from("enterprise_contracts")
        .update({ status: "canceled", updated_at: nowIso })
        .eq("workspace_id", data.workspaceId)
        .eq("status", "active");

      await admin.from("enterprise_contracts").insert({
        workspace_id: data.workspaceId,
        status: data.status === "canceled" ? "canceled" : "active",
        pricing_version: BILLING_PRICING_VERSION,
        monthly_price_cents: c?.monthlyPriceCents ?? 89900,
        billing_cycle: "monthly",
        included_members: c?.includedMembers ?? 100000,
        max_communities: c?.maxCommunities ?? 50,
        max_workspaces: c?.maxWorkspaces ?? 10,
        max_team_members: c?.maxTeamMembers ?? 50,
        max_api_keys: c?.maxApiKeys ?? 50,
        retention_days: c?.retentionDays ?? 730,
        overage_block_size_members: c?.overageBlockSizeMembers ?? 50000,
        overage_block_price_cents: c?.overageBlockPriceCents ?? 14900,
        grace_days: c?.graceDays ?? 5,
        approved_by: user.id,
        approved_at: nowIso,
        notes: c?.notes ?? "Aprovado administrativamente via Super Admin",
      });
    }

    invalidateWorkspaceMonitoringCache(data.workspaceId);
    await recordAuditLog(admin, {
      workspaceId: data.workspaceId,
      actorId: user.id,
      actorType: "user",
      action: "admin.subscription_updated",
      targetType: "workspace",
      targetId: data.workspaceId,
      metadata: {
        plan: data.plan,
        status: data.status,
        hasEnterpriseContract: data.plan === "enterprise",
      },
      ip,
    });
    invalidateAdminDashboardCache();
    return NextResponse.json({ ok: true, message: "Plano/contrato atualizado." });
  }

  if (data.action === "retry_outbox") {
    let resolvedWsId: string | null = null;
    if (data.outboxId) {
      const { data: ob } = await admin
        .from("outbox")
        .select("communities(workspace_id)")
        .eq("id", data.outboxId)
        .maybeSingle();
      const commRaw = ob?.communities as
        | { workspace_id?: string }
        | Array<{ workspace_id?: string }>
        | null
        | undefined;
      resolvedWsId = (Array.isArray(commRaw) ? commRaw[0] : commRaw)?.workspace_id ?? null;
    }

    const nowIso = new Date().toISOString();
    let q = admin
      .from("outbox")
      .update({
        status: "pending",
        attempts: 0,
        error: null,
        locked_at: null,
        next_attempt_at: nowIso,
      });
    if (data.outboxId) {
      q = q.eq("id", data.outboxId);
    } else {
      q = q.eq("status", "failed");
    }
    const { error } = await q;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (resolvedWsId) {
      await recordAuditLog(admin, {
        workspaceId: resolvedWsId,
        actorId: user.id,
        actorType: "user",
        action: "admin.outbox_retried",
        targetType: "outbox",
        targetId: data.outboxId ?? "batch_failed",
        ip,
      });
    }
    invalidateAdminDashboardCache();
    return NextResponse.json({
      ok: true,
      message: data.outboxId
        ? "Item recolocado na fila outbox."
        : "Todos os itens falhos da outbox foram reenfileirados.",
    });
  }

  if (data.action === "retry_webhook") {
    const { data: whRow } = await admin
      .from("webhook_deliveries")
      .select("webhook_endpoints(workspace_id)")
      .eq("id", data.deliveryId)
      .maybeSingle();
    const epRaw = whRow?.webhook_endpoints as
      | { workspace_id?: string }
      | Array<{ workspace_id?: string }>
      | null
      | undefined;
    const resolvedWsId = (Array.isArray(epRaw) ? epRaw[0] : epRaw)?.workspace_id ?? null;

    const { error } = await admin
      .from("webhook_deliveries")
      .update({
        status: "pending",
        attempts: 0,
        last_error: null,
        next_attempt_at: new Date().toISOString(),
      })
      .eq("id", data.deliveryId);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (resolvedWsId) {
      await recordAuditLog(admin, {
        workspaceId: resolvedWsId,
        actorId: user.id,
        actorType: "user",
        action: "admin.webhook_retried",
        targetType: "webhook_delivery",
        targetId: data.deliveryId,
        ip,
      });
    }
    invalidateAdminDashboardCache();
    return NextResponse.json({ ok: true, message: "Webhook recolocado na fila." });
  }

  if (data.action === "clear_old_errors") {
    let resolvedWsId: string | null = null;
    if (data.errorId) {
      const { data: errRow } = await admin
        .from("system_error_logs")
        .select("workspace_id")
        .eq("id", data.errorId)
        .maybeSingle();
      resolvedWsId = (errRow?.workspace_id as string | null) ?? null;
    }

    let q = admin.from("system_error_logs").delete();
    if (data.errorId) {
      q = q.eq("id", data.errorId);
    } else {
      const cutoff = new Date(Date.now() - data.days * 24 * 3600 * 1000).toISOString();
      q = q.lt("created_at", cutoff);
    }
    const { error } = await q;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (resolvedWsId) {
      await recordAuditLog(admin, {
        workspaceId: resolvedWsId,
        actorId: user.id,
        actorType: "user",
        action: "admin.error_logs_cleared",
        targetType: "system_error_logs",
        targetId: data.errorId ?? `older_than_${data.days}d`,
        ip,
      });
    }
    invalidateAdminDashboardCache();
    return NextResponse.json({
      ok: true,
      message: data.errorId ? "Erro removido." : `Erros com mais de ${data.days} dia(s) removidos.`,
    });
  }

  if (data.action === "update_lgpd_status") {
    const { data: drRow } = await admin
      .from("data_requests")
      .select("workspace_id")
      .eq("id", data.requestId)
      .maybeSingle();
    const resolvedWsId = (drRow?.workspace_id as string | null) ?? null;

    const updates: Record<string, unknown> = {
      status: data.status,
      ...(data.resolutionNotes !== undefined
        ? { resolution_notes: data.resolutionNotes }
        : {}),
      ...(data.status === "completed" || data.status === "rejected"
        ? { completed_at: new Date().toISOString() }
        : {}),
    };
    const { error } = await admin
      .from("data_requests")
      .update(updates)
      .eq("id", data.requestId);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (resolvedWsId) {
      await recordAuditLog(admin, {
        workspaceId: resolvedWsId,
        actorId: user.id,
        actorType: "user",
        action: "admin.lgpd_request_updated",
        targetType: "data_request",
        targetId: data.requestId,
        metadata: { status: data.status },
        ip,
      });
    }
    invalidateAdminDashboardCache();
    return NextResponse.json({ ok: true, message: "Solicitação LGPD atualizada." });
  }

  return NextResponse.json({ error: "Ação desconhecida." }, { status: 400 });
}
