import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { CommandsClient } from "@/components/comandos/CommandsClient";

export const dynamic = "force-dynamic";

export default async function ComandosPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  return <CommandsClient />;
}
