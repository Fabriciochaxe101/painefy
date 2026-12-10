export type WorkerOperationalMode = "empty" | "idle" | "active" | "recovering";

export function computeJitteredDelayMs(
  baseMs: number,
  jitterRatio = 0.1,
  rand: () => number = Math.random
): number {
  const safeBase = Math.max(100, baseMs);
  const clampedRatio = Math.max(0, Math.min(0.5, jitterRatio));
  const delta = (rand() * 2 - 1) * clampedRatio * safeBase;
  return Math.max(100, Math.round(safeBase + delta));
}

export class RealtimeHealthMonitor {
  private readonly channels = new Map<string, string>();
  private readonly listeners = new Set<(degraded: boolean) => void>();

  updateStatus(channelName: string, status: string): void {
    const prevDegraded = this.isDegraded();
    this.channels.set(channelName, status);
    const nextDegraded = this.isDegraded();
    if (prevDegraded !== nextDegraded) {
      for (const listener of this.listeners) {
        listener(nextDegraded);
      }
    }
  }

  onDegradedChange(listener: (degraded: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  isDegraded(): boolean {
    if (this.channels.size === 0) return true;
    for (const status of this.channels.values()) {
      if (status !== "SUBSCRIBED") {
        return true;
      }
    }
    return false;
  }

  allSubscribed(): boolean {
    return !this.isDegraded();
  }

  getSnapshot(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.channels.entries()) {
      out[k] = v;
    }
    return out;
  }
}

export class WorkerRuntimeState {
  activeTotalCommunities = 0;
  activeDiscordCommunities = 0;
  activeTelegramCommunities = 0;
  activeBotSessions = 0;
  lastActivityAtMs = 0;

  readonly realtime = new RealtimeHealthMonitor();

  updateInventory(counts: {
    discord: number;
    telegram: number;
    sessions: number;
  }): void {
    this.activeDiscordCommunities = Math.max(0, counts.discord);
    this.activeTelegramCommunities = Math.max(0, counts.telegram);
    this.activeTotalCommunities =
      this.activeDiscordCommunities + this.activeTelegramCommunities;
    this.activeBotSessions = Math.max(0, counts.sessions);
  }

  markActivity(nowMs = Date.now()): void {
    this.lastActivityAtMs = Math.max(this.lastActivityAtMs, nowMs);
  }

  getOperationalMode(
    nowMs = Date.now(),
    activityWindowMs = 60_000
  ): WorkerOperationalMode {
    if (this.activeTotalCommunities === 0 && this.activeBotSessions === 0) {
      return "empty";
    }
    if (this.realtime.isDegraded()) {
      return "recovering";
    }
    if (
      this.lastActivityAtMs > 0 &&
      nowMs - this.lastActivityAtMs <= activityWindowMs
    ) {
      return "active";
    }
    return "idle";
  }
}
