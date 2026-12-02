import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["stats:read"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const range = searchParams.get("range") === "30d" ? "30d" : "7d";
  const days = range === "30d" ? 30 : 7;
  const sinceIso = new Date(
    Date.now() - days * 24 * 60 * 60 * 1000
  ).toISOString();

  const admin = createAdminClient();
  const wsId = auth.context.workspaceId;

  const { data: comms } = await admin
    .from("communities")
    .select("id")
    .eq("workspace_id", wsId);
  const commIds = (comms ?? []).map((c) => c.id);

  let messagesCount = 0;
  let topCommands: Array<Record<string, unknown>> = [];
  const memberMsgCounts = new Map<string, number>();

  if (commIds.length > 0) {
    const [{ count: msgTotal }, { data: recentMsgs }, { data: cmds }] =
      await Promise.all([
        admin
          .from("messages")
          .select("id", { count: "exact", head: true })
          .in("community_id", commIds)
          .gte("created_at", sinceIso),
        admin
          .from("messages")
          .select("identity_id, identities(person_id, people(display_name))")
          .in("community_id", commIds)
          .eq("direction", "in")
          .gte("created_at", sinceIso)
          .not("identity_id", "is", null)
          .limit(2000),
        admin
          .from("commands")
          .select("id, trigger, uses_count, platform_scope")
          .in("community_id", commIds)
          .order("uses_count", { ascending: false })
          .limit(10),
      ]);

    messagesCount = msgTotal ?? 0;
    topCommands = cmds ?? [];

    for (const row of recentMsgs ?? []) {
      const idObj = row.identities as
        | { person_id?: string; people?: { display_name?: string } | null }
        | Array<{ person_id?: string; people?: { display_name?: string } | null }>
        | null;
      const ident = Array.isArray(idObj) ? idObj[0] : idObj;
      if (ident?.person_id) {
        const key = `${ident.person_id}|${ident.people?.display_name ?? "Membro"}`;
        memberMsgCounts.set(key, (memberMsgCounts.get(key) ?? 0) + 1);
      }
    }
  }

  const [{ count: membersTotal }, { count: joinedCount }, { count: leftCount }] =
    await Promise.all([
      admin
        .from("people")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", wsId),
      admin
        .from("events")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", wsId)
        .eq("type", "member.joined")
        .gte("created_at", sinceIso),
      admin
        .from("events")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", wsId)
        .eq("type", "member.left")
        .gte("created_at", sinceIso),
    ]);

  const topMembers = Array.from(memberMsgCounts.entries())
    .map(([key, count]) => {
      const [person_id, display_name] = key.split("|");
      return { person_id, display_name, messages: count };
    })
    .sort((a, b) => b.messages - a.messages)
    .slice(0, 10);

  return NextResponse.json({
    range,
    messages: messagesCount,
    active_members: membersTotal ?? 0,
    members_joined: joinedCount ?? 0,
    members_left: leftCount ?? 0,
    top_members: topMembers,
    top_commands: topCommands,
  });
}
