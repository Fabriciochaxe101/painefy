import { NextResponse } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { ACTIVE_WORKSPACE_COOKIE } from "@/lib/workspaces/server";
import { hashSecretSha256 } from "@/lib/security/crypto";

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!token || token.length < 16) {
    return NextResponse.json({ error: "Token inválido." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: invite } = await admin
    .from("workspace_invites")
    .select("id, workspace_id, email, role, status, expires_at")
    .eq("token_hash", hashSecretSha256(token))
    .maybeSingle();

  if (!invite) {
    return NextResponse.json(
      { error: "Convite não encontrado." },
      { status: 404 }
    );
  }

  if (invite.status !== "pending") {
    return NextResponse.json(
      { error: "Este convite já foi utilizado ou revogado." },
      { status: 400 }
    );
  }

  if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) {
    return NextResponse.json(
      { error: "Este convite expirou. Solicite um novo ao administrador." },
      { status: 410 }
    );
  }

  if (
    user.email &&
    invite.email &&
    user.email.toLowerCase() !== invite.email.toLowerCase()
  ) {
    return NextResponse.json(
      {
        error: `Este convite foi enviado para ${invite.email}. Entre com esse e-mail para aceitar.`,
      },
      { status: 403 }
    );
  }

  await admin.from("workspace_members").upsert(
    {
      workspace_id: invite.workspace_id,
      user_id: user.id,
      role: invite.role,
    },
    { onConflict: "workspace_id,user_id" }
  );

  await admin
    .from("workspace_invites")
    .update({ status: "accepted", accepted_at: new Date().toISOString() })
    .eq("id", invite.id);

  await recordAuditLog(admin, {
    workspaceId: invite.workspace_id,
    actorId: user.id,
    actorType: "user",
    action: "member.invite_accepted",
    targetType: "workspace_invite",
    targetId: invite.id,
    metadata: { role: invite.role, email: invite.email },
    ip: extractRequestIp(request),
  });

  const res = NextResponse.json({ ok: true, workspaceId: invite.workspace_id });
  res.cookies.set(ACTIVE_WORKSPACE_COOKIE, invite.workspace_id, {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });
  return res;
}
