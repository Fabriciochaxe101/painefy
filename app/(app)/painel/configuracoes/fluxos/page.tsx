import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { EmptyState } from "@/components/ui/EmptyState";
import { FlowsSettingsClient } from "@/components/configuracoes/FlowsSettingsClient";

export const dynamic = "force-dynamic";

export default async function ConfiguracoesFluxosPage() {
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
        description="Você não possui permissão para acessar as configurações de fluxos."
      />
    );
  }

  const canManage = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:manage"
  );

  return <FlowsSettingsClient canManage={Boolean(canManage)} />;
}
