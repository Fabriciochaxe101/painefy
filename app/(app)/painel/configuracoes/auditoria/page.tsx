import { redirect } from "next/navigation";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { AuditClient } from "@/components/configuracoes/AuditClient";

export const dynamic = "force-dynamic";

export default async function AuditoriaPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) redirect(ROUTES.onboarding);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="heading-page text-text-primary">Logs de Auditoria</h1>
        <p className="mt-2 text-base text-text-secondary">
          Trilha imutável de moderação, permissões, chaves de API, webhooks, planos e LGPD.
        </p>
      </div>

      <SettingsNav />

      <AuditClient />
    </div>
  );
}
