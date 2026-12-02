import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";

const createTicketSchema = z.object({
  communityId: z.string().uuid(),
  channelId: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(2).max(120),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const [{ data: tickets }, { data: communities }] = await Promise.all([
    admin
      .from("tickets")
      .select(
        "*, communities(name, platform), people(display_name), channels(id, name)"
      )
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: false })
      .limit(100),
    admin
      .from("communities")
      .select("id, name, platform")
      .eq("workspace_id", ctx.workspace.id),
  ]);

  return NextResponse.json({
    tickets: tickets ?? [],
    communities: communities ?? [],
  });
}

export async function POST(request: Request) {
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

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = createTicketSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: ownedCommunity } = await admin
    .from("communities")
    .select("id")
    .eq("id", parsed.data.communityId)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!ownedCommunity) {
    return NextResponse.json(
      { error: "Comunidade não pertence a este workspace." },
      { status: 404 }
    );
  }

  if (parsed.data.channelId) {
    const { data: ownedChannel } = await admin
      .from("channels")
      .select("id")
      .eq("id", parsed.data.channelId)
      .eq("community_id", ownedCommunity.id)
      .maybeSingle();

    if (!ownedChannel) {
      return NextResponse.json(
        { error: "Canal inválido para a comunidade selecionada." },
        { status: 404 }
      );
    }
  }

  const { data: ticket, error } = await admin
    .from("tickets")
    .insert({
      workspace_id: ctx.workspace.id,
      community_id: parsed.data.communityId,
      channel_id: parsed.data.channelId ?? null,
      title: parsed.data.title,
      status: "open",
    })
    .select("*")
    .single();

  if (error || !ticket) {
    return NextResponse.json(
      { error: "Erro ao abrir ticket." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ticket }, { status: 201 });
}
