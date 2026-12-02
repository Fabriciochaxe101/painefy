import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { BotMonitoringClient } from "@/components/comunidades/BotMonitoringClient";

export const dynamic = "force-dynamic";

export default async function BotMonitoringPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  return <BotMonitoringClient />;
}
