import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { resolveDiscordBotForCommunity } from "@/lib/discord/bot-token";

const buttonPanelSchema = z.object({
  communityId: z.string().uuid(),
  channelId: z.string().uuid(),
  kind: z.enum(["verify", "ticket"]),
  roleId: z.string().trim().optional(),
  messageText: z.string().trim().min(1).max(1000),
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

  const parsed = buttonPanelSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: channel } = await admin
    .from("channels")
    .select("external_id, communities!inner(workspace_id, platform)")
    .eq("id", parsed.data.channelId)
    .eq("community_id", parsed.data.communityId)
    .eq("communities.workspace_id", ctx.workspace.id)
    .eq("communities.platform", "discord")
    .maybeSingle();

  if (!channel) {
    return NextResponse.json(
      { error: "Canal do Discord não encontrado." },
      { status: 404 }
    );
  }

  const resolvedBot = await resolveDiscordBotForCommunity(
    admin,
    parsed.data.communityId,
    ctx.workspace.id
  );
  if (!resolvedBot.ok) {
    return NextResponse.json(
      { error: resolvedBot.error, code: resolvedBot.code },
      { status: 422 }
    );
  }
  const botToken = resolvedBot.token;

  const customId =
    parsed.data.kind === "verify"
      ? `verify_role:${parsed.data.roleId ?? ""}`
      : "open_ticket";
  const label =
    parsed.data.kind === "verify" ? "Verificar agora" : "Abrir ticket";

  const res = await fetch(
    `https://discord.com/api/v10/channels/${channel.external_id}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        content: parsed.data.messageText,
        components: [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 1,
                label,
                custom_id: customId,
              },
            ],
          },
        ],
      }),
    }
  );

  if (!res.ok) {
    return NextResponse.json(
      { error: `Erro ao enviar botão no Discord (HTTP ${res.status}).` },
      { status: 422 }
    );
  }

  return NextResponse.json({ ok: true }, { status: 201 });
}
