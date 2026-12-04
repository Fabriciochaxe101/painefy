import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Bot } from "grammy";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyWorkspaceRole } from "@/lib/workspaces/server";
import { getTelegramBotForCommunity } from "@/lib/adapters/telegram";
import type { Community, WorkspaceRole } from "@/lib/types/database";

export type AuthorizedTelegramAccess =
  | {
      ok: true;
      admin: SupabaseClient;
      userId: string;
      community: Community;
      role: WorkspaceRole;
      bot: Bot;
    }
  | {
      ok: false;
      response: NextResponse;
    };

/**
 * Autentica a requisição e garante acesso RBAC do usuário para gerenciar
 * permissões, grupo, tópicos e comandos de uma comunidade Telegram.
 */
export async function authorizeTelegramPermissionsRequest(
  communityId: string,
  minRole: WorkspaceRole = "admin"
): Promise<AuthorizedTelegramAccess> {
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

  if (community.platform !== "telegram") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Esta rota é exclusiva para comunidades Telegram." },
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
        { error: "Sem permissão para gerenciar configurações deste bot Telegram." },
        { status: 403 }
      ),
    };
  }

  let bot: Bot;
  try {
    bot = await getTelegramBotForCommunity(admin, community.id);
  } catch (err) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Token do bot Telegram não encontrado.",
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
    bot,
  };
}
