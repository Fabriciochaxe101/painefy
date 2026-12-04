import { redirect, notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import type { Community } from "@/lib/types/database";
import { DiscordPermissionsClient } from "@/components/comunidades/DiscordPermissionsClient";
import { TelegramPermissionsClient } from "@/components/comunidades/TelegramPermissionsClient";

export const dynamic = "force-dynamic";

export default async function DiscordPermissionsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  const { id } = await params;
  const admin = createAdminClient();
  const { data: community } = await admin
    .from("communities")
    .select("*")
    .eq("id", id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!community) {
    notFound();
  }

  if (community.platform === "telegram") {
    return <TelegramPermissionsClient community={community as Community} />;
  }

  if (community.platform !== "discord") {
    redirect(ROUTES.comunidades);
  }

  return <DiscordPermissionsClient community={community as Community} />;
}
