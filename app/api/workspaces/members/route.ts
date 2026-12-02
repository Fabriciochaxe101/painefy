import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { enforcePlanQuota } from "@/lib/billing/saas";
import { sendTransactionalEmail } from "@/lib/email/resend";
import { ROUTES } from "@/lib/routes";
import { hashSecretSha256 } from "@/lib/security/crypto";

const INVITABLE_ROLES = ["admin", "moderator", "attendant", "viewer"] as const;

const inviteSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  email: z.string().trim().email("Informe um e-mail válido.").toLowerCase(),
  role: z.enum(INVITABLE_ROLES).default("moderator"),
});

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("change_role"),
    workspaceId: z.string().uuid(),
    userId: z.string().uuid(),
    role: z.enum(INVITABLE_ROLES),
  }),
  z.object({
    action: z.literal("transfer_ownership"),
    workspaceId: z.string().uuid(),
    targetUserId: z.string().uuid(),
  }),
]);

const removeSchema = z.object({
  workspaceId: z.string().uuid(),
  userId: z.string().uuid().optional(),
  inviteId: z.string().uuid().optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const [{ data: members }, { data: invites }] = await Promise.all([
    admin
      .from("workspace_members")
      .select("workspace_id, user_id, role, created_at")
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: true }),
    admin
      .from("workspace_invites")
      .select("id, email, role, status, expires_at, created_at")
      .eq("workspace_id", ctx.workspace.id)
      .eq("status", "pending")
      .order("created_at", { ascending: false }),
  ]);

  const enrichedMembers = await Promise.all(
    (members ?? []).map(async (member) => {
      const { data: userRes } = await admin.auth.admin.getUserById(
        member.user_id
      );
      return {
        ...member,
        email: userRes.user?.email ?? "Usuário",
      };
    })
  );

  return NextResponse.json({
    members: enrichedMembers,
    invites: invites ?? [],
    currentRole: ctx.role,
    currentUserId: ctx.userId,
  });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = inviteSchema.safeParse(json);
  if (!parsed.success) {
    const flat = parsed.error.flatten().fieldErrors;
    return NextResponse.json(
      { error: flat.email?.[0] ?? "Dados inválidos para convite." },
      { status: 400 }
    );
  }

  const allowed = await verifyWorkspacePermission(
    parsed.data.workspaceId,
    user.id,
    "team:manage"
  );
  if (!allowed) {
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem convidar membros." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const quota = await enforcePlanQuota(
    admin,
    parsed.data.workspaceId,
    "team_member"
  );
  if (!quota.allowed) {
    return NextResponse.json({ error: quota.error }, { status: 403 });
  }

  const token = crypto.randomBytes(24).toString("hex");
  const tokenHash = hashSecretSha256(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const { data: workspace } = await admin
    .from("workspaces")
    .select("name")
    .eq("id", parsed.data.workspaceId)
    .maybeSingle();

  const { data: invite, error } = await admin
    .from("workspace_invites")
    .upsert(
      {
        workspace_id: parsed.data.workspaceId,
        email: parsed.data.email,
        role: parsed.data.role,
        invited_by: user.id,
        status: "pending",
        accepted_at: null,
        token_hash: tokenHash,
        expires_at: expiresAt,
      },
      { onConflict: "workspace_id,email" }
    )
    .select("id, email, role, status, expires_at, created_at")
    .single();

  if (error || !invite) {
    return NextResponse.json(
      { error: "Não foi possível registrar o convite." },
      { status: 500 }
    );
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") || "";
  const invitePath = ROUTES.convite(token);
  const inviteUrl = baseUrl ? `${baseUrl}${invitePath}` : invitePath;

  await sendTransactionalEmail({
    to: parsed.data.email,
    subject: `Convite para colaborar em ${workspace?.name ?? "Painefy"}`,
    title: `Você foi convidado para ${workspace?.name ?? "um workspace"}`,
    paragraphs: [
      `Você recebeu um convite com o papel "${parsed.data.role}" no workspace ${workspace?.name ?? "Painefy"}.`,
      "Este link de convite é pessoal e expira em 7 dias.",
    ],
    ctaLabel: "Aceitar convite",
    ctaUrl: baseUrl ? `${baseUrl}${invitePath}` : undefined,
  });

  await recordAuditLog(admin, {
    workspaceId: parsed.data.workspaceId,
    actorId: user.id,
    actorType: "user",
    action: "member.invited",
    targetType: "workspace_invite",
    targetId: invite.id,
    metadata: { email: parsed.data.email, role: parsed.data.role },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ invite, inviteUrl }, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = patchSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const ip = extractRequestIp(request);

  if (parsed.data.action === "transfer_ownership") {
    const isOwner = await verifyWorkspacePermission(
      parsed.data.workspaceId,
      user.id,
      "workspace:transfer"
    );
    if (!isOwner) {
      return NextResponse.json(
        { error: "Somente o proprietário atual pode transferir a propriedade." },
        { status: 403 }
      );
    }

    if (parsed.data.targetUserId === user.id) {
      return NextResponse.json(
        { error: "Você já é o proprietário deste workspace." },
        { status: 400 }
      );
    }

    const { data: targetMember } = await admin
      .from("workspace_members")
      .select("role")
      .eq("workspace_id", parsed.data.workspaceId)
      .eq("user_id", parsed.data.targetUserId)
      .maybeSingle();

    if (!targetMember) {
      return NextResponse.json(
        { error: "O novo proprietário precisa já ser membro do workspace." },
        { status: 404 }
      );
    }

    await Promise.all([
      admin
        .from("workspaces")
        .update({ owner_id: parsed.data.targetUserId })
        .eq("id", parsed.data.workspaceId),
      admin
        .from("workspace_members")
        .update({ role: "owner" })
        .eq("workspace_id", parsed.data.workspaceId)
        .eq("user_id", parsed.data.targetUserId),
      admin
        .from("workspace_members")
        .update({ role: "admin" })
        .eq("workspace_id", parsed.data.workspaceId)
        .eq("user_id", user.id),
    ]);

    await recordAuditLog(admin, {
      workspaceId: parsed.data.workspaceId,
      actorId: user.id,
      actorType: "user",
      action: "workspace.ownership_transferred",
      targetType: "workspace_member",
      targetId: parsed.data.targetUserId,
      metadata: { previous_owner: user.id, new_owner: parsed.data.targetUserId },
      ip,
    });

    return NextResponse.json({ ok: true });
  }

  // Alteração de papel
  const canManage = await verifyWorkspacePermission(
    parsed.data.workspaceId,
    user.id,
    "team:manage"
  );
  if (!canManage) {
    return NextResponse.json(
      { error: "Sem permissão para alterar papéis." },
      { status: 403 }
    );
  }

  const { data: target } = await admin
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", parsed.data.workspaceId)
    .eq("user_id", parsed.data.userId)
    .maybeSingle();

  if (!target) {
    return NextResponse.json({ error: "Membro não encontrado." }, { status: 404 });
  }

  if (target.role === "owner") {
    return NextResponse.json(
      { error: "Use a transferência de propriedade para alterar o proprietário." },
      { status: 400 }
    );
  }

  await admin
    .from("workspace_members")
    .update({ role: parsed.data.role })
    .eq("workspace_id", parsed.data.workspaceId)
    .eq("user_id", parsed.data.userId);

  await recordAuditLog(admin, {
    workspaceId: parsed.data.workspaceId,
    actorId: user.id,
    actorType: "user",
    action: "member.role_changed",
    targetType: "workspace_member",
    targetId: parsed.data.userId,
    metadata: { from_role: target.role, to_role: parsed.data.role },
    ip,
  });

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = removeSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const allowed = await verifyWorkspacePermission(
    parsed.data.workspaceId,
    user.id,
    "team:manage"
  );
  if (!allowed) {
    return NextResponse.json(
      { error: "Apenas administradores podem gerenciar a equipe." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const ip = extractRequestIp(request);

  if (parsed.data.inviteId) {
    await admin
      .from("workspace_invites")
      .delete()
      .eq("id", parsed.data.inviteId)
      .eq("workspace_id", parsed.data.workspaceId);

    await recordAuditLog(admin, {
      workspaceId: parsed.data.workspaceId,
      actorId: user.id,
      actorType: "user",
      action: "member.invite_revoked",
      targetType: "workspace_invite",
      targetId: parsed.data.inviteId,
      ip,
    });

    return NextResponse.json({ ok: true });
  }

  if (parsed.data.userId) {
    if (parsed.data.userId === user.id) {
      return NextResponse.json(
        { error: "Você não pode remover a própria conta." },
        { status: 400 }
      );
    }

    await admin
      .from("workspace_members")
      .delete()
      .eq("workspace_id", parsed.data.workspaceId)
      .eq("user_id", parsed.data.userId)
      .neq("role", "owner");

    await recordAuditLog(admin, {
      workspaceId: parsed.data.workspaceId,
      actorId: user.id,
      actorType: "user",
      action: "member.removed",
      targetType: "workspace_member",
      targetId: parsed.data.userId,
      ip,
    });

    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Alvo não informado." }, { status: 400 });
}
