export interface WorkerCacheOptions {
  name: string;
  maxEntries?: number;
  defaultTtlMs?: number;
}

export interface WorkerCacheStats {
  name: string;
  size: number;
  maxEntries: number;
  hits: number;
  misses: number;
  coalesced: number;
  evictions: number;
}

interface WorkerCacheEntry<V> {
  value: V;
  expiresAtMs: number;
}

/**
 * Cache em memória do worker isolado por tenant/comunidade com TTL,
 * proteção single-flight (in-flight coalescing) e limite de memória LRU.
 * Nunca persiste ou loga segredos.
 */
export class WorkerSmartCache<V> {
  readonly name: string;
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly entries = new Map<string, WorkerCacheEntry<V>>();
  private readonly inflight = new Map<string, Promise<V>>();

  private hits = 0;
  private misses = 0;
  private coalesced = 0;
  private evictions = 0;

  constructor(options: WorkerCacheOptions) {
    this.name = options.name;
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 500));
    this.defaultTtlMs = Math.max(500, Math.floor(options.defaultTtlMs ?? 60_000));
  }

  get(key: string, nowMs = Date.now()): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (entry.expiresAtMs <= nowMs) {
      this.entries.delete(key);
      this.misses += 1;
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: V, ttlMs = this.defaultTtlMs, nowMs = Date.now()): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
      this.evictions += 1;
    }
    this.entries.set(key, {
      value,
      expiresAtMs: nowMs + Math.max(500, ttlMs),
    });
  }

  async getOrLoad(
    key: string,
    loader: () => Promise<V>,
    ttlMs = this.defaultTtlMs,
    nowMs = Date.now()
  ): Promise<V> {
    const hit = this.get(key, nowMs);
    if (hit !== undefined) {
      return hit;
    }

    const pending = this.inflight.get(key);
    if (pending) {
      this.coalesced += 1;
      return pending;
    }

    const promise = (async () => {
      try {
        const value = await loader();
        this.set(key, value, ttlMs);
        return value;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, promise);
    return promise;
  }

  invalidate(key: string): boolean {
    return this.entries.delete(key);
  }

  invalidateByPrefix(prefix: string): number {
    let count = 0;
    for (const k of Array.from(this.entries.keys())) {
      if (k.startsWith(prefix)) {
        this.entries.delete(k);
        count += 1;
      }
    }
    return count;
  }

  clear(): void {
    this.entries.clear();
  }

  getStats(): WorkerCacheStats {
    return {
      name: this.name,
      size: this.entries.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      coalesced: this.coalesced,
      evictions: this.evictions,
    };
  }
}

export interface CachedCommunityRouting {
  id: string;
  workspace_id: string;
  platform: "discord" | "telegram";
  external_id: string;
  ai_enabled?: boolean;
}

export interface CachedChannelMeta {
  id: string;
  communityId: string;
  externalId: string;
  name: string;
  type: string;
  parentExternalId: string | null;
  categoryName: string | null;
  position: number | null;
}

export interface CachedIdentityMeta {
  identityId: string;
  personId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  lastSyncedAtMs: number;
}

export interface CachedAiPrecheck {
  ready: boolean;
  settings: {
    summary_enabled?: boolean;
    spam_check_enabled?: boolean;
    faq_enabled?: boolean;
    faq_channel_id?: string | null;
    monthly_limit_calls?: number;
  } | null;
}

export const workerCaches = {
  communitiesByGuild: new WorkerSmartCache<CachedCommunityRouting | null>({
    name: "worker:communities-by-guild",
    maxEntries: 500,
    defaultTtlMs: 5 * 60_000,
  }),
  channels: new WorkerSmartCache<CachedChannelMeta>({
    name: "worker:channels",
    maxEntries: 2_500,
    defaultTtlMs: 15 * 60_000,
  }),
  identities: new WorkerSmartCache<CachedIdentityMeta>({
    name: "worker:identities",
    maxEntries: 5_000,
    defaultTtlMs: 5 * 60_000,
  }),
  automations: new WorkerSmartCache<Array<Record<string, unknown>>>({
    name: "worker:automations",
    maxEntries: 1_000,
    defaultTtlMs: 5 * 60_000,
  }),
  aiPrecheck: new WorkerSmartCache<CachedAiPrecheck>({
    name: "worker:ai-precheck",
    maxEntries: 500,
    defaultTtlMs: 2 * 60_000,
  }),
  flowTriggers: new WorkerSmartCache<Array<{ nome: string; gatilho: unknown }>>({
    name: "worker:flow-triggers",
    maxEntries: 500,
    defaultTtlMs: 5 * 60_000,
  }),
};

export function invalidateWorkerCommunityCaches(
  communityId: string,
  workspaceId?: string
): void {
  workerCaches.channels.invalidateByPrefix(`${communityId}:`);
  workerCaches.identities.invalidateByPrefix(`${communityId}:`);
  workerCaches.communitiesByGuild.clear();
  if (workspaceId) {
    workerCaches.automations.invalidateByPrefix(`${workspaceId}:`);
    workerCaches.aiPrecheck.invalidateByPrefix(`${workspaceId}:`);
    workerCaches.flowTriggers.invalidateByPrefix(`${workspaceId}:`);
  }
}

export function getAllWorkerCacheStats(): WorkerCacheStats[] {
  return Object.values(workerCaches).map((cache) => cache.getStats());
}
