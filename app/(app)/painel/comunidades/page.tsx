import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { inspectTelegramCommunityHealth } from "@/lib/adapters/telegram";
import { checkDiscordBotHealthRest } from "@/lib/adapters/discord-health";
import { ROUTES } from "@/lib/routes";
import { CommunitiesClient } from "@/components/comunidades/CommunitiesClient";
import type { Community } from "@/lib/types/database";

export const dynamic = "force-dynamic";

export default async function ComunidadesPage({
  searchParams,
}: {
  searchParams: Promise<{ conectado?: string; erro?: string }>;
}) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  const sp = await searchParams;
  let urlFeedback: { type: "success" | "error"; message: string } | null = null;
  if (sp.conectado === "discord") {
    urlFeedback = {
      type: "success",
      message: "Servidor do Discord conectado!",
    };
  } else if (sp.erro === "discord_cancelado") {
    urlFeedback = {
      type: "error",
      message:
        "Convite do Discord cancelado. Quando quiser tentar novamente, clique em Adicionar comunidade.",
    };
  } else if (sp.erro === "limite_plano") {
    urlFeedback = {
      type: "error",
      message: "Limite de comunidades do plano atual atingido.",
    };
  } else if (sp.erro === "servidor_em_outro_workspace") {
    urlFeedback = {
      type: "error",
      message: "Este servidor do Discord já está vinculado a outro workspace.",
    };
  } else if (sp.erro) {
    urlFeedback = {
      type: "error",
      message: "Não foi possível concluir a conexão com o Discord.",
    };
  }

  const admin = createAdminClient();
  const { data: communities } = await admin
    .from("communities")
    .select("*")
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: true });

  const commList = (communities ?? []) as Community[];
  const staleThreshold = Date.now() - 5 * 60 * 1000;
  const { resolveDiscordBotTokenForCommunity } = await import(
    "@/lib/discord/bot-token"
  );

  const enriched = await Promise.all(
    commList.map(async (c) => {
      let current = c;
      const lastCheckedMs = c.last_health_check_at
        ? new Date(c.last_health_check_at).getTime()
        : 0;

      if (lastCheckedMs < staleThreshold) {
        try {
          if (c.platform === "telegram") {
            const tg = await inspectTelegramCommunityHealth(admin, c.id);
            current = {
              ...c,
              bot_status: tg.bot_status,
              health_issues: tg.health_issues,
            };
          } else if (c.platform === "discord") {
            const resolved = await resolveDiscordBotTokenForCommunity(
              admin,
              c.id,
              ctx.workspace.id
            );
            const discordToken = resolved?.token;
            if (discordToken) {
              const issues = await checkDiscordBotHealthRest(
                c.external_id,
                discordToken,
                admin,
                c.id
              );
              await admin
                .from("communities")
                .update({
                  health_issues: issues,
                  last_health_check_at: new Date().toISOString(),
                })
                .eq("id", c.id);
              current = { ...c, health_issues: issues };
            }
          }
        } catch {
          // Mantém último estado salvo se a checagem falhar
        }
      }

      const { count } = await admin
        .from("channels")
        .select("id", { count: "exact", head: true })
        .eq("community_id", c.id);
      return { ...current, channelCount: count ?? 0 };
    })
  );

  return (
    <CommunitiesClient
      workspaceId={ctx.workspace.id}
      initialCommunities={enriched}
      urlFeedback={urlFeedback}
    />
  );
}
