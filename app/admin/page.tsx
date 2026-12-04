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
      <header className="sticky top-0 z-30 border-b border-border-default bg-primary/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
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

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-light tracking-tight">
              Central Super Admin ({appAdmin.role})
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Visão global do site: workspaces, financeiro SaaS, saúde dos bots/workers, filas, erros e LGPD.
            </p>
          </div>
        </div>

        <div className="mt-6">
          <AdminDashboardClient adminRole={appAdmin.role} />
        </div>
      </main>
    </div>
  );
}
