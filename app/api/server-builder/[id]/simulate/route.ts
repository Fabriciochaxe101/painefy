import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { inspectAndSimulateForCommunity } from "@/lib/server-builder/runner";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "serverbuilder:plan"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: bp } = await admin
    .from("server_blueprints")
    .select("*, communities!inner(id, external_id, platform, name)")
    .eq("id", id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!bp) {
    return NextResponse.json({ error: "Plano não encontrado." }, { status: 404 });
  }

  const commRaw = bp.communities as
    | { id: string; external_id: string; platform: string; name: string }
    | Array<{ id: string; external_id: string; platform: string; name: string }>;
  const comm = Array.isArray(commRaw) ? commRaw[0] : commRaw;

  if (!comm || (comm.platform !== "discord" && comm.platform !== "telegram")) {
    return NextResponse.json(
      { error: "Comunidade inválida." },
      { status: 400 }
    );
  }

  try {
    const validation = await inspectAndSimulateForCommunity(
      admin,
      comm,
      bp.blueprint
    );
    return NextResponse.json({ validation });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Falha ao simular plano na comunidade.",
      },
      { status: 502 }
    );
  }
}
