import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { resolveDiscordBotForCommunity } from "@/lib/discord/bot-token";

const automodSchema = z.object({
  communityId: z.string().uuid(),
  name: z.string().trim().min(2).max(100),
  mode: z.enum(["keywords", "spam"]),
  keywords: z.array(z.string().trim().min(1)).optional().default([]),
});

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = automodSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: comm } = await admin
    .from("communities")
    .select("id, external_id, platform")
    .eq("id", parsed.data.communityId)
    .eq("workspace_id", ctx.workspace.id)
    .eq("platform", "discord")
    .maybeSingle();

  if (!comm) {
    return NextResponse.json(
      { error: "Servidor Discord não encontrado." },
      { status: 404 }
    );
  }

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

  const body =
    parsed.data.mode === "keywords"
      ? {
          name: parsed.data.name,
          event_type: 1, // MESSAGE_SEND
          trigger_type: 1, // KEYWORD
          trigger_metadata: { keyword_filter: parsed.data.keywords },
          actions: [{ type: 1 }], // BLOCK_MESSAGE
          enabled: true,
        }
      : {
          name: parsed.data.name,
          event_type: 1,
          trigger_type: 3, // SPAM
          trigger_metadata: {},
          actions: [{ type: 1 }],
          enabled: true,
        };

  const res = await fetch(
    `https://discord.com/api/v10/guilds/${comm.external_id}/auto-moderation/rules`,
    {
      method: "POST",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }
  );

  if (!res.ok) {
    return NextResponse.json(
      {
        error: `Discord retornou HTTP ${res.status}. Confirme que o bot tem permissão Manage Server.`,
      },
      { status: 422 }
    );
  }

  const rule = await res.json();
  return NextResponse.json({ rule }, { status: 201 });
}
