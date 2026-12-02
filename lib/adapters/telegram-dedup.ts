import type { SupabaseClient } from "@supabase/supabase-js";

const LOCAL_PROCESSED_UPDATES = new Map<string, number>();

export function clearLocalTelegramDedupCache() {
  LOCAL_PROCESSED_UPDATES.clear();
}

export function markOrCheckLocalTelegramUpdate(
  communityId: string,
  updateId: number,
  now = Date.now()
): boolean {
  const key = `${communityId}:${updateId}`;
  const exp = LOCAL_PROCESSED_UPDATES.get(key);
  if (exp !== undefined && exp > now) {
    return true;
  }

  LOCAL_PROCESSED_UPDATES.set(key, now + 90_000);
  if (LOCAL_PROCESSED_UPDATES.size > 4000) {
    for (const [k, v] of LOCAL_PROCESSED_UPDATES.entries()) {
      if (v <= now || LOCAL_PROCESSED_UPDATES.size > 3000) {
        LOCAL_PROCESSED_UPDATES.delete(k);
      }
      if (LOCAL_PROCESSED_UPDATES.size <= 3000) break;
    }
  }
  return false;
}

/**
 * Deduplicação distribuída de update_id do Telegram:
 * 1) Checa cache em memória da instância para retorno rápido em retentativas locais.
 * 2) Tenta inserir atomicamente em `telegram_processed_updates` (PK community_id, update_id).
 *    - Código 23505 => outro processo/instância já consumiu esse update_id (duplicado).
 *    - Tabela ausente (PGRST205 / 42P01, antes da migration 0034) => degrada com segurança para o cache local.
 */
export async function isDuplicateTelegramUpdateDistributed(
  admin: Pick<SupabaseClient, "from"> | null | undefined,
  communityId: string,
  updateId: number
): Promise<{ duplicate: boolean; mode: "memory" | "distributed" | "fallback" }> {
  const now = Date.now();
  const key = `${communityId}:${updateId}`;
  const existingExp = LOCAL_PROCESSED_UPDATES.get(key);
  if (existingExp !== undefined && existingExp > now) {
    return { duplicate: true, mode: "memory" };
  }

  if (!admin) {
    const dup = markOrCheckLocalTelegramUpdate(communityId, updateId, now);
    return { duplicate: dup, mode: "memory" };
  }

  try {
    const { error } = await admin.from("telegram_processed_updates").insert({
      community_id: communityId,
      update_id: updateId,
      processed_at: new Date(now).toISOString(),
    });

    if (!error) {
      markOrCheckLocalTelegramUpdate(communityId, updateId, now);
      if (Math.random() < 0.01) {
        const cutoff = new Date(now - 24 * 60 * 60 * 1000).toISOString();
        void admin
          .from("telegram_processed_updates")
          .delete()
          .lt("processed_at", cutoff);
      }
      return { duplicate: false, mode: "distributed" };
    }

    const code = (error as { code?: string }).code ?? "";
    if (code === "23505") {
      markOrCheckLocalTelegramUpdate(communityId, updateId, now);
      return { duplicate: true, mode: "distributed" };
    }

    // Fallback seguro caso a migration 0034 ainda não tenha sido aplicada
    const dup = markOrCheckLocalTelegramUpdate(communityId, updateId, now);
    return { duplicate: dup, mode: "fallback" };
  } catch {
    const dup = markOrCheckLocalTelegramUpdate(communityId, updateId, now);
    return { duplicate: dup, mode: "fallback" };
  }
}
