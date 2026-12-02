import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { hashFlowUser } from "@/lib/flows/engine";

const eraseSchema = z.object({
  reason: z.string().trim().max(300).optional().default("Solicitação LGPD"),
});

export async function POST(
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
      { error: "Apenas administradores podem apagar dados pessoais." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const parsed = eraseSchema.safeParse(body);
  const reason = parsed.success ? parsed.data.reason : "Solicitação LGPD";

  const admin = createAdminClient();
  const { data: person } = await admin
    .from("people")
    .select("id")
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
    .select("id, platform, external_user_id")
    .eq("person_id", person.id);

  const identityIds = (identities ?? []).map((i) => i.id as string);
  let deletedMessagesCount = 0;

  if (identityIds.length > 0) {
    // Limpa respostas e anonimiza sessões e consentimentos de fluxos (LGPD)
    await admin
      .from("flow_sessions")
      .update({
        vars_cifradas: null,
        usuario_externo_id: `anonymized_${person.id}`,
        estado: "cancelada",
        concluido_em: new Date().toISOString(),
      })
      .eq("workspace_id", ctx.workspace.id)
      .in("identity_id", identityIds);

    const hashes = (identities ?? [])
      .filter((i) => i.platform === "discord" || i.platform === "telegram")
      .map((i) =>
        hashFlowUser(
          ctx.workspace.id,
          i.platform as "discord" | "telegram",
          String(i.external_user_id)
        )
      );
    if (hashes.length > 0) {
      await admin
        .from("flow_consents")
        .delete()
        .eq("workspace_id", ctx.workspace.id)
        .in("usuario_hash", hashes);
    }
    const { data: msgs } = await admin
      .from("messages")
      .select("id, attachments")
      .in("identity_id", identityIds);

    const storagePaths: string[] = [];
    for (const m of msgs ?? []) {
      const atts = (m.attachments as Array<{ url?: string }> | null) ?? [];
      for (const a of atts) {
        if (a.url?.startsWith("/api/media/")) {
          storagePaths.push(a.url.replace("/api/media/", ""));
        }
      }
    }

    if (storagePaths.length > 0) {
      await Promise.all([
        admin.storage.from("message-media").remove(storagePaths),
        admin.storage.from("community-media").remove(storagePaths),
      ]);
    }

    const { count } = await admin
      .from("messages")
      .delete({ count: "exact" })
      .in("identity_id", identityIds);
    deletedMessagesCount = count ?? (msgs ?? []).length;

    await admin
      .from("identities")
      .update({
        username: null,
        avatar_url: null,
        external_user_id: `anonymized_${person.id}`,
      })
      .in("id", identityIds);
  }

  await admin
    .from("people")
    .update({
      display_name: "Titular removido (LGPD)",
      avatar_url: null,
      notes: "",
      tags: [],
      anonymized_at: new Date().toISOString(),
      deleted_reason: reason,
    })
    .eq("id", person.id);

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "member.data_erased",
    targetType: "person",
    targetId: person.id,
    metadata: {
      reason,
      deleted_messages_count: deletedMessagesCount,
      identities_anonymized: identityIds.length,
    },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({
    ok: true,
    deletedMessagesCount,
  });
}
