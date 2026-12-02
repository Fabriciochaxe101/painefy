import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiKey } from "@/lib/api/auth";
import { createAdminClient } from "@/lib/supabase/server";

const paramsSchema = z.object({ id: z.string().uuid() });

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiKey(request, ["messages:read"]);
  if (!auth.ok) return auth.response;

  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const admin = createAdminClient();
  const [{ data: blueprint }, { data: runs }] = await Promise.all([
    admin
      .from("server_blueprints")
      .select("id, community_id, titulo, origem, hash, status, created_at, updated_at")
      .eq("id", parsedParams.data.id)
      .eq("workspace_id", auth.context.workspaceId)
      .maybeSingle(),
    admin
      .from("blueprint_runs")
      .select("id, platform, status, progresso, total_itens, concluidos, erro, created_at, finalizado_em")
      .eq("blueprint_id", parsedParams.data.id)
      .eq("workspace_id", auth.context.workspaceId)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);

  if (!blueprint) {
    return NextResponse.json(
      { error: "Blueprint não encontrado." },
      { status: 404 }
    );
  }

  return NextResponse.json({ blueprint, runs: runs ?? [] });
}
