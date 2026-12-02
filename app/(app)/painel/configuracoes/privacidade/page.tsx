import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { PrivacySettingsClient } from "@/components/configuracoes/PrivacySettingsClient";

export const dynamic = "force-dynamic";

export default async function PrivacidadeConfigPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) redirect(ROUTES.onboarding);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="heading-page text-text-primary">Privacidade, Retenção e LGPD</h1>
        <p className="mt-2 text-base text-text-secondary">
          Configure o prazo de retenção de histórico, habilite IA por comunidade e atenda solicitações de titulares.
        </p>
      </div>

      <SettingsNav />

      <PrivacySettingsClient />
    </div>
  );
}
