import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { DevelopersClient } from "@/components/configuracoes/DevelopersClient";

export const dynamic = "force-dynamic";

export default async function DesenvolvedoresPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  return <DevelopersClient />;
}
