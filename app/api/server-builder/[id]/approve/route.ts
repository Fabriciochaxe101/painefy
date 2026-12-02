import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp } from "@/lib/audit";
import { enqueueAndStartBlueprintRun } from "@/lib/server-builder/runner";

const approveSchema = z.object({
  idempotencyKey: z.string().trim().min(6).max(120).optional(),
  confirmTeamRoles: z.boolean().optional().default(false),
  confirmDestructive: z.boolean().optional().default(false),
});

export async function POST(
  request: Request,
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
    "serverbuilder:apply"
  );
  if (!allowed) {
    return NextResponse.json(
      {
        error:
          "Apenas proprietários e administradores podem aprovar e aplicar planos.",
      },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const parsed = approveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  try {
    const res = await enqueueAndStartBlueprintRun(admin, {
      workspaceId: ctx.workspace.id,
      blueprintId: id,
      userId: ctx.userId,
      confirmTeamRoles: parsed.data.confirmTeamRoles,
      confirmDestructive: parsed.data.confirmDestructive,
      idempotencyKey: parsed.data.idempotencyKey,
      ip: extractRequestIp(request),
    });

    return NextResponse.json(res, { status: res.idempotent ? 200 : 201 });
  } catch (err) {
    const statusCode =
      err instanceof Error && "statusCode" in err
        ? Number((err as Error & { statusCode?: number }).statusCode ?? 500)
        : 500;
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erro ao iniciar execução do plano.",
      },
      { status: statusCode }
    );
  }
}
