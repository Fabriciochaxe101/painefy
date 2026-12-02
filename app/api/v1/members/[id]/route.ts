import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";

const paramsSchema = z.object({ id: z.string().uuid() });

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiKey(request, ["members:read"]);
  if (!auth.ok) return auth.response;

  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: person } = await admin
    .from("people")
    .select(
      `
      id,
      workspace_id,
      display_name,
      avatar_url,
      notes,
      tags,
      created_at,
      identities ( id, community_id, platform, external_user_id, username, first_seen_at, last_seen_at )
    `
    )
    .eq("id", parsed.data.id)
    .eq("workspace_id", auth.context.workspaceId)
    .maybeSingle();

  if (!person) {
    return NextResponse.json(
      { error: "Membro não encontrado." },
      { status: 404 }
    );
  }

  const identityIds = (person.identities ?? []).map(
    (i: { id: string }) => i.id
  );

  let messages: Array<Record<string, unknown>> = [];
  if (identityIds.length > 0) {
    const { data: msgs } = await admin
      .from("messages")
      .select("id, community_id, channel_id, content, direction, created_at")
      .in("identity_id", identityIds)
      .order("created_at", { ascending: false })
      .limit(30);
    messages = msgs ?? [];
  }

  return NextResponse.json({ data: { ...person, recent_messages: messages } });
}
