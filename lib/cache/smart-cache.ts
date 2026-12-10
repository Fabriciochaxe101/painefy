export interface SmartCacheOptions {
  name?: string;
  maxEntries?: number;
  defaultTtlMs?: number;
}

export interface SmartCacheStats {
  name: string;
  size: number;
  maxEntries: number;
  hits: number;
  misses: number;
  coalesced: number;
  evictions: number;
}

interface CacheEntry<V> {
  value: V;
  expiresAtMs: number;
}

/**
 * Cache em memória isolado por tenant (workspace/comunidade), com TTL,
 * descarte LRU limitado em memória e single-flight para evitar cargas duplicadas.
 */
export class SmartCache<V> {
  readonly name: string;
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly entries = new Map<string, CacheEntry<V>>();
  private readonly inflight = new Map<string, Promise<V>>();

  private hits = 0;
  private misses = 0;
  private coalesced = 0;
  private evictions = 0;

  constructor(options: SmartCacheOptions = {}) {
    this.name = options.name ?? "smart-cache";
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 500));
    this.defaultTtlMs = Math.max(500, Math.floor(options.defaultTtlMs ?? 60_000));
  }

  static buildTenantKey(
    workspaceId: string,
    communityId: string | null | undefined,
    resource: string
  ): string {
    const ws = String(workspaceId || "").trim() || "_none";
    const comm = String(communityId || "").trim() || "*";
    return `${ws}:${comm}:${resource}`;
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
    // Promove para o fim do Map (ordem LRU)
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
        const loaded = await loader();
        this.set(key, loaded, ttlMs);
        return loaded;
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
    let removed = 0;
    for (const k of Array.from(this.entries.keys())) {
      if (k.startsWith(prefix)) {
        this.entries.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  invalidateWorkspace(workspaceId: string): number {
    return this.invalidateByPrefix(`${workspaceId}:`);
  }

  clear(): void {
    this.entries.clear();
  }

  getStats(): SmartCacheStats {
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
