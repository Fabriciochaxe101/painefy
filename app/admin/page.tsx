import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { BRAND } from "@/lib/brand";
import { ROUTES } from "@/lib/routes";
import { PainefyLogo } from "@/components/ui/Logo";
import { AdminDashboardClient } from "@/components/admin/AdminDashboardClient";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`${ROUTES.login}?redirectTo=${encodeURIComponent(ROUTES.admin)}`);
  }

  // Checagem estrita por role na tabela app_admins (nunca por e-mail digitado no código)
  const admin = createAdminClient();
  const { data: appAdmin } = await admin
    .from("app_admins")
    .select("role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!appAdmin) {
    notFound();
  }

  return (
    <div className="min-h-dvh bg-surface text-text-primary">
      <header className="border-b border-border-default bg-primary">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <PainefyLogo size="sm" />
            <span className="text-base font-semibold">
              {BRAND.name} • Admin Interno
            </span>
          </div>
          <Link
            href={ROUTES.painel}
            className="text-sm font-medium text-accent hover:underline"
          >
            Voltar ao painel →
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <h1 className="text-3xl font-light tracking-tight">
          Operação e Workspaces ({appAdmin.role})
        </h1>
        <p className="mt-2 text-sm text-text-secondary">
          Monitoramento interno de clientes, saúde das integrações, logs persistentes de erro e inspeção auditada somente leitura.
        </p>

        <div className="mt-8">
          <AdminDashboardClient />
        </div>
      </main>
    </div>
  );
}
