import type { SupabaseClient } from "@supabase/supabase-js";

export type AuditActorType =
  | "user"
  | "api_key"
  | "automation"
  | "mcp"
  | "system";

export interface RecordAuditLogInput {
  workspaceId: string;
  actorId?: string | null;
  actorType: AuditActorType;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

export function extractRequestIp(request?: Request | null): string | null {
  if (!request) return null;
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0]?.trim() || null;
  }
  return request.headers.get("x-real-ip") || null;
}

/**
 * Grava trilha imutável de auditoria em audit_logs.
 * Erros de gravação são logados sem derrubar a requisição principal.
 */
export async function recordAuditLog(
  admin: SupabaseClient,
  input: RecordAuditLogInput
): Promise<void> {
  try {
    await admin.from("audit_logs").insert({
      workspace_id: input.workspaceId,
      actor_id: input.actorId ?? null,
      actor_type: input.actorType,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId ?? null,
      metadata: input.metadata ?? {},
      ip: input.ip ?? null,
    });
  } catch (err) {
    console.error(
      "[AuditLog] Erro ao registrar log:",
      err instanceof Error ? err.message : err
    );
  }
}
