import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "privacy:manage"
  );
  if (!allowed) {
    return NextResponse.json(
      { error: "Apenas administradores podem exportar dados pessoais." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const { data: person } = await admin
    .from("people")
    .select("*")
    .eq("id", id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!person) {
    return NextResponse.json(
      { error: "Membro não encontrado." },
      { status: 404 }
    );
  }

  const { data: identities } = await admin
    .from("identities")
    .select("id, community_id, platform, external_user_id, username, first_seen_at, last_seen_at")
    .eq("person_id", person.id);

  const identityIds = (identities ?? []).map((i) => i.id as string);
  const [{ data: messages }, { data: flowSessions }] = await Promise.all([
    identityIds.length > 0
      ? admin
          .from("messages")
          .select("id, community_id, channel_id, content, attachments, direction, created_at, edited_at, deleted_at")
          .in("identity_id", identityIds)
          .order("created_at", { ascending: true })
          .limit(5000)
      : Promise.resolve({ data: [] }),
    identityIds.length > 0
      ? admin
          .from("flow_sessions")
          .select("id, flow_id, flow_versao, community_id, plataforma, estado, passo_atual, criado_em, concluido_em, expira_em")
          .eq("workspace_id", ctx.workspace.id)
          .in("identity_id", identityIds)
          .order("criado_em", { ascending: false })
          .limit(200)
      : Promise.resolve({ data: [] }),
  ]);

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "member.data_exported",
    targetType: "person",
    targetId: person.id,
    metadata: {
      identities_count: (identities ?? []).length,
      messages_count: (messages ?? []).length,
      flow_sessions_count: (flowSessions ?? []).length,
    },
    ip: extractRequestIp(request),
  });

  const payload = {
    exported_at: new Date().toISOString(),
    workspace_id: ctx.workspace.id,
    person,
    identities: identities ?? [],
    messages: messages ?? [],
    flow_sessions: flowSessions ?? [],
  };

  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="titular-${person.id.slice(0, 8)}.json"`,
    },
  });
}
