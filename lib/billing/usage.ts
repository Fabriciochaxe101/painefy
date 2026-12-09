import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveEffectiveSubscriptionState } from "./logic.ts";
import {
  calculateEffectiveLimits,
  evaluateNewMemberAllowance,
  getThresholdAlertLevel,
  type EffectiveWorkspaceLimits,
  type EnterpriseContractRow,
  type WorkspaceOverageSettingsRow,
} from "./overages.ts";
import { dispatchWorkspaceNotification } from "../notifications/server.ts";
import { ROUTES } from "../routes.ts";
import { BILLING_PRICING_VERSION, type PlanId } from "../plans.ts";

interface CachedMonitoringEntry {
  monitoredMembers: number;
  limits: EffectiveWorkspaceLimits;
  settings: WorkspaceOverageSettingsRow | null;
  subscriptionStatus: string;
  expiresAtMs: number;
}

const MONITORING_CACHE_TTL_MS = 30_000;
const monitoringCache = new Map<string, CachedMonitoringEntry>();

export function invalidateWorkspaceMonitoringCache(workspaceId: string) {
  monitoringCache.delete(workspaceId);
}

export function clearAllMonitoringCache() {
  monitoringCache.clear();
}

export function getCurrentPeriodKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

/**
 * Conta membros efetivamente monitorados no workspace de forma consistente entre Discord e Telegram:
 * - Cada linha em `people` representa 1 membro único no workspace (identidades vinculadas ao mesmo person_id não duplicam).
 * - Contas de bot não entram em `people`.
 * - Não consulta APIs externas (guild.members) a cada checagem; usa cache de 30s + contagem indexada no Supabase.
 */
export async function getWorkspaceMonitoringStatus(
  admin: SupabaseClient,
  workspaceId: string,
  options?: { bypassCache?: boolean }
): Promise<{
  monitoredMembers: number;
  limits: EffectiveWorkspaceLimits;
  settings: WorkspaceOverageSettingsRow | null;
  subscriptionStatus: string;
}> {
  const nowMs = Date.now();
  if (!options?.bypassCache) {
    const cached = monitoringCache.get(workspaceId);
    if (cached && cached.expiresAtMs > nowMs) {
      return {
        monitoredMembers: cached.monitoredMembers,
        limits: cached.limits,
        settings: cached.settings,
        subscriptionStatus: cached.subscriptionStatus,
      };
    }
  }

  const [subRes, contractRes, overageRes, peopleRes] = await Promise.all([
    admin
      .from("workspace_subscriptions")
      .select("plan, status, current_period_end, grace_until")
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
    admin
      .from("enterprise_contracts")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("status", "active")
      .maybeSingle(),
    admin
      .from("workspace_overage_settings")
      .select("*")
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
    admin
      .from("people")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId),
  ]);

  const rawSub = subRes.data ?? {
    plan: "free",
    status: "active",
    current_period_end: null,
    grace_until: null,
  };
  const resolved = resolveEffectiveSubscriptionState(rawSub, nowMs);
  const contract = (contractRes.error ? null : contractRes.data) as EnterpriseContractRow | null;
  const settings = (overageRes.error ? null : overageRes.data) as WorkspaceOverageSettingsRow | null;
  const limits = calculateEffectiveLimits(resolved.effectivePlanId, contract, settings);
  const monitoredMembers = peopleRes.count ?? 0;

  monitoringCache.set(workspaceId, {
    monitoredMembers,
    limits,
    settings,
    subscriptionStatus: String(rawSub.status ?? "active"),
    expiresAtMs: nowMs + MONITORING_CACHE_TTL_MS,
  });

  return {
    monitoredMembers,
    limits,
    settings,
    subscriptionStatus: String(rawSub.status ?? "active"),
  };
}

/**
 * Verifica passivamente se o workspace pode registrar uma nova pessoa em `people`.
 * Quando retorna `allowed = false`:
 * - Membros já monitorados continuam sendo atualizados normalmente;
 * - Bots NÃO são desconectados e nenhum membro é expulso do Discord/Telegram;
 * - Dispara aviso discreto de 100% (deduplicado) sugerindo Opção A, B ou C.
 */
export async function canMonitorNewMemberInWorkspace(
  admin: SupabaseClient,
  workspaceId: string
): Promise<{
  allowed: boolean;
  reason: string;
  monitoredMembers: number;
  effectiveLimit: number;
  planId: PlanId;
}> {
  const status = await getWorkspaceMonitoringStatus(admin, workspaceId);
  const evaluation = evaluateNewMemberAllowance({
    currentMonitoredMembers: status.monitoredMembers,
    limits: status.limits,
    settings: status.settings,
    subscriptionStatus: status.subscriptionStatus,
  });

  if (evaluation.allowed) {
    // Atualiza cache otimisticamente (+1) para evitar estourar limite em rajadas simultâneas
    const cached = monitoringCache.get(workspaceId);
    if (cached) {
      cached.monitoredMembers += 1;
    }

    const nextThreshold = getThresholdAlertLevel(
      status.monitoredMembers + 1,
      status.limits.effectiveMembersLimit
    );
    if (nextThreshold === 80 || nextThreshold === 90) {
      await maybeNotifyUsageThreshold(
        admin,
        workspaceId,
        nextThreshold,
        status.monitoredMembers + 1,
        status.limits.effectiveMembersLimit
      );
    }
  } else {
    await maybeNotifyUsageThreshold(
      admin,
      workspaceId,
      100,
      status.monitoredMembers,
      status.limits.effectiveMembersLimit
    );
  }

  return {
    allowed: evaluation.allowed,
    reason: evaluation.reason,
    monitoredMembers: status.monitoredMembers,
    effectiveLimit: status.limits.effectiveMembersLimit,
    planId: status.limits.planId,
  };
}

export async function maybeNotifyUsageThreshold(
  admin: SupabaseClient,
  workspaceId: string,
  level: 80 | 90 | 100,
  currentMembers: number,
  effectiveLimit: number
) {
  const periodKey = getCurrentPeriodKey();
  const severity = level >= 100 ? "warning" : "info";
  const title =
    level >= 100
      ? "Limite de membros monitorados atingido (100%)"
      : `Consumo de membros monitorados em ${level}%`;
  const body =
    level >= 100
      ? `Seu workspace atingiu ${currentMembers.toLocaleString("pt-BR")}/${effectiveLimit.toLocaleString("pt-BR")} membros monitorados. Seus bots seguem operando sem expulsões; escolha entre continuar no limite, ativar capacidade adicional ou fazer upgrade.`
      : `Seu workspace atingiu ${currentMembers.toLocaleString("pt-BR")} de ${effectiveLimit.toLocaleString("pt-BR")} membros monitorados (${level}%). Revise em Configurações → Plano.`;

  try {
    await dispatchWorkspaceNotification(admin, {
      workspaceId,
      type: "billing",
      severity,
      title,
      body,
      linkHref: ROUTES.configuracoesPlano,
      dedupKey: `usage-threshold-${workspaceId}-${periodKey}-${level}`,
      dedupHours: 24 * 7,
    });
  } catch {
    // Não interrompe ingestão de eventos se notificação falhar
  }
}

/**
 * Consolida o snapshot mensal em `workspace_usage_snapshots` com baixo custo de escrita
 * (1 linha por workspace/mês) e remove snapshots expirados respeitando retenção.
 */
export async function reconcileWorkspaceUsageSnapshot(
  admin: SupabaseClient,
  workspaceId: string
) {
  const periodKey = getCurrentPeriodKey();
  const monthStartIso = `${periodKey}-01T00:00:00.000Z`;
  const status = await getWorkspaceMonitoringStatus(admin, workspaceId, {
    bypassCache: true,
  });

  const { data: commRows } = await admin
    .from("communities")
    .select("id")
    .eq("workspace_id", workspaceId);
  const commIds = (commRows ?? []).map((c) => c.id as string);

  const [msgsRes, eventsRes, flowsRes, apiAuditRes, mediaRes] = await Promise.all([
    commIds.length > 0
      ? admin
          .from("messages")
          .select("id", { count: "exact", head: true })
          .in("community_id", commIds)
          .gte("created_at", monthStartIso)
      : Promise.resolve({ count: 0 }),
    admin
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .gte("created_at", monthStartIso),
    admin
      .from("flow_sessions")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .gte("criado_em", monthStartIso),
    admin
      .from("audit_logs")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("actor_type", "api_key")
      .gte("created_at", monthStartIso),
    admin
      .from("media_assets")
      .select("size_bytes")
      .eq("workspace_id", workspaceId)
      .limit(500),
  ]);

  const storageBytes = (mediaRes.data ?? []).reduce(
    (acc, row) => acc + Number((row as { size_bytes?: number }).size_bytes ?? 0),
    0
  );
  const storageMb = Number((storageBytes / (1024 * 1024)).toFixed(2));
  const alertLevel = getThresholdAlertLevel(
    status.monitoredMembers,
    status.limits.effectiveMembersLimit
  );

  const expiresAtIso = new Date(
    Date.now() + Math.max(30, status.limits.retentionDays) * 86400_000
  ).toISOString();

  await admin.from("workspace_usage_snapshots").upsert(
    {
      workspace_id: workspaceId,
      period_key: periodKey,
      monitored_members: status.monitoredMembers,
      connected_communities: commIds.length,
      messages_processed: msgsRes.count ?? 0,
      automation_runs: eventsRes.count ?? 0,
      flow_runs: flowsRes.count ?? 0,
      api_calls: apiAuditRes.count ?? 0,
      storage_mb: storageMb,
      effective_member_limit: status.limits.effectiveMembersLimit,
      alert_level: alertLevel,
      reconciled_at: new Date().toISOString(),
      expires_at: expiresAtIso,
    },
    { onConflict: "workspace_id,period_key" }
  );

  if (alertLevel === 80 || alertLevel === 90 || alertLevel === 100) {
    await maybeNotifyUsageThreshold(
      admin,
      workspaceId,
      alertLevel,
      status.monitoredMembers,
      status.limits.effectiveMembersLimit
    );
  }

  return {
    periodKey,
    pricingVersion: status.limits.pricingVersion || BILLING_PRICING_VERSION,
    monitoredMembers: status.monitoredMembers,
    connectedCommunities: commIds.length,
    messagesProcessed: msgsRes.count ?? 0,
    automationRuns: eventsRes.count ?? 0,
    flowRuns: flowsRes.count ?? 0,
    apiCalls: apiAuditRes.count ?? 0,
    storageMb,
    effectiveMemberLimit: status.limits.effectiveMembersLimit,
    alertLevel,
  };
}
