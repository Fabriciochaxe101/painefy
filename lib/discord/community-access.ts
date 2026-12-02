import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyWorkspaceRole } from "@/lib/workspaces/server";
import { resolveDiscordBotTokenForCommunity } from "@/lib/discord/bot-token";
import type { Community, WorkspaceRole } from "@/lib/types/database";

export type AuthorizedDiscordAccess =
  | {
      ok: true;
      admin: SupabaseClient;
      userId: string;
      community: Community;
      role: WorkspaceRole;
      botToken: string;
      botMode: "official" | "custom";
    }
  | {
      ok: false;
      response: NextResponse;
    };

export async function authorizeDiscordPermissionsRequest(
  communityId: string,
  minRole: WorkspaceRole = "admin"
): Promise<AuthorizedDiscordAccess> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Não autenticado." }, { status: 401 }),
    };
  }

  const admin = createAdminClient();
  const { data: community } = await admin
    .from("communities")
    .select("*")
    .eq("id", communityId)
    .maybeSingle();

  if (!community) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Comunidade não encontrada." },
        { status: 404 }
      ),
    };
  }

  if (community.platform !== "discord") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Gerenciador de permissões disponível apenas para servidores Discord." },
        { status: 400 }
      ),
    };
  }

  const role = await verifyWorkspaceRole(
    community.workspace_id,
    user.id,
    minRole
  );
  if (!role) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Sem permissão para gerenciar permissões deste servidor." },
        { status: 403 }
      ),
    };
  }

  const resolved = await resolveDiscordBotTokenForCommunity(admin, community.id);
  if (!resolved) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            "Nenhum token de bot Discord configurado (conecte um bot próprio ou configure DISCORD_BOT_TOKEN).",
        },
        { status: 400 }
      ),
    };
  }

  return {
    ok: true,
    admin,
    userId: user.id,
    community: community as Community,
    role,
    botToken: resolved.token,
    botMode: resolved.mode,
  };
}
