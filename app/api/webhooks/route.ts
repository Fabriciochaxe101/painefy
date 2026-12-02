import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { enforcePlanQuota } from "@/lib/billing/saas";
import { APP_EVENT_TYPES } from "@/lib/events";
import { encryptSecret } from "@/lib/security/crypto";
import { validateSafeWebhookUrl } from "@/lib/security/ssrf";

const WEBHOOK_SECRET_LABEL = "whsec_";

const createEndpointSchema = z.object({
  url: z.string().trim().url("Informe uma URL válida."),
  description: z.string().trim().max(200).optional().default(""),
  eventTypes: z
    .array(z.enum(APP_EVENT_TYPES))
    .min(1, "Selecione pelo menos um evento."),
  enabled: z.boolean().optional().default(true),
});

export async function GET() {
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
    return NextResponse.json(
      { error: "Apenas administradores podem gerenciar webhooks." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const { data: rawEndpoints, error } = await admin
    .from("webhook_endpoints")
    .select(
      "id, url, event_types, enabled, description, encrypted_secret, created_at, updated_at"
    )
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: "Erro ao carregar endpoints." },
      { status: 500 }
    );
  }

  const endpoints = (rawEndpoints ?? []).map((ep) => ({
    id: ep.id,
    url: ep.url,
    event_types: ep.event_types,
    enabled: ep.enabled,
    description: ep.description,
    has_secret: Boolean(ep.encrypted_secret),
    created_at: ep.created_at,
    updated_at: ep.updated_at,
  }));

  const endpointIds = (endpoints ?? []).map((e) => e.id);
  let deliveries: Array<Record<string, unknown>> = [];

  if (endpointIds.length > 0) {
    const { data: delRows } = await admin
      .from("webhook_deliveries")
      .select(
        `
        id,
        endpoint_id,
        event_id,
        status,
        attempts,
        response_status,
        response_ms,
        next_attempt_at,
        last_error,
        created_at,
        events ( id, type, payload, created_at )
      `
      )
      .in("endpoint_id", endpointIds)
      .order("created_at", { ascending: false })
      .limit(50);

    deliveries = delRows ?? [];
  }

  return NextResponse.json({
    endpoints: endpoints ?? [],
    deliveries,
  });
}

export async function POST(request: Request) {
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
    return NextResponse.json(
      { error: "Apenas administradores podem criar webhooks." },
      { status: 403 }
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = createEndpointSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const ssrfCheck = await validateSafeWebhookUrl(parsed.data.url);
  if (!ssrfCheck.safe) {
    return NextResponse.json({ error: ssrfCheck.reason }, { status: 400 });
  }

  const secret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
  const admin = createAdminClient();

  const quota = await enforcePlanQuota(admin, ctx.workspace.id, "webhook");
  if (!quota.allowed) {
    return NextResponse.json({ error: quota.error }, { status: 403 });
  }

  const { data: endpoint, error } = await admin
    .from("webhook_endpoints")
    .insert({
      workspace_id: ctx.workspace.id,
      url: ssrfCheck.url.toString(),
      encrypted_secret: encryptSecret(secret),
      secret_prefix: WEBHOOK_SECRET_LABEL,
      event_types: parsed.data.eventTypes,
      enabled: parsed.data.enabled,
      description: parsed.data.description,
    })
    .select("id, url, event_types, enabled, description, created_at, updated_at")
    .single();

  if (error || !endpoint) {
    return NextResponse.json(
      { error: "Erro ao salvar webhook." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "webhook.created",
    targetType: "webhook_endpoint",
    targetId: endpoint.id,
    metadata: { url: endpoint.url, event_types: endpoint.event_types },
    ip: extractRequestIp(request),
  });

  // Secret é retornado uma única vez na criação
  return NextResponse.json(
    { endpoint: { ...endpoint, has_secret: true }, secret },
    { status: 201 }
  );
}
