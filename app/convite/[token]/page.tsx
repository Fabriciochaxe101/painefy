import { redirect } from "next/navigation";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { BRAND } from "@/lib/brand";
import { ROUTES } from "@/lib/routes";
import { ROLE_LABELS, normalizeRole } from "@/lib/permissions";
import { PainefyLogo } from "@/components/ui/Logo";
import { InviteAcceptClient } from "@/components/configuracoes/InviteAcceptClient";
import { hashSecretSha256 } from "@/lib/security/crypto";

export const dynamic = "force-dynamic";

export default async function ConvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(
      `${ROUTES.login}?redirectTo=${encodeURIComponent(ROUTES.convite(token))}`
    );
  }

  const admin = createAdminClient();
  const { data: invite } = await admin
    .from("workspace_invites")
    .select("id, workspace_id, email, role, status, expires_at, workspaces(name)")
    .eq("token_hash", hashSecretSha256(token))
    .maybeSingle();

  const expired = Boolean(
    invite?.expires_at && new Date(invite.expires_at).getTime() < Date.now()
  );
  const wsRaw = invite?.workspaces as
    | { name?: string }
    | Array<{ name?: string }>
    | null
    | undefined;
  const workspaceName = Array.isArray(wsRaw)
    ? wsRaw[0]?.name
    : wsRaw?.name;

  return (
    <div className="flex min-h-dvh items-center justify-center bg-surface px-4 py-12">
      <div className="w-full max-w-md rounded-3xl border border-border-default bg-primary p-8">
        <div className="flex items-center gap-2.5">
          <PainefyLogo size="sm" />
          <span className="text-base font-semibold text-text-primary">
            {BRAND.name}
          </span>
        </div>

        {!invite || invite.status !== "pending" || expired ? (
          <div className="mt-6 space-y-3">
            <h1 className="text-2xl font-light text-text-primary">
              Convite indisponível
            </h1>
            <p className="text-sm text-text-secondary">
              {!invite
                ? "Este link de convite não foi encontrado."
                : expired
                  ? "Este convite expirou. Peça um novo ao administrador do workspace."
                  : "Este convite já foi aceito ou cancelado."}
            </p>
          </div>
        ) : (
          <InviteAcceptClient
            token={token}
            workspaceName={workspaceName ?? "Workspace"}
            roleLabel={ROLE_LABELS[normalizeRole(invite.role)]}
            inviteEmail={invite.email}
            currentEmail={user.email ?? ""}
          />
        )}
      </div>
    </div>
  );
}
