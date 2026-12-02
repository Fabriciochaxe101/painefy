import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { TeamClient } from "@/components/configuracoes/TeamClient";

export const dynamic = "force-dynamic";

export default async function EquipePage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) redirect(ROUTES.onboarding);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="heading-page text-text-primary">Equipe e Permissões</h1>
        <p className="mt-2 text-base text-text-secondary">
          Controle papéis (Owner, Admin, Moderador, Atendente e Leitor), convites e posse do workspace.
        </p>
      </div>

      <SettingsNav />

      <TeamClient workspaceId={ctx.workspace.id} />
    </div>
  );
}
