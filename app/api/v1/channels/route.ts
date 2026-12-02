import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["messages:read"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const communityId = searchParams.get("community_id");

  const admin = createAdminClient();
  const { data: comms } = await admin
    .from("communities")
    .select("id")
    .eq("workspace_id", auth.context.workspaceId);

  const commIds = (comms ?? []).map((c) => c.id);
  if (commIds.length === 0) {
    return NextResponse.json({ data: [] });
  }

  let query = admin
    .from("channels")
    .select("id, community_id, external_id, name, type")
    .in("community_id", commIds)
    .order("name", { ascending: true });

  if (communityId) {
    if (!commIds.includes(communityId)) {
      return NextResponse.json({ data: [] });
    }
    query = query.eq("community_id", communityId);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data: data ?? [] });
}
