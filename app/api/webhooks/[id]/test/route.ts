import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { decryptSecret } from "@/lib/security/crypto";
import { validateSafeWebhookUrl } from "@/lib/security/ssrf";

const paramsSchema = z.object({ id: z.string().uuid() });

export async function POST(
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

  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: endpoint } = await admin
    .from("webhook_endpoints")
    .select("id, url, encrypted_secret, event_types")
    .eq("id", parsedParams.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (!endpoint) {
    return NextResponse.json(
      { error: "Endpoint não encontrado." },
      { status: 404 }
    );
  }

  const ssrf = await validateSafeWebhookUrl(endpoint.url);
  if (!ssrf.safe) {
    return NextResponse.json(
      { error: `Bloqueado por SSRF: ${ssrf.reason}` },
      { status: 400 }
    );
  }

  const testEventType = endpoint.event_types[0] ?? "message.created";
  const { data: eventRow, error: evErr } = await admin
    .from("events")
    .insert({
      workspace_id: ctx.workspace.id,
      community_id: null,
      type: testEventType,
      payload: {
        test: true,
        triggered_by: ctx.userEmail ?? ctx.userId,
        message: "Evento de teste enviado pelo painel.",
      },
    })
    .select("*")
    .single();

  if (evErr || !eventRow) {
    return NextResponse.json(
      { error: "Não foi possível criar evento de teste." },
      { status: 500 }
    );
  }

  const bodyString = JSON.stringify({
    id: eventRow.id,
    type: eventRow.type,
    workspace_id: eventRow.workspace_id,
    community_id: eventRow.community_id,
    created_at: eventRow.created_at,
    data: eventRow.payload,
  });

  if (!endpoint.encrypted_secret) {
    return NextResponse.json(
      { error: "Segredo de assinatura do webhook ausente." },
      { status: 500 }
    );
  }
  const signingSecret = decryptSecret(String(endpoint.encrypted_secret));

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto
    .createHmac("sha256", signingSecret)
    .update(`${timestamp}.${bodyString}`)
    .digest("hex");

  const startedAt = Date.now();
  let status: "success" | "failed" = "failed";
  let responseStatus: number | null = null;
  let lastError: string | null = null;

  try {
    const res = await fetch(ssrf.url.toString(), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "PainelComunidades-Webhook/1.0",
        "X-Signature": `sha256=${signature}`,
        "X-Timestamp": timestamp,
        "X-Event-Id": eventRow.id,
        "X-Event-Type": eventRow.type,
      },
      body: bodyString,
    });

    responseStatus = res.status;
    if (res.status >= 300 && res.status < 400) {
      lastError = "Redirecionamento HTTP bloqueado por política anti-SSRF.";
    } else if (res.ok) {
      status = "success";
    } else {
      const txt = await res.text().catch(() => "");
      lastError = `HTTP ${res.status}${txt ? `: ${txt.slice(0, 200)}` : ""}`;
    }
  } catch (err) {
    lastError =
      err instanceof Error ? err.message : "Erro ao conectar ao endpoint.";
  }

  const responseMs = Date.now() - startedAt;

  const { data: delivery } = await admin
    .from("webhook_deliveries")
    .upsert(
      {
        endpoint_id: endpoint.id,
        event_id: eventRow.id,
        status,
        attempts: 1,
        response_status: responseStatus,
        response_ms: responseMs,
        last_error: lastError,
      },
      { onConflict: "endpoint_id,event_id" }
    )
    .select("*")
    .single();

  if (status === "failed") {
    return NextResponse.json(
      { error: lastError ?? "Falha no envio de teste.", delivery },
      { status: 502 }
    );
  }

  return NextResponse.json({ ok: true, delivery });
}
