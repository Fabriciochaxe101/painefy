import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiKey } from "@/lib/api/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { fetchDiscordGuildSnapshot } from "@/lib/server-builder/engine";
import { fetchTelegramChatSnapshot } from "@/lib/server-builder/telegram-engine";

const paramsSchema = z.object({ id: z.string().uuid() });

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiKey(request, ["messages:read"]);
  if (!auth.ok) return auth.response;

  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "community_id inválido." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: comm } = await admin
    .from("communities")
    .select("id, name, platform, external_id, bot_status")
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", auth.context.workspaceId)
    .maybeSingle();

  if (!comm) {
    return NextResponse.json(
      { error: "Comunidade não encontrada." },
      { status: 404 }
    );
  }

  try {
    if (comm.platform === "discord") {
      const { resolveDiscordBotForCommunity } = await import(
        "@/lib/discord/bot-token"
      );
      const resolvedBot = await resolveDiscordBotForCommunity(
        admin,
        comm.id,
        auth.context.workspaceId
      );
      if (!resolvedBot.ok) {
        return NextResponse.json(
          { error: resolvedBot.error, code: resolvedBot.code },
          { status: 422 }
        );
      }
      const structure = await fetchDiscordGuildSnapshot(
        comm.external_id,
        resolvedBot.token
      );
      return NextResponse.json({
        community_id: comm.id,
        platform: "discord",
        structure,
      });
    }

    if (comm.platform === "telegram") {
      const structure = await fetchTelegramChatSnapshot(
        admin,
        comm.id,
        comm.external_id
      );
      return NextResponse.json({
        community_id: comm.id,
        platform: "telegram",
        structure,
      });
    }

    return NextResponse.json(
      { error: "Plataforma não suportada." },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Falha ao inspecionar comunidade.",
      },
      { status: 502 }
    );
  }
}
