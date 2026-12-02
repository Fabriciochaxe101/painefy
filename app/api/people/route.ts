import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";

export async function GET(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q")?.trim().toLowerCase() ?? "";
  const platform = searchParams.get("platform") ?? "all";

  const admin = createAdminClient();

  const { data: people, error } = await admin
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
      identities (
        id,
        community_id,
        platform,
        external_user_id,
        username,
        avatar_url,
        first_seen_at,
        last_seen_at,
        communities ( id, name, platform )
      )
    `
    )
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: "Erro ao carregar membros." },
      { status: 500 }
    );
  }

  const filtered = (people ?? []).filter((person) => {
    const identities = (person.identities ?? []) as Array<{
      platform: string;
      username: string | null;
      external_user_id: string;
    }>;

    if (
      platform !== "all" &&
      !identities.some((id) => id.platform === platform)
    ) {
      return false;
    }

    if (!query) return true;

    const matchName = person.display_name.toLowerCase().includes(query);
    const matchTag = (person.tags ?? []).some((t: string) =>
      t.toLowerCase().includes(query)
    );
    const matchIdentity = identities.some(
      (id) =>
        (id.username && id.username.toLowerCase().includes(query)) ||
        id.external_user_id.toLowerCase().includes(query)
    );

    return matchName || matchTag || matchIdentity;
  });

  return NextResponse.json({ people: filtered });
}
