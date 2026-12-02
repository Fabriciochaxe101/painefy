import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const updateSchema = z.object({
  retention_days: z
    .union([z.literal(0), z.literal(30), z.literal(90), z.literal(365)])
    .optional(),
  communityAiStates: z
    .array(
      z.object({
        communityId: z.string().uuid(),
        aiEnabled: z.boolean(),
      })
    )
    .optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const [{ data: privacy }, { data: communities }, { data: dataRequests }] =
    await Promise.all([
      admin
        .from("workspace_privacy_settings")
        .select("retention_days, updated_at")
        .eq("workspace_id", ctx.workspace.id)
        .maybeSingle(),
      admin
        .from("communities")
        .select("id, name, platform, ai_enabled")
        .eq("workspace_id", ctx.workspace.id)
        .order("created_at", { ascending: true }),
      admin
        .from("data_requests")
        .select(
          "id, platform, member_identifier, contact_email, request_type, status, verified_at, due_at, created_at, completed_at, resolution_notes"
        )
        .eq("workspace_id", ctx.workspace.id)
        .order("created_at", { ascending: false })
        .limit(50),
    ]);

  return NextResponse.json({
    retentionDays: privacy?.retention_days ?? 365,
    communities: communities ?? [],
    dataRequests: dataRequests ?? [],
    canEdit:
      ctx.role === "owner" || ctx.role === "admin",
  });
}

export async function PUT(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "privacy:manage"
  );
  if (!allowed) {
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem alterar privacidade e IA." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const ip = extractRequestIp(request);

  if (parsed.data.retention_days !== undefined) {
    await admin.from("workspace_privacy_settings").upsert(
      {
        workspace_id: ctx.workspace.id,
        retention_days: parsed.data.retention_days,
        updated_by: ctx.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "workspace_id" }
    );

    await recordAuditLog(admin, {
      workspaceId: ctx.workspace.id,
      actorId: ctx.userId,
      actorType: "user",
      action: "privacy.retention_updated",
      targetType: "workspace_privacy_settings",
      targetId: ctx.workspace.id,
      metadata: { retention_days: parsed.data.retention_days },
      ip,
    });
  }

  if (parsed.data.communityAiStates?.length) {
    for (const item of parsed.data.communityAiStates) {
      await admin
        .from("communities")
        .update({ ai_enabled: item.aiEnabled })
        .eq("id", item.communityId)
        .eq("workspace_id", ctx.workspace.id);
    }

    await recordAuditLog(admin, {
      workspaceId: ctx.workspace.id,
      actorId: ctx.userId,
      actorType: "user",
      action: "privacy.ai_community_toggled",
      targetType: "communities",
      metadata: { updates: parsed.data.communityAiStates },
      ip,
    });
  }

  return NextResponse.json({ ok: true });
}
