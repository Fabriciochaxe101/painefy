import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { EmptyState } from "@/components/ui/EmptyState";
import { ServerBuilderClient } from "@/components/servidor/ServerBuilderClient";

export const dynamic = "force-dynamic";

export default async function ServidorPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) redirect(ROUTES.onboarding);

  const canPlan = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "serverbuilder:plan"
  );
  if (!canPlan) {
    return (
      <EmptyState
        icon={<ShieldAlert className="h-6 w-6" />}
        title="Acesso restrito"
        description="Somente proprietários e administradores podem planejar e montar servidores."
      />
    );
  }

  const canApply = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "serverbuilder:apply"
  );

  return (
    <ServerBuilderClient
      workspaceId={ctx.workspace.id}
      canApply={Boolean(canApply)}
    />
  );
}
