import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_EVENT_TYPES, type AppEventType } from "@/lib/events/constants";

export { APP_EVENT_TYPES, type AppEventType };

export interface EmitEventInput {
  workspaceId: string;
  communityId?: string | null;
  type: AppEventType;
  payload?: Record<string, unknown>;
}

/**
 * Grava um evento no barramento `events` do Supabase.
 * Nunca lança exceção fatal para não interromper o fluxo principal de ingestão.
 */
export async function emitEvent(
  admin: SupabaseClient,
  input: EmitEventInput
): Promise<string | null> {
  try {
    const { data, error } = await admin
      .from("events")
      .insert({
        workspace_id: input.workspaceId,
        community_id: input.communityId ?? null,
        type: input.type,
        payload: input.payload ?? {},
      })
      .select("id")
      .single();

    if (error) {
      console.warn(`[Events] Falha ao emitir ${input.type}:`, error.message);
      return null;
    }

    return data?.id ?? null;
  } catch (err) {
    console.warn(`[Events] Exceção ao emitir ${input.type}:`, err);
    return null;
  }
}
