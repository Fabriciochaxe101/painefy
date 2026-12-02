import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { BillingPlanClient } from "@/components/configuracoes/BillingPlanClient";

export const dynamic = "force-dynamic";

export default async function PlanoConfigPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) redirect(ROUTES.onboarding);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="heading-page text-text-primary">Plano e Faturas</h1>
        <p className="mt-2 text-base text-text-secondary">
          Acompanhe o consumo do workspace, gerencie sua assinatura e consulte faturas anteriores.
        </p>
      </div>

      <SettingsNav />

      <BillingPlanClient />
    </div>
  );
}
