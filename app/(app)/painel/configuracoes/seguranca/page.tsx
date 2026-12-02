import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { getWorkspaceSubscriptionSummary } from "@/lib/billing/saas";
import { ROUTES } from "@/lib/routes";
import { SettingsNav } from "@/components/configuracoes/SettingsNav";
import { SecurityClient } from "@/components/configuracoes/SecurityClient";

export const dynamic = "force-dynamic";

export default async function SegurancaPage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) redirect(ROUTES.onboarding);

  const admin = createAdminClient();
  const sub = await getWorkspaceSubscriptionSummary(admin, ctx.workspace.id);
  const isPaid = sub.effectivePlan.id !== "free";
  const isAdminOrOwner = ctx.role === "owner" || ctx.role === "admin";

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="heading-page text-text-primary">Segurança e 2FA</h1>
        <p className="mt-2 text-base text-text-secondary">
          Configure autenticação em duas etapas (TOTP) e gerencie sessões ativas da sua conta.
        </p>
      </div>

      <SettingsNav />

      <SecurityClient
        requireTwoFactor={isPaid && isAdminOrOwner}
        userEmail={ctx.userEmail ?? ""}
      />
    </div>
  );
}
