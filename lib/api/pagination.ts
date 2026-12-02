export interface CursorPayload {
  created_at: string;
  id: string;
}

export function encodeCursor(item: CursorPayload): string {
  return Buffer.from(JSON.stringify(item), "utf8").toString("base64url");
}

export function decodeCursor(raw: string | null): CursorPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8")
    ) as Partial<CursorPayload>;
    if (
      typeof parsed.created_at === "string" &&
      typeof parsed.id === "string"
    ) {
      return { created_at: parsed.created_at, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

export function parseLimit(raw: string | null, fallback = 50): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), 100);
}
