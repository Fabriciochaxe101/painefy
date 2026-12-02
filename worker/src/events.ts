import type { SupabaseClient } from "@supabase/supabase-js";

export type WorkerEventType =
  | "message.created"
  | "message.updated"
  | "message.deleted"
  | "member.joined"
  | "member.left"
  | "member.updated"
  | "command.used"
  | "moderation.action"
  | "automation.ran";

export async function emitEvent(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    communityId?: string | null;
    type: WorkerEventType;
    payload?: Record<string, unknown>;
  }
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
      console.warn(`[Worker Events] Erro ao emitir ${input.type}:`, error.message);
      return null;
    }

    return data?.id ?? null;
  } catch (err) {
    console.warn(`[Worker Events] Exceção ao emitir ${input.type}:`, err);
    return null;
  }
}
