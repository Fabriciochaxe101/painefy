import { NextResponse } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { getOnboardingState } from "@/lib/workspaces/server";
import { ROUTES, sanitizeRedirectTo } from "@/lib/routes";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const safeNext = sanitizeRedirectTo(searchParams.get("next"), ROUTES.painel);

  if (!code) {
    return NextResponse.redirect(`${origin}${ROUTES.login}?error=codigo_ausente`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(`${origin}${ROUTES.login}?error=auth_falhou`);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    // Aceita convites pendentes vinculados ao e-mail do usuário
    if (user.email) {
      const admin = createAdminClient();
      const nowIso = new Date().toISOString();
      const { data: pendingInvites } = await admin
        .from("workspace_invites")
        .select("id, workspace_id, role")
        .ilike("email", user.email)
        .eq("status", "pending")
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`);

      if (pendingInvites && pendingInvites.length > 0) {
        for (const inv of pendingInvites) {
          await admin.from("workspace_members").upsert(
            {
              workspace_id: inv.workspace_id,
              user_id: user.id,
              role: inv.role,
            },
            { onConflict: "workspace_id,user_id" }
          );
          await admin
            .from("workspace_invites")
            .update({
              status: "accepted",
              accepted_at: new Date().toISOString(),
            })
            .eq("id", inv.id);
        }
      }
    }

    const onboarding = await getOnboardingState();
    if (onboarding.needsOnboarding) {
      return NextResponse.redirect(`${origin}${ROUTES.onboarding}`);
    }

    // Se usuário já concluiu onboarding e safeNext era /onboarding, envia ao painel
    if (safeNext === ROUTES.onboarding) {
      return NextResponse.redirect(`${origin}${ROUTES.painel}`);
    }
  }

  return NextResponse.redirect(`${origin}${safeNext}`);
}
