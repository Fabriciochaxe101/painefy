export const WORKER_POLL_INTERVALS = {
  reconcileMs: 180_000,
  lockTtlSeconds: 420,
  discordOutboxMs: 60_000,
  slashCommandsMs: 15 * 60_000,
  telegramOutboxIdleMs: 60_000,
  telegramOutboxActiveMs: 5_000,
  webhooksIdleMs: 120_000,
  webhooksActiveMs: 15_000,
  serverBuilderIdleMs: 120_000,
  serverBuilderActiveMs: 10_000,
  telegramCaptchasMs: 120_000,
  heartbeatMs: 120_000,
  healthAuditMs: 15 * 60_000,
  flowPurgeMs: 60 * 60_000,
  gatewayCounterFlushMs: 30_000,
} as const;

export function computeAdaptivePollDelayMs(
  hadWork: boolean,
  activeMs: number,
  idleMs: number
): number {
  return hadWork ? activeMs : idleMs;
}

export function extractCommunityRoutingSignature(
  row: Record<string, unknown> | null | undefined
): string {
  if (!row) return "";
  return [
    String(row.platform ?? ""),
    String(row.workspace_id ?? ""),
    String(row.external_id ?? ""),
    String(row.discord_bot_mode ?? ""),
    String(row.bot_application_id ?? ""),
    String(row.bot_token_encrypted ?? ""),
  ].join("|");
}

export function seedCommunityRoutingSignatures(
  target: Map<string, string>,
  rows: Array<Record<string, unknown>>
): void {
  const seenIds = new Set<string>();
  for (const row of rows) {
    const id = typeof row.id === "string" ? row.id : "";
    if (!id) continue;
    seenIds.add(id);
    target.set(id, extractCommunityRoutingSignature(row));
  }
  for (const existingId of Array.from(target.keys())) {
    if (!seenIds.has(existingId)) {
      target.delete(existingId);
    }
  }
}

export function shouldTriggerReconcileFromCommunityEvent(input: {
  eventType: string;
  newRow?: Record<string, unknown> | null;
  oldRow?: Record<string, unknown> | null;
  previousSignatures: Map<string, string>;
}): boolean {
  const { eventType, newRow, oldRow, previousSignatures } = input;
  const upper = eventType.toUpperCase();

  if (upper === "DELETE") {
    const oldId = typeof oldRow?.id === "string" ? oldRow.id : "";
    if (oldId) previousSignatures.delete(oldId);
    return true;
  }

  const row = newRow ?? null;
  const id = typeof row?.id === "string" ? row.id : "";
  if (!row || !id) return false;

  const nextSig = extractCommunityRoutingSignature(row);
  const prevSig = previousSignatures.get(id);
  previousSignatures.set(id, nextSig);

  if (upper === "INSERT") {
    return true;
  }

  if (row.bot_status === "connecting") {
    return true;
  }

  if (prevSig === undefined) {
    if (oldRow && ("external_id" in oldRow || "discord_bot_mode" in oldRow)) {
      return extractCommunityRoutingSignature(oldRow) !== nextSig;
    }
    return false;
  }

  return prevSig !== nextSig;
}

export class GatewayEventCounterBuffer {
  private deltas = new Map<string, number>();

  increment(communityId: string, amount = 1): void {
    if (!communityId || amount <= 0) return;
    this.deltas.set(communityId, (this.deltas.get(communityId) ?? 0) + amount);
  }

  drain(): Array<{ communityId: string; delta: number }> {
    if (this.deltas.size === 0) return [];
    const items: Array<{ communityId: string; delta: number }> = [];
    for (const [communityId, delta] of this.deltas.entries()) {
      if (delta > 0) {
        items.push({ communityId, delta });
      }
    }
    this.deltas.clear();
    return items;
  }

  get size(): number {
    return this.deltas.size;
  }
}
