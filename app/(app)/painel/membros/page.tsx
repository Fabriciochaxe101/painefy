import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { MembersClient } from "@/components/membros/MembersClient";

export const dynamic = "force-dynamic";

export default async function MembrosPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  const sp = await searchParams;

  return <MembersClient initialQuery={sp.q ?? ""} />;
}
