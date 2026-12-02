import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { EmptyState } from "@/components/ui/EmptyState";
import { FlowsClient } from "@/components/fluxos/FlowsClient";

export const dynamic = "force-dynamic";

export default async function FluxosPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) redirect(ROUTES.onboarding);

  const canRead = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:read"
  );
  if (!canRead) {
    return (
      <EmptyState
        icon={<ShieldAlert className="h-6 w-6" />}
        title="Acesso restrito"
        description="Você não possui permissão para visualizar fluxos de conversa."
      />
    );
  }

  const [canManage, canTest] = await Promise.all([
    verifyWorkspacePermission(ctx.workspace.id, ctx.userId, "flows:manage"),
    verifyWorkspacePermission(ctx.workspace.id, ctx.userId, "flows:test"),
  ]);

  return (
    <FlowsClient
      canManage={Boolean(canManage)}
      canTest={Boolean(canTest)}
    />
  );
}
