import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { resumeFlowSessionByEvent } from "@/lib/flows/engine";
import { deliverTelegramFlowEffects } from "@/lib/flows/telegram";
import {
  signFlowPayload,
} from "@/lib/flows/http-client";

export const dynamic = "force-dynamic";

/**
 * Endpoint EXCLUSIVO para testes locais em desenvolvimento.
 * Bloqueado com 404 em produção.
 */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    session_id?: string;
    flow_id?: string;
    hook_url?: string;
    hook_token?: string;
    delay_ms?: number;
  };

  const sessionId = body.session_id || crypto.randomUUID();
  const reference = `MOCK-${Date.now().toString(36).toUpperCase()}`;
  // BR Code fictício válido no formato EMV 000201... para gerar QR real de teste
  const fakePixCode =
    `00020126580014BR.GOV.BCB.PIX0136mock-${reference}-painefy5204000053039865802BR5914Painefy Dev6009Sao Paulo62070503***6304ABCD`.slice(
      0,
      160
    );

  const origin = new URL(request.url).origin;
  const checkoutUrl = `${origin}/docs/fluxos?mock_ref=${encodeURIComponent(reference)}`;
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  // Agenda confirmação automática simulada após alguns segundos
  const delayMs = Math.min(10_000, Math.max(1500, Number(body.delay_ms ?? 4000)));
  if (body.session_id) {
    setTimeout(() => {
      void (async () => {
        const eventId = `mock_evt_${crypto.randomUUID()}`;
        const paidAt = new Date().toISOString();

        if (body.hook_url && body.hook_token) {
          const payloadStr = JSON.stringify({
            event: "payment_confirmed",
            session_id: body.session_id,
            reference,
            event_id: eventId,
            paid_at: paidAt,
          });
          const ts = Math.floor(Date.now() / 1000);
          await fetch(body.hook_url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${body.hook_token}`,
              "Content-Type": "application/json",
              "X-Painefy-Timestamp": String(ts),
              "X-Painefy-Signature": signFlowPayload("dev-mock", ts, payloadStr),
            },
            body: payloadStr,
          }).catch(() => undefined);
          return;
        }

        // Caso chamado internamente em dev sem hook_url, retoma direto no banco
        try {
          const admin = createAdminClient();
          const { data: sess } = await admin
            .from("flow_sessions")
            .select("workspace_id, community_id, plataforma, usuario_externo_id, estado")
            .eq("id", body.session_id!)
            .maybeSingle();

          if (sess && sess.estado === "aguardando_evento") {
            const resumed = await resumeFlowSessionByEvent(admin, {
              workspaceId: sess.workspace_id,
              sessionId: body.session_id!,
              eventType: "payment_confirmed",
              reference,
              eventId,
              paidAt,
            });
            if (resumed.ok && sess.plataforma === "telegram") {
              await deliverTelegramFlowEffects(
                admin,
                sess.community_id,
                sess.usuario_externo_id,
                resumed.effects,
                body.session_id
              );
            }
          }
        } catch {
          // Silencioso em ambiente sem Supabase
        }
      })();
    }, delayMs);
  }

  return NextResponse.json({
    ok: true,
    reference,
    pix_code: fakePixCode,
    checkout_url: checkoutUrl,
    expires_at: expiresAt,
    message: `Cobrança de teste ${reference} gerada! Pagamento fictício será confirmado em ~${Math.round(delayMs / 1000)}s.`,
  });
}
