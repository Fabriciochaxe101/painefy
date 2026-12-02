import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";
import { decodeCursor, encodeCursor, parseLimit } from "@/lib/api/pagination";
import { executeTelegramOutbox } from "@/lib/adapters/telegram";
import type { OutboxItem } from "@/lib/types/database";

const sendMessageSchema = z.object({
  community_id: z.string().uuid(),
  channel_id: z.string().uuid(),
  content: z.string().trim().min(1).max(2000),
  reply_to_id: z.string().uuid().optional().nullable(),
});

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["messages:read"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const channelId = searchParams.get("channel_id");
  const cursor = decodeCursor(searchParams.get("cursor"));
  const limit = parseLimit(searchParams.get("limit"), 50);

  const admin = createAdminClient();
  const { data: comms } = await admin
    .from("communities")
    .select("id")
    .eq("workspace_id", auth.context.workspaceId);

  const commIds = (comms ?? []).map((c) => c.id);
  if (commIds.length === 0) {
    return NextResponse.json({ data: [], next_cursor: null });
  }

  let query = admin
    .from("messages")
    .select(
      "id, community_id, channel_id, identity_id, external_message_id, content, attachments, direction, reply_to, created_at, deleted_at"
    )
    .in("community_id", commIds)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);

  if (channelId) {
    query = query.eq("channel_id", channelId);
  }
  if (cursor) {
    query = query.lt("created_at", cursor.created_at);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows = data ?? [];
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];

  return NextResponse.json({
    data: items,
    next_cursor:
      hasMore && last
        ? encodeCursor({ created_at: last.created_at, id: last.id })
        : null,
  });
}

export async function POST(request: Request) {
  const auth = await requireApiKey(request, ["messages:write"]);
  if (!auth.ok) return auth.response;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = sendMessageSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Payload inválido." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: community } = await admin
    .from("communities")
    .select("id, platform")
    .eq("id", parsed.data.community_id)
    .eq("workspace_id", auth.context.workspaceId)
    .maybeSingle();

  if (!community) {
    return NextResponse.json(
      { error: "Comunidade não encontrada no workspace." },
      { status: 404 }
    );
  }

  const { data: channel } = await admin
    .from("channels")
    .select("id, external_id")
    .eq("id", parsed.data.channel_id)
    .eq("community_id", community.id)
    .maybeSingle();

  if (!channel) {
    return NextResponse.json(
      { error: "Canal não encontrado nesta comunidade." },
      { status: 404 }
    );
  }

  const payload: Record<string, unknown> = {
    channel_external_id: channel.external_id,
    content: parsed.data.content,
  };

  if (parsed.data.reply_to_id) {
    const { data: replyMsg } = await admin
      .from("messages")
      .select("id, external_message_id")
      .eq("id", parsed.data.reply_to_id)
      .eq("community_id", community.id)
      .maybeSingle();
    if (replyMsg) {
      payload.reply_to = replyMsg.id;
      payload.reply_to_external_id = replyMsg.external_message_id;
    }
  }

  const { data: outboxItem, error } = await admin
    .from("outbox")
    .insert({
      community_id: community.id,
      channel_id: channel.id,
      kind: "send",
      payload,
      status: "pending",
    })
    .select("*")
    .single();

  if (error || !outboxItem) {
    return NextResponse.json(
      { error: "Erro ao enfileirar mensagem." },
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
        { error: res.error ?? "Erro ao enviar.", outbox: updated ?? outboxItem },
        { status: 422 }
      );
    }

    return NextResponse.json({ data: updated ?? outboxItem }, { status: 201 });
  }

  return NextResponse.json({ data: outboxItem }, { status: 202 });
}
