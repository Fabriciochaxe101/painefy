import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";

export async function GET(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const canRead = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "messages:read"
  );
  if (!canRead) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const communityId = url.searchParams.get("communityId")?.trim() || null;
  const channelId = url.searchParams.get("channelId")?.trim() || null;
  const author = url.searchParams.get("author")?.trim() || null;
  const from = url.searchParams.get("from")?.trim() || null;
  const to = url.searchParams.get("to")?.trim() || null;
  const cursor = url.searchParams.get("cursor")?.trim() || null;
  const mode = url.searchParams.get("mode")?.trim() || "messages";
  const limit = Math.min(40, Math.max(1, Number(url.searchParams.get("limit") ?? 20)));

  const supabase = await createClient();

  const { data: communities } = await supabase
    .from("communities")
    .select("id, name, platform")
    .eq("workspace_id", ctx.workspace.id);

  const allowedCommIds = (communities ?? []).map((c) => c.id as string);
  if (communityId && !allowedCommIds.includes(communityId)) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 403 });
  }

  const targetCommIds = communityId ? [communityId] : allowedCommIds;

  // Paleta Ctrl+K: busca combinada em membros, comandos e mensagens
  if (mode === "palette") {
    const [{ data: people }, { data: commands }, { data: msgs }] =
      await Promise.all([
        q
          ? supabase
              .from("people")
              .select("id, display_name, avatar_url, tags")
              .eq("workspace_id", ctx.workspace.id)
              .ilike("display_name", `%${q}%`)
              .limit(5)
          : Promise.resolve({ data: [] }),
        targetCommIds.length > 0 && q
          ? supabase
              .from("commands")
              .select("id, trigger, response_text, community_id")
              .in("community_id", targetCommIds)
              .or(`trigger.ilike.%${q}%,response_text.ilike.%${q}%`)
              .limit(5)
          : Promise.resolve({ data: [] }),
        targetCommIds.length > 0 && q.length >= 2
          ? supabase
              .from("messages")
              .select(
                "id, content, created_at, community_id, channel_id, channels(name)"
              )
              .in("community_id", targetCommIds)
              .is("deleted_at", null)
              .textSearch("search_tsv", q, {
                config: "portuguese",
                type: "websearch",
              })
              .order("created_at", { ascending: false })
              .limit(6)
          : Promise.resolve({ data: [] }),
      ]);

    return NextResponse.json({
      people: people ?? [],
      commands: commands ?? [],
      messages: msgs ?? [],
    });
  }

  if (targetCommIds.length === 0) {
    return NextResponse.json({ messages: [], nextCursor: null });
  }

  // Busca filtrada com paginação por cursor em messages (respeitando RLS do usuário)
  let query = supabase
    .from("messages")
    .select(
      "id, community_id, channel_id, identity_id, content, created_at, direction, identities(username, people(id, display_name)), channels(id, name), communities(id, name, platform)"
    )
    .in("community_id", targetCommIds)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(limit + 1);

  if (q) {
    query = query.textSearch("search_tsv", q, {
      config: "portuguese",
      type: "websearch",
    });
  }
  if (channelId) query = query.eq("channel_id", channelId);
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lte("created_at", to);
  if (cursor) query = query.lt("created_at", cursor);

  if (author) {
    const { data: matchedPeople } = await supabase
      .from("people")
      .select("id")
      .eq("workspace_id", ctx.workspace.id)
      .ilike("display_name", `%${author}%`)
      .limit(20);

    const pIds = (matchedPeople ?? []).map((p) => p.id as string);
    if (pIds.length === 0) {
      return NextResponse.json({ messages: [], nextCursor: null });
    }
    const { data: matchedIds } = await supabase
      .from("identities")
      .select("id")
      .in("person_id", pIds);
    const idList = (matchedIds ?? []).map((i) => i.id as string);
    if (idList.length === 0) {
      return NextResponse.json({ messages: [], nextCursor: null });
    }
    query = query.in("identity_id", idList);
  }

  const { data: rows, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: "Erro ao executar busca." },
      { status: 500 }
    );
  }

  const list = rows ?? [];
  const hasMore = list.length > limit;
  const page = hasMore ? list.slice(0, limit) : list;
  const nextCursor = hasMore ? page[page.length - 1]?.created_at ?? null : null;

  return NextResponse.json({ messages: page, nextCursor });
}
