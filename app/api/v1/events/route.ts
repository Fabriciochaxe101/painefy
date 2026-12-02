import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";
import { decodeCursor, encodeCursor, parseLimit } from "@/lib/api/pagination";

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["events:read"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const typeFilter = searchParams.get("type");
  const cursor = decodeCursor(searchParams.get("cursor"));
  const limit = parseLimit(searchParams.get("limit"), 50);

  const admin = createAdminClient();
  let query = admin
    .from("events")
    .select("id, workspace_id, community_id, type, payload, created_at")
    .eq("workspace_id", auth.context.workspaceId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);

  if (typeFilter) {
    query = query.eq("type", typeFilter);
  }
  if (cursor) {
    query = query.lt("created_at", cursor.created_at);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows = data ?? [];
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
