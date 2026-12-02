import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { executeTelegramOutbox, getTelegramBotForCommunity } from "@/lib/adapters/telegram";
import { emitEvent, APP_EVENT_TYPES } from "@/lib/events";
import { INBOUND_HOOK_ACTION_TYPES } from "@/lib/automations/actions";
import { resumeFlowSessionByEvent } from "@/lib/flows/engine";
import { deliverTelegramFlowEffects } from "@/lib/flows/telegram";
import type { OutboxItem } from "@/lib/types/database";

export const inboundHookActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("send_message"),
    community_id: z.string().uuid(),
    channel_id: z.string().uuid(),
    text_template: z.string().trim().min(1).max(2000),
  }),
  z.object({
    type: z.literal("add_role"),
    community_id: z.string().uuid(),
    identity_id: z.string().uuid().optional(),
    external_user_id_template: z.string().trim().optional(),
    role_id: z.string().trim().min(1),
  }),
  z.object({
    type: z.literal("remove_role"),
    community_id: z.string().uuid(),
    identity_id: z.string().uuid().optional(),
    external_user_id_template: z.string().trim().optional(),
    role_id: z.string().trim().min(1),
  }),
  z.object({
    type: z.literal("create_invite_link"),
    community_id: z.string().uuid(),
    channel_id: z.string().uuid().optional(),
  }),
  z.object({
    type: z.literal("emit_event"),
    event_type: z.enum(APP_EVENT_TYPES),
    community_id: z.string().uuid().optional(),
  }),
  z.object({
    type: z.literal("flow_resume"),
  }),
]);

export type InboundHookAction = z.infer<typeof inboundHookActionSchema>;
type _AssertInboundParity = InboundHookAction["type"] extends (typeof INBOUND_HOOK_ACTION_TYPES)[number]
  ? true
  : never;
const _inboundParityOk: _AssertInboundParity = true;
void _inboundParityOk;

function getPathValue(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current && typeof current === "object" && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return "";
    }
  }
  return current;
}

export function interpolateTemplate(
  template: string,
  payload: Record<string, unknown>
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key) => {
    const val = getPathValue(payload, key);
    if (val === null || val === undefined) return "";
    if (typeof val === "object") return JSON.stringify(val);
    return String(val);
  });
}

export async function executeInboundHookAction(
  admin: SupabaseClient,
  hook: {
    id: string;
    workspace_id: string;
    action: unknown;
    calls_count: number;
  },
  payload: Record<string, unknown>
): Promise<{
  ok: boolean;
  result?: Record<string, unknown>;
  error?: string;
}> {
  const parsedAction = inboundHookActionSchema.safeParse(hook.action);
  if (!parsedAction.success) {
    const msg = "Configuração de ação inválida neste hook.";
    await recordHookLog(admin, hook, "failed", payload, null, msg);
    return { ok: false, error: msg };
  }

  const action = parsedAction.data;

  try {
    if (action.type === "flow_resume") {
      const resumeSchema = z.object({
        event: z.string().trim().min(1).max(80),
        session_id: z.string().uuid(),
        reference: z.string().trim().max(120).optional().nullable(),
        event_id: z.string().trim().min(1).max(160),
        paid_at: z.string().trim().max(64).optional().nullable(),
      });
      const parsedBody = resumeSchema.safeParse(payload);
      if (!parsedBody.success) {
        throw new Error(
          parsedBody.error.issues[0]?.message ??
            "Payload inválido para retomar fluxo (esperado: event, session_id, event_id)."
        );
      }

      const resumed = await resumeFlowSessionByEvent(admin, {
        workspaceId: hook.workspace_id,
        sessionId: parsedBody.data.session_id,
        eventType: parsedBody.data.event,
        reference: parsedBody.data.reference,
        eventId: parsedBody.data.event_id,
        paidAt: parsedBody.data.paid_at,
      });

      if (!resumed.ok) {
        throw new Error(resumed.error ?? "Não foi possível retomar a sessão.");
      }

      if (
        !resumed.idempotent &&
        resumed.session &&
        resumed.session.plataforma === "telegram" &&
        resumed.effects.length > 0
      ) {
        await deliverTelegramFlowEffects(
          admin,
          resumed.session.community_id,
          resumed.session.usuario_externo_id,
          resumed.effects,
          resumed.session.id
        ).catch(() => undefined);
      }

      const result = {
        session_id: parsedBody.data.session_id,
        idempotent: Boolean(resumed.idempotent),
        estado: resumed.session?.estado ?? null,
        effects_count: resumed.effects.length,
      };
      await recordHookLog(admin, hook, "success", payload, result, null);
      return { ok: true, result };
    }

    if (action.type === "emit_event") {
      const eventId = await emitEvent(admin, {
        workspaceId: hook.workspace_id,
        communityId: action.community_id ?? null,
        type: action.event_type,
        payload,
      });
      const result = { event_id: eventId, event_type: action.event_type };
      await recordHookLog(admin, hook, "success", payload, result, null);
      return { ok: true, result };
    }

    const { data: community } = await admin
      .from("communities")
      .select("id, workspace_id, platform, external_id")
      .eq("id", action.community_id)
      .eq("workspace_id", hook.workspace_id)
      .maybeSingle();

    if (!community) {
      throw new Error("Comunidade não encontrada neste workspace.");
    }

    if (action.type === "send_message") {
      const { data: channel } = await admin
        .from("channels")
        .select("id, external_id")
        .eq("id", action.channel_id)
        .eq("community_id", community.id)
        .maybeSingle();

      if (!channel) {
        throw new Error("Canal não encontrado nesta comunidade.");
      }

      const content = interpolateTemplate(action.text_template, payload).trim();
      if (!content) {
        throw new Error("Texto renderizado ficou vazio.");
      }

      const { data: outboxItem, error: outErr } = await admin
        .from("outbox")
        .insert({
          community_id: community.id,
          channel_id: channel.id,
          kind: "send",
          payload: {
            channel_external_id: channel.external_id,
            content: content.slice(0, 2000),
          },
          status: "pending",
        })
        .select("*")
        .single();

      if (outErr || !outboxItem) {
        throw new Error("Erro ao enfileirar envio no outbox.");
      }

      if (community.platform === "telegram") {
        const res = await executeTelegramOutbox(admin, outboxItem as OutboxItem);
        await admin
          .from("outbox")
          .update({
            status: res.success ? "sent" : "failed",
            error: res.error ?? null,
          })
          .eq("id", outboxItem.id);

        if (!res.success) {
          throw new Error(res.error ?? "Erro ao enviar mensagem no Telegram.");
        }
      }

      const result = { outbox_id: outboxItem.id, queued: community.platform === "discord" };
      await recordHookLog(admin, hook, "success", payload, result, null);
      return { ok: true, result };
    }

    if (action.type === "add_role" || action.type === "remove_role") {
      if (community.platform !== "discord") {
        throw new Error("Cargos são suportados apenas no Discord.");
      }

      let identityId = action.identity_id ?? null;
      let externalUserId: string | null = null;

      if (identityId) {
        const { data: idRow } = await admin
          .from("identities")
          .select("id, external_user_id")
          .eq("id", identityId)
          .eq("community_id", community.id)
          .maybeSingle();
        externalUserId = idRow?.external_user_id ?? null;
      } else if (action.external_user_id_template) {
        const resolved = interpolateTemplate(
          action.external_user_id_template,
          payload
        ).trim();
        if (resolved) {
          externalUserId = resolved;
          const { data: idRow } = await admin
            .from("identities")
            .select("id")
            .eq("community_id", community.id)
            .eq("external_user_id", resolved)
            .maybeSingle();
          identityId = idRow?.id ?? null;
        }
      }

      if (!externalUserId) {
        throw new Error("Usuário alvo não encontrado para aplicar cargo.");
      }

      const kind = action.type === "add_role" ? "role_add" : "role_remove";
      const { data: outboxItem, error: outErr } = await admin
        .from("outbox")
        .insert({
          community_id: community.id,
          channel_id: null,
          kind,
          payload: {
            identity_id: identityId,
            external_user_id: externalUserId,
            role_id: action.role_id,
          },
          status: "pending",
        })
        .select("id")
        .single();

      if (outErr || !outboxItem) {
        throw new Error("Erro ao enfileirar cargo no outbox.");
      }

      const result = { outbox_id: outboxItem.id, kind, role_id: action.role_id };
      await recordHookLog(admin, hook, "success", payload, result, null);
      return { ok: true, result };
    }

    // create_invite_link
    if (community.platform === "telegram") {
      let chatExternalId: string | null = null;
      if (action.channel_id) {
        const { data: ch } = await admin
          .from("channels")
          .select("external_id")
          .eq("id", action.channel_id)
          .eq("community_id", community.id)
          .maybeSingle();
        chatExternalId = ch?.external_id ?? null;
      } else {
        const { data: ch } = await admin
          .from("channels")
          .select("external_id")
          .eq("community_id", community.id)
          .in("type", ["group", "supergroup", "channel"])
          .limit(1)
          .maybeSingle();
        chatExternalId = ch?.external_id ?? null;
      }

      if (!chatExternalId) {
        throw new Error("Nenhum grupo do Telegram sincronizado nesta comunidade.");
      }

      const bot = await getTelegramBotForCommunity(admin, community.id);
      const link = await bot.api.createChatInviteLink(chatExternalId, {
        member_limit: 1,
      });

      const result = { invite_link: link.invite_link };
      await recordHookLog(admin, hook, "success", payload, result, null);
      return { ok: true, result };
    }

    // Discord invite link via REST API
    const { resolveDiscordBotForCommunity } = await import(
      "@/lib/discord/bot-token"
    );
    const resolvedBot = await resolveDiscordBotForCommunity(
      admin,
      community.id,
      hook.workspace_id
    );
    if (!resolvedBot.ok) {
      throw new Error(resolvedBot.error);
    }
    const botToken = resolvedBot.token;

    let channelExternalId: string | null = null;
    if (action.channel_id) {
      const { data: ch } = await admin
        .from("channels")
        .select("external_id")
        .eq("id", action.channel_id)
        .eq("community_id", community.id)
        .maybeSingle();
      channelExternalId = ch?.external_id ?? null;
    } else {
      const { data: ch } = await admin
        .from("channels")
        .select("external_id")
        .eq("community_id", community.id)
        .limit(1)
        .maybeSingle();
      channelExternalId = ch?.external_id ?? null;
    }

    if (!channelExternalId) {
      throw new Error("Nenhum canal do Discord encontrado para gerar convite.");
    }

    const inviteRes = await fetch(
      `https://discord.com/api/v10/channels/${channelExternalId}/invites`,
      {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ max_uses: 1, unique: true }),
      }
    );

    if (!inviteRes.ok) {
      throw new Error(`Discord retornou HTTP ${inviteRes.status} ao criar convite.`);
    }

    const inviteJson = (await inviteRes.json()) as { code: string };
    const result = { invite_link: `https://discord.gg/${inviteJson.code}` };
    await recordHookLog(admin, hook, "success", payload, result, null);
    return { ok: true, result };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao executar hook.";
    await recordHookLog(admin, hook, "failed", payload, null, message);
    return { ok: false, error: message };
  }
}

async function recordHookLog(
  admin: SupabaseClient,
  hook: { id: string; calls_count: number },
  status: "success" | "failed",
  payload: Record<string, unknown>,
  result: Record<string, unknown> | null,
  error: string | null
) {
  await Promise.all([
    admin.from("inbound_hook_logs").insert({
      hook_id: hook.id,
      status,
      payload,
      result,
      error,
    }),
    admin
      .from("inbound_hooks")
      .update({
        calls_count: (hook.calls_count ?? 0) + 1,
        last_called_at: new Date().toISOString(),
      })
      .eq("id", hook.id),
  ]);
}
