import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  markWorkspaceOnboardingCompleted,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";

export async function POST() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  await markWorkspaceOnboardingCompleted(admin, ctx.workspace.id);

  return NextResponse.json({ ok: true });
}
