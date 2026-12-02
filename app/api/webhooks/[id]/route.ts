import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { APP_EVENT_TYPES } from "@/lib/events";
import { validateSafeWebhookUrl } from "@/lib/security/ssrf";

const paramsSchema = z.object({ id: z.string().uuid() });

const updateEndpointSchema = z.object({
  url: z.string().trim().url().optional(),
  description: z.string().trim().max(200).optional(),
  eventTypes: z.array(z.enum(APP_EVENT_TYPES)).min(1).optional(),
  enabled: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Endpoint inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "webhooks:manage"
  );
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = updateEndpointSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (parsed.data.url !== undefined) {
    const ssrf = await validateSafeWebhookUrl(parsed.data.url);
    if (!ssrf.safe) {
      return NextResponse.json({ error: ssrf.reason }, { status: 400 });
    }
    updates.url = ssrf.url.toString();
  }
  if (parsed.data.description !== undefined) {
    updates.description = parsed.data.description;
  }
  if (parsed.data.eventTypes !== undefined) {
    updates.event_types = parsed.data.eventTypes;
  }
  if (parsed.data.enabled !== undefined) {
    updates.enabled = parsed.data.enabled;
  }

  const admin = createAdminClient();
  const { data: endpoint, error } = await admin
    .from("webhook_endpoints")
    .update(updates)
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .select("id, url, event_types, enabled, description, created_at, updated_at")
    .maybeSingle();

  if (error || !endpoint) {
    return NextResponse.json(
      { error: "Endpoint não encontrado ou erro ao atualizar." },
      { status: 404 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "webhook.updated",
    targetType: "webhook_endpoint",
    targetId: endpoint.id,
    metadata: updates,
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ endpoint });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Endpoint inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "webhooks:manage"
  );
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("webhook_endpoints")
    .delete()
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id);

  if (error) {
    return NextResponse.json(
      { error: "Erro ao remover endpoint." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
