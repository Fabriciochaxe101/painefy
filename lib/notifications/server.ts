import type { SupabaseClient } from "@supabase/supabase-js";
import { sendTransactionalEmail } from "@/lib/email/resend";
import { ROUTES } from "@/lib/routes";

export type NotificationType =
  | "bot_offline"
  | "token_invalid"
  | "payment_failed"
  | "health_warning"
  | "data_request"
  | "billing"
  | "system";

export type NotificationEventPrefKey =
  | "bot_offline"
  | "token_invalid"
  | "payment_failed"
  | "health_warning"
  | "data_request"
  | "billing";

export const EMAIL_CRITICAL_TYPES = new Set<NotificationType>([
  "bot_offline",
  "token_invalid",
  "payment_failed",
  "data_request",
  "billing",
]);

export interface DispatchNotificationInput {
  workspaceId: string;
  communityId?: string | null;
  type: NotificationType;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string;
  linkHref?: string;
  /** Chave usada para deduplicação em janela de 24h por workspace */
  dedupKey?: string;
  /** Janela em horas para deduplicação (padrão 24h) */
  dedupHours?: number;
}

/**
 * Cria notificação in-app e envia alerta por e-mail aos owners/admins do workspace
 * respeitando deduplicação de 24h e preferências individuais por tipo.
 */
export async function dispatchWorkspaceNotification(
  admin: SupabaseClient,
  input: DispatchNotificationInput
): Promise<{ created: boolean; emailed: boolean }> {
  const dedupHours = input.dedupHours ?? 24;

  if (input.dedupKey) {
    const sinceIso = new Date(
      Date.now() - dedupHours * 60 * 60 * 1000
    ).toISOString();
    const { data: recent } = await admin
      .from("notifications")
      .select("id")
      .eq("workspace_id", input.workspaceId)
      .eq("dedup_key", input.dedupKey)
      .gte("created_at", sinceIso)
      .limit(1)
      .maybeSingle();

    if (recent) {
      return { created: false, emailed: false };
    }
  }

  const { data: members } = await admin
    .from("workspace_members")
    .select("user_id, role")
    .eq("workspace_id", input.workspaceId)
    .in("role", ["owner", "admin"]);

  const targetUserIds = (members ?? []).map((m) => m.user_id as string);

  let prefsMap = new Map<
    string,
    { in_app_enabled: boolean; email_enabled: boolean }
  >();

  if (targetUserIds.length > 0 && input.type !== "system") {
    const { data: prefs } = await admin
      .from("notification_preferences")
      .select("user_id, in_app_enabled, email_enabled")
      .eq("workspace_id", input.workspaceId)
      .eq("event_type", input.type)
      .in("user_id", targetUserIds);

    prefsMap = new Map(
      (prefs ?? []).map((p) => [
        p.user_id as string,
        {
          in_app_enabled: Boolean(p.in_app_enabled),
          email_enabled: Boolean(p.email_enabled),
        },
      ])
    );
  }

  // Insere uma notificação compartilhada para o workspace caso ao menos um admin mantenha in-app ativo
  const anyInApp =
    targetUserIds.length === 0 ||
    targetUserIds.some((uid) => prefsMap.get(uid)?.in_app_enabled ?? true);

  let insertedId: string | null = null;
  if (anyInApp) {
    const { data: inserted } = await admin
      .from("notifications")
      .insert({
        workspace_id: input.workspaceId,
        user_id: null,
        community_id: input.communityId ?? null,
        type: input.type,
        severity: input.severity,
        title: input.title,
        body: input.body,
        link_href: input.linkHref ?? ROUTES.comunidades,
        dedup_key: input.dedupKey ?? null,
      })
      .select("id")
      .maybeSingle();
    insertedId = inserted?.id ?? null;
  }

  let emailed = false;
  if (EMAIL_CRITICAL_TYPES.has(input.type) && targetUserIds.length > 0) {
    const emailUsers = targetUserIds.filter(
      (uid) => prefsMap.get(uid)?.email_enabled ?? true
    );

    const recipients: string[] = [];
    for (const uid of emailUsers) {
      const { data: userRes } = await admin.auth.admin.getUserById(uid);
      if (userRes.user?.email) {
        recipients.push(userRes.user.email);
      }
    }

    if (recipients.length > 0) {
      const appUrl =
        process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") || "";
      const ctaUrl =
        appUrl && (input.linkHref || ROUTES.comunidades)
          ? `${appUrl}${input.linkHref ?? ROUTES.comunidades}`
          : undefined;

      const emailRes = await sendTransactionalEmail({
        to: recipients,
        subject: `[Alerta] ${input.title}`,
        title: input.title,
        paragraphs: [input.body],
        ctaLabel: ctaUrl ? "Ver detalhes no painel" : undefined,
        ctaUrl,
      });

      if (emailRes.ok && insertedId) {
        emailed = true;
        await admin
          .from("notifications")
          .update({ emailed_at: new Date().toISOString() })
          .eq("id", insertedId);
      }
    }
  }

  return { created: Boolean(insertedId), emailed };
}
