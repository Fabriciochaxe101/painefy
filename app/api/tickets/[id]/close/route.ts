import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";

const paramsSchema = z.object({ id: z.string().uuid() });

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ticket inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(
    ctx.workspace.id,
    ctx.userId,
    "moderator"
  );
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: ticket } = await admin
    .from("tickets")
    .select("*")
    .eq("id", parsed.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!ticket) {
    return NextResponse.json(
      { error: "Ticket não encontrado." },
      { status: 404 }
    );
  }

  let transcript = ticket.transcript ?? "";
  if (ticket.channel_id) {
    const { data: msgs } = await admin
      .from("messages")
      .select("created_at, direction, content, identities(username, people(display_name))")
      .eq("channel_id", ticket.channel_id)
      .order("created_at", { ascending: true })
      .limit(200);

    transcript = (msgs ?? [])
      .map((m) => {
        const idRaw = m.identities as
          | { username?: string | null; people?: { display_name?: string } | null }
          | Array<{ username?: string | null; people?: { display_name?: string } | null }>
          | null;
        const idObj = Array.isArray(idRaw) ? idRaw[0] : idRaw;
        const author =
          m.direction === "out"
            ? "Equipe"
            : idObj?.people?.display_name || idObj?.username || "Membro";
        const time = new Date(m.created_at).toLocaleString("pt-BR");
        return `[${time}] ${author}: ${m.content}`;
      })
      .join("\n");
  }

  const { data: updated, error } = await admin
    .from("tickets")
    .update({
      status: "closed",
      transcript: transcript || "Sem mensagens registradas.",
      closed_at: new Date().toISOString(),
    })
    .eq("id", ticket.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: "Erro ao fechar ticket." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ticket: updated });
}
