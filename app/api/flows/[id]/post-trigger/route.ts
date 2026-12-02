import { NextResponse } from "next/server";
import { z } from "zod";
import { InlineKeyboard } from "grammy";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { getTelegramBotForCommunity } from "@/lib/adapters/telegram";
import { getTelegramStartUrlForFlow } from "@/lib/flows/telegram";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { resolveDiscordBotForCommunity } from "@/lib/discord/bot-token";

const paramsSchema = z.object({ id: z.string().uuid() });
const postTriggerSchema = z.object({
  communityId: z.string().uuid(),
  channelId: z.string().uuid(),
  mensagem: z.string().trim().min(1).max(1500),
  labelBotao: z.string().trim().min(1).max(80).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const canManage = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:test"
  );
  if (!canManage) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = postTriggerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const [{ data: flow }, { data: channel }] = await Promise.all([
    admin
      .from("flows")
      .select("id, nome, status, gatilho")
      .eq("id", parsedParams.data.id)
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle(),
    admin
      .from("channels")
      .select("id, external_id, community_id, communities!inner(id, workspace_id, platform, external_id)")
      .eq("id", parsed.data.channelId)
      .eq("community_id", parsed.data.communityId)
      .eq("communities.workspace_id", ctx.workspace.id)
      .maybeSingle(),
  ]);

  if (!flow || flow.status !== "ativo") {
    return NextResponse.json(
      { error: "O fluxo precisa estar ativo para publicar o botão." },
      { status: 400 }
    );
  }
  if (!channel) {
    return NextResponse.json({ error: "Canal não encontrado." }, { status: 404 });
  }

  const commRaw = channel.communities as
    | { id: string; platform: string; external_id: string }
    | Array<{ id: string; platform: string; external_id: string }>;
  const comm = Array.isArray(commRaw) ? commRaw[0] : commRaw;

  const btnLabel =
    parsed.data.labelBotao ||
    ((flow.gatilho as { label_botao?: string })?.label_botao ??
      "Iniciar atendimento");

  if (comm.platform === "discord") {
    const resolvedBot = await resolveDiscordBotForCommunity(
      admin,
      comm.id,
      ctx.workspace.id
    );
    if (!resolvedBot.ok) {
      return NextResponse.json(
        { error: resolvedBot.error, code: resolvedBot.code },
        { status: 422 }
      );
    }
    const botToken = resolvedBot.token;

    const res = await fetch(
      `https://discord.com/api/v10/channels/${channel.external_id}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          content: parsed.data.mensagem,
          components: [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 1,
                  label: btnLabel.slice(0, 80),
                  custom_id: `flow_start:${flow.id}`,
                },
              ],
            },
          ],
        }),
      }
    );

    if (!res.ok) {
      return NextResponse.json(
        { error: "Discord recusou o envio da mensagem no canal." },
        { status: 502 }
      );
    }
  } else if (comm.platform === "telegram") {
    const startUrl = await getTelegramStartUrlForFlow(admin, comm.id, flow.id);
    if (!startUrl) {
      return NextResponse.json(
        { error: "Não foi possível obter o @username do bot no Telegram." },
        { status: 502 }
      );
    }
    const bot = await getTelegramBotForCommunity(admin, comm.id);
    const [chatId, rawThread] = channel.external_id.split(":");
    await bot.api.sendMessage(chatId, parsed.data.mensagem, {
      ...(rawThread && /^\d+$/.test(rawThread)
        ? { message_thread_id: Number(rawThread) }
        : {}),
      reply_markup: new InlineKeyboard().url(btnLabel.slice(0, 64), startUrl),
    });
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "flow.trigger_posted",
    targetType: "flow",
    targetId: flow.id,
    metadata: { community_id: comm.id, channel_id: channel.id },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}
