import crypto from "node:crypto";

export const ADMIN_DASHBOARD_CACHE_TTL_MS = 60_000;

interface CachedAdminSnapshot {
  payload: Record<string, unknown>;
  etag: string;
  generatedAt: string;
  expiresAt: number;
}

const snapshotStore = new Map<string, CachedAdminSnapshot>();

export function getAdminDashboardCache(role: string): CachedAdminSnapshot | null {
  const entry = snapshotStore.get(role);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    snapshotStore.delete(role);
    return null;
  }
  return entry;
}

export function setAdminDashboardCache(
  role: string,
  payload: Record<string, unknown>
): CachedAdminSnapshot {
  const generatedAt = new Date().toISOString();
  const serialized = JSON.stringify(payload);
  const hash = crypto
    .createHash("sha256")
    .update(serialized)
    .digest("hex")
    .slice(0, 20);
  const entry: CachedAdminSnapshot = {
    payload,
    etag: `"admin-${hash}"`,
    generatedAt,
    expiresAt: Date.now() + ADMIN_DASHBOARD_CACHE_TTL_MS,
  };
  snapshotStore.set(role, entry);
  return entry;
}

export function invalidateAdminDashboardCache(): void {
  snapshotStore.clear();
}
