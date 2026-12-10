export const WORKER_POLL_INTERVALS = {
  // Reconcile fallback: Realtime `communities` + `community_secrets` aciona imediatamente em mudanças reais
  reconcileMs: 30 * 60_000,
  reconcileEmptyMs: 15 * 60_000,
  reconcileRecoveringMs: 60_000,

  // Lock distribuído multi-worker: TTL 360s (6 min failover máx em crash abrupto; release imediato no shutdown),
  // renovado a cada 240s somente enquanto houver sessões ativas (0 RPCs quando sem comunidades).
  lockTtlSeconds: 360,
  leaseRenewalMs: 240_000,

  // Outbox Discord: Realtime INSERT imediato (<200ms); fallback econômico 30m (15s se Realtime degradar)
  discordOutboxMs: 30 * 60_000,
  discordOutboxRecoveringMs: 15_000,

  // Slash Commands: Realtime `commands` imediato; conciliação de segurança a cada 60m
  slashCommandsMs: 60 * 60_000,

  // Outbox Telegram: 5s quando há fila ativa; 30m fallback quando Realtime conectado (15s se degradar)
  telegramOutboxIdleMs: 30 * 60_000,
  telegramOutboxActiveMs: 5_000,
  telegramOutboxRecoveringMs: 15_000,

  // Webhooks: Realtime `events` INSERT + agendamento de retry exato em memória; fallback 30m (15s com retries/degradado)
  webhooksIdleMs: 30 * 60_000,
  webhooksActiveMs: 15_000,

  // Server Builder: Realtime `blueprint_runs` imediato; fallback 30m idle (10s com execuções ativas)
  serverBuilderIdleMs: 30 * 60_000,
  serverBuilderActiveMs: 10_000,

  // Captchas Telegram: varredura a cada 15m e somente quando existem comunidades Telegram
  telegramCaptchasMs: 15 * 60_000,

  // Heartbeat no banco: só escreve em mudança operacional ou após 15m (arquivo local segue atualizado em 60s)
  heartbeatDbMaxAgeMs: 15 * 60_000,
  heartbeatLocalFileMs: 60_000,
  heartbeatMs: 15 * 60_000,

  // Auditoria de saúde: 60m em comunidades ociosas (Gateway/Realtime já notificam quedas em tempo real)
  // e pula escritas no banco quando estado não mudou
  healthAuditMs: 60 * 60_000,

  // Limpeza de sessões expiradas de fluxos (60m) e retenção diária (24h)
  flowPurgeMs: 60 * 60_000,

  // Loteamento de telemetria não crítica (contadores de gateway e last_event_at)
  gatewayCounterFlushMs: 30_000,
  lastEventFlushMs: 30_000,
} as const;

export function computeAdaptivePollDelayMs(
  hadWork: boolean,
  activeMs: number,
  idleMs: number,
  realtimeDegraded = false,
  recoveringMs = activeMs
): number {
  if (hadWork) return activeMs;
  if (realtimeDegraded) return recoveringMs;
  return idleMs;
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
