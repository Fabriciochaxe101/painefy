import { redirect } from "next/navigation";
import { getOnboardingState } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { OnboardingClient } from "@/components/onboarding/OnboardingClient";

export const dynamic = "force-dynamic";

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ passo?: string; conectado?: string; erro?: string }>;
}) {
  const state = await getOnboardingState();

  if (!state.authenticated) {
    redirect(ROUTES.login);
  }

  // Quem já tem workspace e (ao menos 1 comunidade ou onboarding concluído)
  // nunca volta para o onboarding.
  if (!state.needsOnboarding) {
    redirect(ROUTES.comunidades);
  }

  const sp = await searchParams;
  let urlFeedback: { type: "success" | "error"; message: string } | null = null;
  if (sp.conectado === "discord") {
    urlFeedback = {
      type: "success",
      message: "Servidor do Discord conectado com sucesso!",
    };
  } else if (sp.erro === "discord_cancelado") {
    urlFeedback = {
      type: "error",
      message: "Convite do Discord cancelado. Você pode tentar novamente quando quiser.",
    };
  } else if (sp.erro) {
    urlFeedback = {
      type: "error",
      message: "Não foi possível concluir a conexão com o Discord.",
    };
  }

  return (
    <OnboardingClient
      initialWorkspace={state.workspace}
      initialCommunities={state.communities}
      urlFeedback={urlFeedback}
    />
  );
}
