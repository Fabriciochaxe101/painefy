import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { TicketsClient } from "@/components/tickets/TicketsClient";

export const dynamic = "force-dynamic";

export default async function TicketsPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  return <TicketsClient />;
}
