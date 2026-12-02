import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { AiClient } from "@/components/configuracoes/AiClient";

export const dynamic = "force-dynamic";

export default async function ConfiguracoesIaPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  return <AiClient />;
}
