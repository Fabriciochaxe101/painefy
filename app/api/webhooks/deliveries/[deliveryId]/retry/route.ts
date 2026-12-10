import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { enqueueWebhookDeliveryViaCloudflare } from "@/lib/queues/cloudflare-client";

const paramsSchema = z.object({ deliveryId: z.string().uuid() });

export async function POST(
  _request: Request,
  context: { params: Promise<{ deliveryId: string }> }
) {
  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json({ error: "Entrega inválida." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: delivery } = await admin
    .from("webhook_deliveries")
    .select("id, endpoint_id, event_id, webhook_endpoints!inner(workspace_id)")
    .eq("id", parsed.data.deliveryId)
    .eq("webhook_endpoints.workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!delivery) {
    return NextResponse.json(
      { error: "Entrega não encontrada." },
      { status: 404 }
    );
  }

  const { error } = await admin
    .from("webhook_deliveries")
    .update({
      status: "pending",
      attempts: 0,
      next_attempt_at: new Date().toISOString(),
      last_error: null,
    })
    .eq("id", delivery.id);

  if (error) {
    return NextResponse.json(
      { error: "Não foi possível reagendar o reenvio." },
      { status: 500 }
    );
  }

  // Se Cloudflare Queues estiver habilitado por feature flag, publica reenvio imediatamente
  // (se desabilitado ou indisponível, o registro `pending` segue protegido pela reconciliação)
  await enqueueWebhookDeliveryViaCloudflare({
    workspaceId: ctx.workspace.id,
    communityId: null,
    deliveryId: delivery.id,
    endpointId: delivery.endpoint_id,
    eventId: delivery.event_id,
    attempt: 0,
  }).catch(() => {});

  return NextResponse.json({ ok: true });
}
