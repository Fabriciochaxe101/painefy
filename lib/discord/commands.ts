import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveDiscordBotForCommunity } from "@/lib/discord/bot-token";

const DISCORD_SLASH_REGEX = /^[a-z0-9_-]{1,32}$/;

export interface DiscordSlashSyncResult {
  ok: boolean;
  synced: number;
  registered: string[];
  skipped: Array<{ trigger: string; reason: string }>;
  error?: string;
}

/**
 * Sincroniza comandos ativos com prefixo `/` (e fluxos com gatilho `/comando`)
 * diretamente via Discord REST API como Guild Application Slash Commands.
 */
export async function syncDiscordGuildSlashCommandsRest(
  admin: SupabaseClient,
  communityId: string,
  expectedWorkspaceId?: string | null
): Promise<DiscordSlashSyncResult> {
  const resolved = await resolveDiscordBotForCommunity(
    admin,
    communityId,
    expectedWorkspaceId
  );

  if (!resolved.ok) {
    return {
      ok: false,
      synced: 0,
      registered: [],
      skipped: [],
      error: resolved.error,
    };
  }

  const [{ data: commands }, { data: flows }] = await Promise.all([
    admin
      .from("commands")
      .select("*")
      .eq("community_id", communityId)
      .eq("enabled", true)
      .in("platform_scope", ["all", "discord"])
      .order("created_at", { ascending: true }),
    admin
      .from("flows")
      .select("nome, gatilho")
      .eq("workspace_id", resolved.workspaceId)
      .eq("status", "ativo")
      .or(`community_id.eq.${communityId},community_id.is.null`),
  ]);

  const cmdMap = new Map<string, { name: string; description: string }>();
  const skipped: Array<{ trigger: string; reason: string }> = [];

  for (const row of commands ?? []) {
    const raw = String(row.trigger ?? "").trim();
    if (!raw.startsWith("/")) {
      skipped.push({
        trigger: raw,
        reason:
          "Gatilho em texto (ex.: '!comando') não vira Slash Command '/' no Discord — funciona por mensagem no chat quando o Worker está online.",
      });
      continue;
    }
    const name = raw.slice(1).toLowerCase();
    if (!DISCORD_SLASH_REGEX.test(name)) {
      skipped.push({
        trigger: raw,
        reason:
          "Slash Command Discord exige apenas letras minúsculas, números, '-' ou '_' (1 a 32 caracteres).",
      });
      continue;
    }
    if (!cmdMap.has(name)) {
      const customDesc =
        typeof (row as { description?: unknown }).description === "string"
          ? (row as { description: string }).description.trim()
          : "";
      cmdMap.set(name, {
        name,
        description: (customDesc || `Comando automático ${raw}`).slice(0, 100),
      });
    }
  }

  for (const fl of flows ?? []) {
    const g = (fl.gatilho ?? {}) as { tipo?: string; comando?: string };
    if (g.tipo === "comando" && typeof g.comando === "string") {
      const name = g.comando.replace(/^\/+/, "").trim().toLowerCase();
      if (DISCORD_SLASH_REGEX.test(name) && !cmdMap.has(name)) {
        cmdMap.set(name, {
          name,
          description: `Fluxo: ${String(fl.nome ?? name)}`.slice(0, 100),
        });
      }
    }
  }

  const payload = Array.from(cmdMap.values()).slice(0, 100);

  let applicationId = resolved.botApplicationId;
  if (!applicationId) {
    const meRes = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bot ${resolved.token}` },
      cache: "no-store",
    });
    if (!meRes.ok) {
      return {
        ok: false,
        synced: 0,
        registered: [],
        skipped,
        error: `Não foi possível identificar o bot Discord (HTTP ${meRes.status}).`,
      };
    }
    const me = (await meRes.json()) as { id?: string };
    applicationId = me.id ?? null;
  }

  if (!applicationId) {
    return {
      ok: false,
      synced: 0,
      registered: [],
      skipped,
      error: "Application ID do bot Discord não disponível.",
    };
  }

  const putRes = await fetch(
    `https://discord.com/api/v10/applications/${applicationId}/guilds/${resolved.externalId}/commands`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bot ${resolved.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
    }
  );

  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => "");
    return {
      ok: false,
      synced: 0,
      registered: [],
      skipped,
      error: `Falha ao registrar Slash Commands no Discord (HTTP ${putRes.status})${errText ? `: ${errText.slice(0, 160)}` : ""}`,
    };
  }

  return {
    ok: true,
    synced: payload.length,
    registered: payload.map((c) => `/${c.name}`),
    skipped,
  };
}
