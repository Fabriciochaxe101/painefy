"use client";

const STORAGE_PREFIX = "pfy_swr_v1:";

interface CacheEnvelope<T> {
  data: T;
  savedAt: number;
}

const memoryStore = new Map<string, CacheEnvelope<unknown>>();
let activeWorkspaceId = "default";

function scopedKey(key: string): string {
  return `${STORAGE_PREFIX}${activeWorkspaceId}:${key}`;
}

export function setPanelCacheWorkspace(workspaceId: string | null | undefined): void {
  const next = workspaceId?.trim() || "default";
  if (next !== activeWorkspaceId) {
    memoryStore.clear();
    activeWorkspaceId = next;
  }
}

export function readPanelCache<T>(
  key: string,
  freshMs = 45_000,
  maxStaleMs = 10 * 60_000
): { data: T; isFresh: boolean } | null {
  const fullKey = scopedKey(key);
  let env = memoryStore.get(fullKey) as CacheEnvelope<T> | undefined;

  if (!env && typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(fullKey);
      if (raw) {
        env = JSON.parse(raw) as CacheEnvelope<T>;
        memoryStore.set(fullKey, env);
      }
    } catch {
      return null;
    }
  }

  if (!env || typeof env.savedAt !== "number") return null;
  const age = Date.now() - env.savedAt;
  if (age > maxStaleMs) {
    memoryStore.delete(fullKey);
    return null;
  }
  return {
    data: env.data,
    isFresh: age < freshMs,
  };
}

export function writePanelCache<T>(key: string, data: T): void {
  const fullKey = scopedKey(key);
  const env: CacheEnvelope<T> = { data, savedAt: Date.now() };
  memoryStore.set(fullKey, env);

  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(fullKey, JSON.stringify(env));
    } catch {
      // Ignora erro de quota no sessionStorage
    }
  }
}

export function invalidatePanelCache(keyPrefix?: string): void {
  const targetPrefix = keyPrefix ? scopedKey(keyPrefix) : STORAGE_PREFIX;

  for (const k of Array.from(memoryStore.keys())) {
    if (k.startsWith(targetPrefix)) {
      memoryStore.delete(k);
    }
  }

  if (typeof window !== "undefined") {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(targetPrefix)) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) {
        window.sessionStorage.removeItem(k);
      }
    } catch {
      // Ignora acesso bloqueado ao sessionStorage
    }
  }
}
