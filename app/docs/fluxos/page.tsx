import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";

export const metadata: Metadata = {
  title: `Contrato de Fluxos HTTP & Webhook | ${BRAND.name}`,
  description: `Especificação técnica do contrato JSON, assinatura HMAC X-Painefy-Signature e retomada via webhook de entrada dos Fluxos de Conversa.`,
};

export default function FlowDocsPage() {
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="heading-page text-text-primary">
            Contrato de Integração · Fluxos de Conversa
          </h1>
          <Badge variant="primary">HTTPS + HMAC SHA-256</Badge>
        </div>
        <p className="text-sm leading-relaxed text-text-secondary">
          O {BRAND.name} nunca processa pagamentos nem armazena dados de cartão. O fluxo coleta as respostas do membro, envia uma requisição assinada para o sistema do administrador e exibe o retorno (link de checkout externo ou código Pix Copia e Cola / QR).
        </p>
      </div>

      <Card id="requisicao" padding="lg" className="scroll-mt-24 space-y-4 rounded-3xl">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-accent" />
              <h2 className="heading-section text-text-primary">
                1. Requisição enviada pelo Painefy (passo requisicao_http)
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-text-secondary">
              Método <code className="rounded bg-secondary px-1.5 py-0.5">POST</code>, apenas <code className="rounded bg-secondary px-1.5 py-0.5">HTTPS</code> com proteção SSRF e domínios permitidos do workspace. Timeout de 8s e até 2 tentativas em erros 5xx.
            </p>
            <pre className="overflow-x-auto rounded-2xl border border-border-default bg-primary p-4 font-mono text-xs text-text-primary">
{`Headers:
  Content-Type: application/json
  X-Painefy-Timestamp: 1764440000
  X-Painefy-Signature: sha256=<HMAC_SHA256(secret, "timestamp.corpo_json")>
  X-Painefy-Session: "<session_id>"
  Idempotency-Key: "flow_<session_id>_<passo>"

Body:
{
  "session_id": "uuid-da-sessao",
  "flow_id": "uuid-do-fluxo",
  "platform": "discord",
  "user": {
    "platform_id": "123456789012345678",
    "username": "membro"
  },
  "answers": {
    "nome": "Ana Silva",
    "quantidade": 2
  },
  "idempotency_key": "flow_<session_id>_<passo>",
  "timestamp": 1764440000
}`}
            </pre>
          </Card>

          <Card id="resposta" padding="lg" className="scroll-mt-24 space-y-4 rounded-3xl">
            <h2 className="heading-section text-text-primary">
              2. Resposta esperada do seu sistema (somente JSON, máx. 64 KB)
            </h2>
            <p className="text-xs text-text-secondary">
              Se informar <code className="rounded bg-secondary px-1.5 py-0.5">checkout_url</code>, ela deve usar HTTPS e pertencer aos domínios permitidos. Se informar <code className="rounded bg-secondary px-1.5 py-0.5">pix_code</code>, ele deve ser um BR Code válido (iniciando em <code className="rounded bg-secondary px-1.5 py-0.5">000201</code>) e o QR Code será gerado no servidor. HTML não é aceito.
            </p>
            <pre className="overflow-x-auto rounded-2xl border border-border-default bg-primary p-4 font-mono text-xs text-text-primary">
{`// Sucesso:
{
  "ok": true,
  "reference": "PED-2026-0091",
  "pix_code": "00020126580014BR.GOV.BCB.PIX...",
  "checkout_url": "https://checkout.seudominio.com/p/PED-2026-0091",
  "expires_at": "2026-11-29T23:59:00Z",
  "message": "Cobrança gerada! Válida por 15 minutos."
}

// Erro controlado:
{
  "ok": false,
  "error_code": "OUT_OF_STOCK",
  "user_message": "Este lote esgotou no momento."
}`}
            </pre>
          </Card>

          <Card id="webhook" padding="lg" className="scroll-mt-24 space-y-4 rounded-3xl">
            <h2 className="heading-section text-text-primary">
              3. Confirmação externa (retomar passo aguardar_evento via Webhook de entrada)
            </h2>
            <p className="text-xs text-text-secondary">
              Quando seu sistema externo confirmar o pagamento ou aprovação, faça um <code className="rounded bg-secondary px-1.5 py-0.5">POST /api/hooks/&lt;HOOK_ID&gt;</code> configurado com a ação <code className="rounded bg-secondary px-1.5 py-0.5">flow_resume</code> (token Bearer + cabeçalho opcional <code className="rounded bg-secondary px-1.5 py-0.5">X-Painefy-Signature</code>). A idempotência é garantida por <code className="rounded bg-secondary px-1.5 py-0.5">(session_id, event_id)</code>.
            </p>
            <pre className="overflow-x-auto rounded-2xl border border-border-default bg-primary p-4 font-mono text-xs text-text-primary">
{`POST /api/hooks/<HOOK_ID>
Authorization: Bearer <INBOUND_HOOK_TOKEN>
Content-Type: application/json

{
  "event": "payment_confirmed",
  "session_id": "uuid-da-sessao",
  "reference": "PED-2026-0091",
  "event_id": "evt_unico_99128",
  "paid_at": "2026-11-29T23:45:10Z"
}`}
            </pre>
          </Card>

          <Card id="exemplo" padding="lg" className="scroll-mt-24 space-y-4 rounded-3xl">
            <h2 className="heading-section text-text-primary">
              4. Exemplo completo em Next.js + Verificação de Assinatura (Node.js)
            </h2>
            <p className="text-xs text-text-secondary">
              Implementação de referência para seu site externo validar <code className="rounded bg-secondary px-1.5 py-0.5">X-Painefy-Signature</code>, criar a cobrança no seu gateway e notificar o Painefy quando confirmar:
            </p>
            <pre className="overflow-x-auto rounded-2xl border border-border-default bg-primary p-4 font-mono text-xs text-text-primary">
{`// app/api/painefy-checkout/route.ts (seu site externo em Next.js)
import crypto from "node:crypto";
import { NextResponse } from "next/server";

function verifyPainefySignature(
  secret: string,
  timestampHeader: string | null,
  rawBody: string,
  signatureHeader: string | null
): boolean {
  if (!secret || !timestampHeader || !signatureHeader) return false;
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
    return false;
  }
  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", secret)
      .update(\`\${timestampHeader}.\${rawBody}\`)
      .digest("hex");
  const a = Buffer.from(signatureHeader.trim());
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  const rawBody = await req.text();
  const ok = verifyPainefySignature(
    process.env.PAINEFY_FLOW_SECRET!,
    req.headers.get("x-painefy-timestamp"),
    rawBody,
    req.headers.get("x-painefy-signature")
  );
  if (!ok) {
    return NextResponse.json(
      { ok: false, error_code: "INVALID_SIGNATURE", user_message: "Assinatura inválida." },
      { status: 401 }
    );
  }

  const body = JSON.parse(rawBody) as {
    session_id: string;
    answers: Record<string, unknown>;
    idempotency_key: string;
  };

  // Crie o pedido no seu gateway externo:
  const pedido = await meuGateway.criarCobranca({
    externalRef: body.session_id,
    idempotencyKey: body.idempotency_key,
    cliente: body.answers,
  });

  return NextResponse.json({
    ok: true,
    reference: pedido.reference,
    pix_code: pedido.pixCopyPaste,
    checkout_url: pedido.checkoutUrl,
    expires_at: pedido.expiresAt,
    message: "Pague via Pix ou use o botão Abrir checkout.",
  });
}

// Quando o seu gateway confirmar o pagamento no seu webhook:
export async function notificarPagamentoConfirmado(params: {
  sessionId: string;
  reference: string;
  eventId: string;
}) {
  await fetch(process.env.PAINEFY_INBOUND_HOOK_URL!, {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${process.env.PAINEFY_INBOUND_HOOK_TOKEN!}\`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      event: "payment_confirmed",
      session_id: params.sessionId,
      reference: params.reference,
      event_id: params.eventId,
      paid_at: new Date().toISOString(),
    }),
  });
}`}
            </pre>
          </Card>
    </div>
  );
}
