import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret } from "../security/crypto.ts";

export interface ResolvedDiscordBotToken {
  token: string;
  mode: "official" | "custom";
}

export type ResolveDiscordBotResult =
  | {
      ok: true;
      token: string;
      mode: "official" | "custom";
      workspaceId: string;
      externalId: string;
      botApplicationId: string | null;
      botUsername: string | null;
      communityName: string;
    }
  | {
      ok: false;
      mode: "official" | "custom";
      code:
        | "community_not_found"
        | "not_discord"
        | "workspace_mismatch"
        | "custom_bot_token_missing"
        | "custom_bot_decrypt_failed"
        | "official_token_missing";
      error: string;
    };

/**
 * Resolve estritamente o token do bot Discord de uma comunidade:
 * - Respeita `communities.discord_bot_mode` ('official' | 'custom').
 * - NUNCA faz fallback silencioso para `DISCORD_BOT_TOKEN` quando o cliente escolheu 'custom'.
 * - Valida isolamento de workspace quando `expectedWorkspaceId` é informado.
 * - Nunca retorna nem registra tokens em claro fora do contexto de execução no servidor.
 */
export async function resolveDiscordBotForCommunity(
  admin: SupabaseClient,
  communityId: string,
  expectedWorkspaceId?: string | null
): Promise<ResolveDiscordBotResult> {
  const { data: community } = await admin
    .from("communities")
    .select(
      "id, workspace_id, platform, external_id, name, discord_bot_mode, bot_application_id, bot_username"
    )
    .eq("id", communityId)
    .maybeSingle();

  if (!community) {
    return {
      ok: false,
      mode: "official",
      code: "community_not_found",
      error: "Comunidade Discord não encontrada.",
    };
  }

  if (community.platform !== "discord") {
    return {
      ok: false,
      mode: "official",
      code: "not_discord",
      error: "Esta comunidade não pertence ao Discord.",
    };
  }

  if (
    expectedWorkspaceId &&
    community.workspace_id !== expectedWorkspaceId
  ) {
    return {
      ok: false,
      mode: "official",
      code: "workspace_mismatch",
      error: "Acesso negado: esta comunidade pertence a outro workspace.",
    };
  }

  const configuredMode =
    community.discord_bot_mode === "custom" ? "custom" : "official";

  const { data: secretRow } = await admin
    .from("community_secrets")
    .select("encrypted_bot_token")
    .eq("community_id", communityId)
    .maybeSingle();

  if (configuredMode === "custom") {
    if (!secretRow?.encrypted_bot_token) {
      return {
        ok: false,
        mode: "custom",
        code: "custom_bot_token_missing",
        error:
          "Bot próprio selecionado, mas nenhum token cifrado está salvo. Reconecte o token em Comunidades.",
      };
    }

    try {
      const decrypted = decryptSecret(secretRow.encrypted_bot_token).trim();
      if (!decrypted) {
        return {
          ok: false,
          mode: "custom",
          code: "custom_bot_token_missing",
          error:
            "O token do bot próprio está vazio. Informe um token válido em Comunidades.",
        };
      }
      return {
        ok: true,
        token: decrypted,
        mode: "custom",
        workspaceId: community.workspace_id,
        externalId: community.external_id,
        botApplicationId: community.bot_application_id ?? null,
        botUsername: community.bot_username ?? null,
        communityName: community.name,
      };
    } catch {
      return {
        ok: false,
        mode: "custom",
        code: "custom_bot_decrypt_failed",
        error:
          "Não foi possível descriptografar o token do bot próprio. Atualize o token em Comunidades ou verifique BOT_TOKENS_ENCRYPTION_KEY.",
      };
    }
  }

  const official = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!official) {
    return {
      ok: false,
      mode: "official",
      code: "official_token_missing",
      error:
        "Token do bot oficial (DISCORD_BOT_TOKEN) não configurado no servidor.",
    };
  }

  return {
    ok: true,
    token: official,
    mode: "official",
    workspaceId: community.workspace_id,
    externalId: community.external_id,
    botApplicationId: community.bot_application_id ?? null,
    botUsername: community.bot_username ?? null,
    communityName: community.name,
  };
}

/**
 * Helper simplificado compatível com chamadores existentes, preservando a regra de
 * nunca cair silenciosamente para o bot oficial se a comunidade estiver em modo 'custom'.
 */
export async function resolveDiscordBotTokenForCommunity(
  admin: SupabaseClient,
  communityId: string,
  expectedWorkspaceId?: string | null
): Promise<ResolvedDiscordBotToken | null> {
  const res = await resolveDiscordBotForCommunity(
    admin,
    communityId,
    expectedWorkspaceId
  );
  if (!res.ok) return null;
  return { token: res.token, mode: res.mode };
}

/**
 * Salva de forma cifrada (AES-256-GCM) o token de bot próprio Discord em `community_secrets`.
 */
export async function saveCustomDiscordBotToken(
  admin: SupabaseClient,
  communityId: string,
  plainBotToken: string
): Promise<void> {
  const encrypted = encryptSecret(plainBotToken.trim());
  const { error } = await admin.from("community_secrets").upsert(
    {
      community_id: communityId,
      encrypted_bot_token: encrypted,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "community_id" }
  );

  if (error) {
    throw new Error(`Falha ao gravar token cifrado do bot: ${error.message}`);
  }
}
