import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyWorkspaceRole } from "@/lib/workspaces/server";

const paramsSchema = z.object({ id: z.string().uuid() });

const updatePersonSchema = z.object({
  notes: z.string().max(2000).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json({ error: "Pessoa inválida." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: person } = await admin
    .from("people")
    .select(
      `
      *,
      identities (
        *,
        communities ( id, name, platform )
      )
    `
    )
    .eq("id", parsed.data.id)
    .maybeSingle();

  if (!person) {
    return NextResponse.json(
      { error: "Membro não encontrado." },
      { status: 404 }
    );
  }

  const role = await verifyWorkspaceRole(person.workspace_id, user.id, "member");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const identityIds = (person.identities ?? []).map(
    (i: { id: string }) => i.id
  );

  let messages: Array<Record<string, unknown>> = [];
  if (identityIds.length > 0) {
    const { data: history } = await admin
      .from("messages")
      .select(
        `
        id,
        content,
        direction,
        created_at,
        deleted_at,
        community_id,
        channel_id,
        channels ( id, name ),
        communities ( id, name, platform )
      `
      )
      .in("identity_id", identityIds)
      .order("created_at", { ascending: false })
      .limit(50);

    messages = history ?? [];
  }

  return NextResponse.json({ person, messages });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Pessoa inválida." }, { status: 400 });
  }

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

  const parsed = updatePersonSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Dados inválidos para atualizar membro." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: person } = await admin
    .from("people")
    .select("id, workspace_id")
    .eq("id", parsedParams.data.id)
    .maybeSingle();

  if (!person) {
    return NextResponse.json(
      { error: "Membro não encontrado." },
      { status: 404 }
    );
  }

  const role = await verifyWorkspaceRole(
    person.workspace_id,
    user.id,
    "moderator"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Sem permissão para editar notas ou tags." },
      { status: 403 }
    );
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.notes !== undefined) updates.notes = parsed.data.notes;
  if (parsed.data.tags !== undefined) updates.tags = parsed.data.tags;

  const { data: updated, error } = await admin
    .from("people")
    .update(updates)
    .eq("id", person.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: "Erro ao atualizar membro." },
      { status: 500 }
    );
  }

  return NextResponse.json({ person: updated });
}
