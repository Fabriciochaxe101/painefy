import { NextResponse } from "next/server";
import { z } from "zod";
import type { ChatPermissions } from "grammy/types";
import { authorizeTelegramPermissionsRequest } from "@/lib/telegram/community-access";
import {
  parseTelegramChannelRef,
  syncTelegramBotCommands,
} from "@/lib/adapters/telegram";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { formatPlatformError } from "@/lib/security/errors";

const paramsSchema = z.object({ id: z.string().uuid() });
const chatIdSchema = z.string().regex(/^-\d{5,25}$/, "ID do grupo/canal Telegram inválido.");

const chatActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set_title"),
    chatId: chatIdSchema,
    title: z.string().trim().min(1, "Informe o título.").max(128),
  }),
  z.object({
    action: z.literal("set_description"),
    chatId: chatIdSchema,
    description: z.string().trim().max(255),
  }),
  z.object({
    action: z.literal("set_permissions"),
    chatId: chatIdSchema,
    permissions: z.object({
      can_send_messages: z.boolean(),
      can_send_photos: z.boolean(),
      can_send_videos: z.boolean(),
      can_send_documents: z.boolean(),
      can_send_audios: z.boolean(),
      can_send_polls: z.boolean(),
      can_add_web_page_previews: z.boolean(),
      can_invite_users: z.boolean(),
      can_pin_messages: z.boolean(),
      can_change_info: z.boolean(),
      can_manage_topics: z.boolean(),
    }),
  }),
  z.object({
    action: z.literal("sync_commands"),
  }),
]);

async function assertChatBelongsToCommunity(
  admin: Parameters<typeof syncTelegramBotCommands>[0],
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

  const parsed = chatActionSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const ip = extractRequestIp(request);

  try {
    if (data.action === "sync_commands") {
      await syncTelegramBotCommands(auth.admin, auth.community.id);
      await recordAuditLog(auth.admin, {
        workspaceId: auth.community.workspace_id,
        actorId: auth.userId,
        actorType: "user",
        action: "telegram.commands.synced",
        targetType: "community",
        targetId: auth.community.id,
        ip,
      });
      return NextResponse.json({ ok: true });
    }

    const ownsChat = await assertChatBelongsToCommunity(
      auth.admin,
      auth.community.id,
      auth.community.external_id,
      data.chatId
    );
    if (!ownsChat) {
      return NextResponse.json(
        { error: "Grupo/canal não pertence a esta comunidade." },
        { status: 403 }
      );
    }

    if (data.action === "set_title") {
      await auth.bot.api.setChatTitle(data.chatId, data.title);
      await auth.admin
        .from("channels")
        .update({ name: data.title })
        .eq("community_id", auth.community.id)
        .eq("external_id", data.chatId);

      await recordAuditLog(auth.admin, {
        workspaceId: auth.community.workspace_id,
        actorId: auth.userId,
        actorType: "user",
        action: "telegram.chat.set_title",
        targetType: "community",
        targetId: auth.community.id,
        metadata: { chatId: data.chatId, title: data.title },
        ip,
      });
      return NextResponse.json({ ok: true });
    }

    if (data.action === "set_description") {
      await auth.bot.api.setChatDescription(data.chatId, data.description);
      await recordAuditLog(auth.admin, {
        workspaceId: auth.community.workspace_id,
        actorId: auth.userId,
        actorType: "user",
        action: "telegram.chat.set_description",
        targetType: "community",
        targetId: auth.community.id,
        metadata: { chatId: data.chatId },
        ip,
      });
      return NextResponse.json({ ok: true });
    }

    if (data.action === "set_permissions") {
      const p = data.permissions;
      const chatPerms: ChatPermissions = {
        can_send_messages: p.can_send_messages,
        can_send_photos: p.can_send_photos,
        can_send_videos: p.can_send_videos,
        can_send_documents: p.can_send_documents,
        can_send_audios: p.can_send_audios,
        can_send_polls: p.can_send_polls,
        can_add_web_page_previews: p.can_add_web_page_previews,
        can_invite_users: p.can_invite_users,
        can_pin_messages: p.can_pin_messages,
        can_change_info: p.can_change_info,
        can_manage_topics: p.can_manage_topics,
      };
      await auth.bot.api.setChatPermissions(data.chatId, chatPerms);

      await recordAuditLog(auth.admin, {
        workspaceId: auth.community.workspace_id,
        actorId: auth.userId,
        actorType: "user",
        action: "telegram.chat.set_permissions",
        targetType: "community",
        targetId: auth.community.id,
        metadata: { chatId: data.chatId, permissions: p },
        ip,
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Ação desconhecida." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: formatPlatformError("telegram", err) },
      { status: 422 }
    );
  }
}
