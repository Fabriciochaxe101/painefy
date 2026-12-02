import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { ApprovalsClient } from "@/components/aprovacoes/ApprovalsClient";

export const dynamic = "force-dynamic";

export default async function AprovacoesPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  return <ApprovalsClient />;
}
