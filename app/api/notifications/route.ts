import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";

const markSchema = z.object({
  id: z.string().uuid().optional(),
  markAll: z.boolean().optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const supabase = await createClient();
  const { data: items, error } = await supabase
    .from("notifications")
    .select("id, community_id, type, severity, title, body, link_href, read_at, created_at")
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: false })
    .limit(30);

  if (error) {
    return NextResponse.json(
      { error: "Erro ao carregar notificações." },
      { status: 500 }
    );
  }

  const list = items ?? [];
  const unreadCount = list.filter((n) => !n.read_at).length;

  return NextResponse.json({ notifications: list, unreadCount });
}

export async function PATCH(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = markSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const supabase = await createClient();
  const nowIso = new Date().toISOString();

  if (parsed.data.markAll) {
    await supabase
      .from("notifications")
      .update({ read_at: nowIso })
      .eq("workspace_id", ctx.workspace.id)
      .is("read_at", null);
  } else if (parsed.data.id) {
    await supabase
      .from("notifications")
      .update({ read_at: nowIso })
      .eq("id", parsed.data.id)
      .eq("workspace_id", ctx.workspace.id);
  }

  return NextResponse.json({ ok: true });
}
