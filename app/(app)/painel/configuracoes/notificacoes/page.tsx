import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { NotificationsPrefsClient } from "@/components/configuracoes/NotificationsPrefsClient";

export const dynamic = "force-dynamic";

export default async function NotificacoesConfigPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) redirect(ROUTES.onboarding);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="heading-page text-text-primary">Notificações</h1>
        <p className="mt-2 text-base text-text-secondary">
          Escolha quais alertas operacionais e de cobrança deseja receber no painel e por e-mail.
        </p>
      </div>

      <SettingsNav />

      <NotificationsPrefsClient />
    </div>
  );
}
