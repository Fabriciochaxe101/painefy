import { BRAND } from "../brand.ts";

export interface SendTransactionalEmailInput {
  to: string | string[];
  subject: string;
  title: string;
  preheader?: string;
  paragraphs: string[];
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function buildEmailHtml(input: SendTransactionalEmailInput): string {
  const safeTitle = escapeHtml(input.title);
  const safeBrand = escapeHtml(BRAND.name);
  const paragraphsHtml = input.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">${escapeHtml(p)}</p>`
    )
    .join("");

  const ctaHtml =
    input.ctaLabel && input.ctaUrl
      ? `<div style="margin:24px 0 8px;">
           <a href="${escapeHtml(input.ctaUrl)}" style="display:inline-block;background:#0052ff;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 24px;border-radius:999px;">
             ${escapeHtml(input.ctaLabel)}
           </a>
         </div>`
      : "";

  const footer =
    input.footerNote ??
    `Você recebeu este e-mail automático da plataforma ${BRAND.name}.`;

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${safeTitle}</title>
  </head>
  <body style="margin:0;padding:24px 12px;background:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:24px;padding:32px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.04em;color:#0052ff;text-transform:uppercase;margin-bottom:12px;">
        ${safeBrand}
      </div>
      <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:600;color:#0f172a;">
        ${safeTitle}
      </h1>
      ${paragraphsHtml}
      ${ctaHtml}
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:28px 0 16px;" />
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
        ${escapeHtml(footer)}
      </p>
    </div>
  </body>
</html>`;
}

/**
 * Envia e-mails transacionais em PT-BR via API HTTP da Resend.
 * Nunca falha o fluxo principal caso RESEND_API_KEY não esteja definida em desenvolvimento.
 */
export async function sendTransactionalEmail(
  input: SendTransactionalEmailInput
): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from =
    process.env.RESEND_FROM_EMAIL?.trim() ||
    `${BRAND.name} <noreply@painefy.com>`;

  if (!apiKey) {
    console.info(
      `[Email][Dev-Skip] Assunto="${input.subject}" Para=${
        Array.isArray(input.to) ? input.to.join(",") : input.to
      }`
    );
    return { ok: false, skipped: true };
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: Array.isArray(input.to) ? input.to : [input.to],
        subject: input.subject,
        html: buildEmailHtml(input),
        text: [input.title, "", ...input.paragraphs, input.ctaUrl ?? ""]
          .filter(Boolean)
          .join("\n"),
      }),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      console.error("[Email] Erro Resend:", res.status, txt.slice(0, 200));
      return { ok: false, error: `HTTP ${res.status}` };
    }

    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro ao enviar e-mail.";
    console.error("[Email] Falha de rede:", msg);
    return { ok: false, error: msg };
  }
}
