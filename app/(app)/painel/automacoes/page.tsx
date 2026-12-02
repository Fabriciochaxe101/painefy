import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { AutomationsClient } from "@/components/automacoes/AutomationsClient";

export const dynamic = "force-dynamic";

export default async function AutomacoesPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  return <AutomationsClient />;
}
