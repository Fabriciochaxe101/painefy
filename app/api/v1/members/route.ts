import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";
import { decodeCursor, encodeCursor, parseLimit } from "@/lib/api/pagination";

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["members:read"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const cursor = decodeCursor(searchParams.get("cursor"));
  const limit = parseLimit(searchParams.get("limit"), 50);
  const q = searchParams.get("q")?.trim().toLowerCase() ?? "";

  const admin = createAdminClient();
  let query = admin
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
      identities ( id, community_id, platform, external_user_id, username, last_seen_at )
    `
    )
    .eq("workspace_id", auth.context.workspaceId)
    .order("created_at", { ascending: false })
    .limit(limit + 1);

  if (cursor) {
    query = query.lt("created_at", cursor.created_at);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let rows = data ?? [];
  if (q) {
    rows = rows.filter(
      (p) =>
        p.display_name.toLowerCase().includes(q) ||
        (p.tags ?? []).some((t: string) => t.toLowerCase().includes(q))
    );
  }

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];

  return NextResponse.json({
    data: items,
    next_cursor:
      hasMore && last
        ? encodeCursor({ created_at: last.created_at, id: last.id })
        : null,
  });
}
