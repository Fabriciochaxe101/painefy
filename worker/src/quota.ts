import type { SupabaseClient } from "@supabase/supabase-js";

type PlanId = "free" | "creator" | "pro" | "enterprise";

const BASE_MEMBER_LIMITS: Record<PlanId, number> = {
  free: 500,
  creator: 5000,
  pro: 50000,
  enterprise: 100000,
};

const OVERAGE_RULES: Record<
  PlanId,
  { allowed: boolean; blockSizeMembers: number; blockPriceCents: number }
> = {
  free: { allowed: false, blockSizeMembers: 0, blockPriceCents: 0 },
  creator: { allowed: true, blockSizeMembers: 1000, blockPriceCents: 990 },
  pro: { allowed: true, blockSizeMembers: 10000, blockPriceCents: 2990 },
  enterprise: { allowed: true, blockSizeMembers: 50000, blockPriceCents: 14900 },
};

interface CachedWorkerQuota {
  monitoredMembers: number;
  effectiveLimit: number;
  expiresAtMs: number;
}

const quotaCache = new Map<string, CachedWorkerQuota>();
const CACHE_TTL_MS = 30_000;

export async function getRemainingMemberMonitoringSlots(
  admin: SupabaseClient,
  workspaceId: string
): Promise<number> {
  const nowMs = Date.now();
  const cached = quotaCache.get(workspaceId);
  if (cached && cached.expiresAtMs > nowMs) {
    return Math.max(0, cached.effectiveLimit - cached.monitoredMembers);
  }

  const [subRes, contractRes, overageRes, peopleRes] = await Promise.all([
    admin
      .from("workspace_subscriptions")
      .select("plan, status, current_period_end, grace_until")
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
    admin
      .from("enterprise_contracts")
      .select("status, included_members, overage_block_size_members, overage_block_price_cents")
      .eq("workspace_id", workspaceId)
      .eq("status", "active")
      .maybeSingle(),
    admin
      .from("workspace_overage_settings")
      .select(
        "auto_overage_enabled, monthly_spending_cap_cents, approved_extra_blocks, suspended_extra_blocks, financial_state"
      )
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
    admin
      .from("people")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId),
  ]);

  const rawPlan = String(subRes.data?.plan ?? "free");
  const status = String(subRes.data?.status ?? "active");
  const periodEndMs = subRes.data?.current_period_end
    ? new Date(subRes.data.current_period_end).getTime()
    : Number.NaN;
  const graceMs = subRes.data?.grace_until
    ? new Date(subRes.data.grace_until).getTime()
    : Number.NaN;

  let planId: PlanId =
    rawPlan === "creator" || rawPlan === "pro" || rawPlan === "enterprise"
      ? rawPlan
      : "free";

  if (planId !== "free") {
    if (status === "active" && !Number.isFinite(periodEndMs)) planId = "free";
    else if (status === "canceled" && !(Number.isFinite(periodEndMs) && periodEndMs > nowMs)) planId = "free";
    else if (status === "past_due" && !(Number.isFinite(graceMs) && graceMs > nowMs)) planId = "free";
    else if (!["active", "canceled", "past_due"].includes(status)) planId = "free";
  }

  const contract = contractRes.error ? null : contractRes.data;
  const baseLimit =
    planId === "enterprise" && contract?.status === "active"
      ? Math.max(1000, Number(contract.included_members ?? 100000))
      : BASE_MEMBER_LIMITS[planId];

  const rule =
    planId === "enterprise" && contract?.status === "active"
      ? {
          allowed: true,
          blockSizeMembers: Math.max(
            1000,
            Number(contract.overage_block_size_members ?? 50000)
          ),
          blockPriceCents: Math.max(
            0,
            Number(contract.overage_block_price_cents ?? 14900)
          ),
        }
      : OVERAGE_RULES[planId];

  const settings = overageRes.error ? null : overageRes.data;
  const isSuspended =
    settings?.financial_state === "excedente_suspenso" ||
    Number(settings?.suspended_extra_blocks ?? 0) > 0;

  const extraBlocks =
    rule.allowed && !isSuspended
      ? Math.max(0, Number(settings?.approved_extra_blocks ?? 0))
      : 0;

  const effectiveLimit = baseLimit + extraBlocks * rule.blockSizeMembers;
  const monitoredMembers = peopleRes.count ?? 0;

  quotaCache.set(workspaceId, {
    monitoredMembers,
    effectiveLimit,
    expiresAtMs: nowMs + CACHE_TTL_MS,
  });

  return Math.max(0, effectiveLimit - monitoredMembers);
}

export function reserveMonitoringSlotsInCache(
  workspaceId: string,
  count: number
) {
  const cached = quotaCache.get(workspaceId);
  if (cached && count > 0) {
    cached.monitoredMembers += count;
  }
}
