import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { WebhooksClient } from "@/components/configuracoes/WebhooksClient";

export const dynamic = "force-dynamic";

export default async function WebhooksPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  return <WebhooksClient />;
}
