import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";
import {
  executeTelegramOutbox,
  getTelegramBotForCommunity,
} from "@/lib/adapters/telegram";
import { emitEvent } from "@/lib/events";
import type { OutboxItem } from "@/lib/types/database";

const paramsSchema = z.object({ id: z.string().uuid() });

const moderateSchema = z.object({
  community_id: z.string().uuid(),
  action: z.enum(["mute", "kick", "ban", "unban"]),
  reason: z.string().trim().max(300).optional(),
  duration_minutes: z.number().int().min(1).max(40320).optional(),
  channel_id: z.string().uuid().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiKey(request, ["members:moderate"]);
  if (!auth.ok) return auth.response;

  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Membro inválido." }, { status: 400 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = moderateSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Payload inválido." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id, platform, external_id")
    .eq("id", parsed.data.community_id)
    .eq("workspace_id", auth.context.workspaceId)
    .maybeSingle();

  if (!community) {
    return NextResponse.json(
      { error: "Comunidade não encontrada no workspace." },
      { status: 404 }
    );
  }

  const { data: identity } = await admin
    .from("identities")
    .select("id, external_user_id")
    .eq("person_id", parsedParams.data.id)
    .eq("community_id", community.id)
    .maybeSingle();

  if (!identity) {
    return NextResponse.json(
      { error: "Identidade do membro não encontrada nesta comunidade." },
      { status: 404 }
    );
  }

  if (parsed.data.action === "unban") {
    if (community.platform === "telegram") {
      const { data: ch } = await admin
        .from("channels")
        .select("external_id")
        .eq("community_id", community.id)
        .limit(1)
        .maybeSingle();

      if (!ch) {
        return NextResponse.json(
          { error: "Nenhum chat sincronizado no Telegram." },
          { status: 400 }
        );
      }

      const bot = await getTelegramBotForCommunity(admin, community.id);
      await bot.api.unbanChatMember(
        ch.external_id,
        Number(identity.external_user_id),
        { only_if_banned: true }
      );
    } else {
      const { resolveDiscordBotForCommunity } = await import(
        "@/lib/discord/bot-token"
      );
      const resolvedBot = await resolveDiscordBotForCommunity(
        admin,
        community.id,
        community.workspace_id
      );
      if (!resolvedBot.ok) {
        return NextResponse.json(
          { error: resolvedBot.error, code: resolvedBot.code },
          { status: 422 }
        );
      }
      const res = await fetch(
        `https://discord.com/api/v10/guilds/${community.external_id}/bans/${identity.external_user_id}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bot ${resolvedBot.token}`,
            ...(parsed.data.reason
              ? { "X-Audit-Log-Reason": encodeURIComponent(parsed.data.reason) }
              : {}),
          },
        }
      );
      if (!res.ok && res.status !== 404) {
        return NextResponse.json(
          { error: `Falha ao desbanir no Discord (HTTP ${res.status}).` },
          { status: 422 }
        );
      }
    }

    await emitEvent(admin, {
      workspaceId: community.workspace_id,
      communityId: community.id,
      type: "moderation.action",
      payload: {
        action: "unban",
        platform: community.platform,
        identity_id: identity.id,
        external_user_id: identity.external_user_id,
        reason: parsed.data.reason ?? null,
      },
    });

    return NextResponse.json({ ok: true, action: "unban" });
  }

  // mute, kick, ban via outbox
  let channelExternalId: string | null = null;
  if (parsed.data.channel_id) {
    const { data: ch } = await admin
      .from("channels")
      .select("external_id")
      .eq("id", parsed.data.channel_id)
      .eq("community_id", community.id)
      .maybeSingle();
    channelExternalId = ch?.external_id ?? null;
  } else if (community.platform === "telegram") {
    const { data: ch } = await admin
      .from("channels")
      .select("external_id")
      .eq("community_id", community.id)
      .limit(1)
      .maybeSingle();
    channelExternalId = ch?.external_id ?? null;
  }

  const { data: outboxItem, error } = await admin
    .from("outbox")
    .insert({
      community_id: community.id,
      channel_id: parsed.data.channel_id ?? null,
      kind: parsed.data.action,
      payload: {
        channel_external_id: channelExternalId,
        identity_id: identity.id,
        external_user_id: identity.external_user_id,
        reason: parsed.data.reason,
        duration_minutes: parsed.data.duration_minutes,
      },
      status: "pending",
    })
    .select("*")
    .single();

  if (error || !outboxItem) {
    return NextResponse.json(
      { error: "Erro ao enfileirar moderação." },
      { status: 500 }
    );
  }

  if (community.platform === "telegram") {
    const res = await executeTelegramOutbox(admin, outboxItem as OutboxItem);
    const { data: updated } = await admin
      .from("outbox")
      .update({
        status: res.success ? "sent" : "failed",
        error: res.error ?? null,
      })
      .eq("id", outboxItem.id)
      .select("*")
      .single();

    if (!res.success) {
      return NextResponse.json(
        { error: res.error ?? "Falha ao moderar.", data: updated ?? outboxItem },
        { status: 422 }
      );
    }
    return NextResponse.json({ data: updated ?? outboxItem });
  }

  return NextResponse.json({ data: outboxItem }, { status: 202 });
}
