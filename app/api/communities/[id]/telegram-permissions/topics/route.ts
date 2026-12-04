import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeTelegramPermissionsRequest } from "@/lib/telegram/community-access";
import { parseTelegramChannelRef } from "@/lib/adapters/telegram";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { formatPlatformError } from "@/lib/security/errors";

const paramsSchema = z.object({ id: z.string().uuid() });
const chatIdSchema = z.string().regex(/^-\d{5,25}$/, "ID do grupo inválido.");

const createTopicSchema = z.object({
  chatId: chatIdSchema,
  name: z.string().trim().min(1, "Informe o nome do tópico.").max(128),
});

const patchTopicSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("rename"),
    chatId: chatIdSchema,
    threadId: z.number().int().positive(),
    name: z.string().trim().min(1).max(128),
  }),
  z.object({
    action: z.literal("close"),
    chatId: chatIdSchema,
    threadId: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("reopen"),
    chatId: chatIdSchema,
    threadId: z.number().int().positive(),
  }),
]);

async function assertChatInCommunity(
  admin: Parameters<typeof recordAuditLog>[0],
  communityId: string,
  communityExternalId: string,
  chatId: string
): Promise<boolean> {
  if (communityExternalId === chatId) return true;
  const { data: channels } = await admin
    .from("channels")
    .select("external_id")
    .eq("community_id", communityId);

  return (channels ?? []).some(
    (c) => parseTelegramChannelRef(String(c.external_id)).chatId === chatId
  );
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const raw = await context.params;
  const parsedId = paramsSchema.safeParse(raw);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const auth = await authorizeTelegramPermissionsRequest(parsedId.data.id, "admin");
  if (!auth.ok) return auth.response;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = createTopicSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const ownsChat = await assertChatInCommunity(
    auth.admin,
    auth.community.id,
    auth.community.external_id,
    parsed.data.chatId
  );
  if (!ownsChat) {
    return NextResponse.json(
      { error: "Grupo não pertence a esta comunidade." },
      { status: 403 }
    );
  }

  try {
    const topic = await auth.bot.api.createForumTopic(
      parsed.data.chatId,
      parsed.data.name
    );

    const { data: saved } = await auth.admin
      .from("channels")
      .upsert(
        {
          community_id: auth.community.id,
          external_id: `${parsed.data.chatId}:${topic.message_thread_id}`,
          name: topic.name || parsed.data.name,
          type: "forum_topic",
        },
        { onConflict: "community_id,external_id" }
      )
      .select("id, external_id, name, type")
      .single();

    await recordAuditLog(auth.admin, {
      workspaceId: auth.community.workspace_id,
      actorId: auth.userId,
      actorType: "user",
      action: "telegram.topic.created",
      targetType: "channel",
      targetId: saved?.id ?? null,
      metadata: {
        chatId: parsed.data.chatId,
        threadId: topic.message_thread_id,
        name: topic.name || parsed.data.name,
      },
      ip: extractRequestIp(request),
    });

    return NextResponse.json({ topic: saved, threadId: topic.message_thread_id }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: formatPlatformError("telegram", err) },
      { status: 422 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const raw = await context.params;
  const parsedId = paramsSchema.safeParse(raw);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const auth = await authorizeTelegramPermissionsRequest(parsedId.data.id, "admin");
  if (!auth.ok) return auth.response;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = patchTopicSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const ownsChat = await assertChatInCommunity(
    auth.admin,
    auth.community.id,
    auth.community.external_id,
    data.chatId
  );
  if (!ownsChat) {
    return NextResponse.json(
      { error: "Grupo não pertence a esta comunidade." },
      { status: 403 }
    );
  }

  const ip = extractRequestIp(request);

  try {
    if (data.action === "rename") {
      await auth.bot.api.editForumTopic(data.chatId, data.threadId, {
        name: data.name,
      });
      await auth.admin
        .from("channels")
        .update({ name: data.name })
        .eq("community_id", auth.community.id)
        .eq("external_id", `${data.chatId}:${data.threadId}`);

      await recordAuditLog(auth.admin, {
        workspaceId: auth.community.workspace_id,
        actorId: auth.userId,
        actorType: "user",
        action: "telegram.topic.renamed",
        targetType: "community",
        targetId: auth.community.id,
        metadata: { chatId: data.chatId, threadId: data.threadId, name: data.name },
        ip,
      });
    } else if (data.action === "close") {
      await auth.bot.api.closeForumTopic(data.chatId, data.threadId);
      await recordAuditLog(auth.admin, {
        workspaceId: auth.community.workspace_id,
        actorId: auth.userId,
        actorType: "user",
        action: "telegram.topic.closed",
        targetType: "community",
        targetId: auth.community.id,
        metadata: { chatId: data.chatId, threadId: data.threadId },
        ip,
      });
    } else if (data.action === "reopen") {
      await auth.bot.api.reopenForumTopic(data.chatId, data.threadId);
      await recordAuditLog(auth.admin, {
        workspaceId: auth.community.workspace_id,
        actorId: auth.userId,
        actorType: "user",
        action: "telegram.topic.reopened",
        targetType: "community",
        targetId: auth.community.id,
        metadata: { chatId: data.chatId, threadId: data.threadId },
        ip,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: formatPlatformError("telegram", err) },
      { status: 422 }
    );
  }
}
