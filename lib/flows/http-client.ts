import { validateSafeWebhookUrl } from "@/lib/security/ssrf";
import {
  FLOW_LIMITS,
  generatePixQrPngBuffer,
  isValidBrCode,
  sanitizeExternalFlowResponseWithValidator,
  signFlowPayload,
  verifyPainefySignature,
  type ExternalChargeError,
  type ExternalChargeResponse,
  type ParsedExternalHttpResponse,
} from "@/lib/flows/pure";

export {
  generatePixQrPngBuffer,
  isValidBrCode,
  signFlowPayload,
  verifyPainefySignature,
  type ExternalChargeError,
  type ExternalChargeResponse,
  type ParsedExternalHttpResponse,
};

/**
 * Verifica proteção SSRF + lista de domínios permitidos do workspace.
 */
export async function isUrlAllowedForFlow(
  rawUrl: string,
  allowedDomains: string[]
): Promise<{ safe: true; url: URL } | { safe: false; reason: string }> {
  const ssrfCheck = await validateSafeWebhookUrl(rawUrl);
  if (!ssrfCheck.safe) {
    return ssrfCheck;
  }

  const cleanAllowed = allowedDomains
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);

  if (cleanAllowed.length === 0) {
    return {
      safe: false,
      reason:
        "Nenhum domínio permitido configurado para requisições HTTP externas.",
    };
  }

  const host = ssrfCheck.url.hostname.toLowerCase();
  const matched = cleanAllowed.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
  if (!matched) {
    return {
      safe: false,
      reason: `Domínio "${host}" não consta na lista de domínios permitidos do workspace.`,
    };
  }

  return { safe: true, url: ssrfCheck.url };
}

export async function sanitizeExternalFlowResponse(
  rawText: string,
  allowedDomains: string[]
): Promise<ParsedExternalHttpResponse> {
  return sanitizeExternalFlowResponseWithValidator(
    rawText,
    allowedDomains,
    isUrlAllowedForFlow
  );
}

export interface FlowHttpContractPayload {
  session_id: string;
  flow_id: string;
  platform: "discord" | "telegram";
  user: {
    platform_id: string;
    username: string | null;
  };
  answers: Record<string, unknown>;
  idempotency_key: string;
  timestamp: number;
}

export async function executeFlowHttpRequest(input: {
  url: string;
  allowedDomains: string[];
  signingSecret: string;
  bodyTemplate?: Record<string, unknown>;
  contract: Omit<FlowHttpContractPayload, "timestamp">;
}): Promise<ParsedExternalHttpResponse> {
  const urlCheck = await isUrlAllowedForFlow(input.url, input.allowedDomains);
  if (!urlCheck.safe) {
    throw new Error(urlCheck.reason);
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const fullBody: Record<string, unknown> = {
    ...(input.bodyTemplate ?? {}),
    ...input.contract,
    timestamp,
  };
  const bodyJson = JSON.stringify(fullBody);
  const signature = signFlowPayload(input.signingSecret, timestamp, bodyJson);

  let lastError: Error | null = null;
  // Até 2 tentativas em erros 5xx ou falha de rede
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(urlCheck.url.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Painefy-Signature": signature,
          "X-Painefy-Timestamp": String(timestamp),
          "X-Painefy-Session": input.contract.session_id,
          "Idempotency-Key": input.contract.idempotency_key,
          Accept: "application/json",
        },
        body: bodyJson,
        signal: AbortSignal.timeout(FLOW_LIMITS.httpTimeoutMs),
        redirect: "error",
      });

      if (res.status >= 500 && attempt < 2) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }

      const contentType = res.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        throw new Error(
          `Sistema externo respondeu com Content-Type inválido (${contentType || "desconhecido"}); apenas JSON é aceito.`
        );
      }

      const rawText = await res.text();
      if (!res.ok) {
        try {
          const parsedErr = await sanitizeExternalFlowResponse(
            rawText,
            input.allowedDomains
          );
          if (!parsedErr.ok) return parsedErr;
        } catch {
          // Segue para erro HTTP padrão
        }
        throw new Error(`Sistema externo retornou HTTP ${res.status}.`);
      }

      return await sanitizeExternalFlowResponse(rawText, input.allowedDomains);
    } catch (err) {
      lastError =
        err instanceof Error ? err : new Error("Falha ao chamar sistema externo.");
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

  throw lastError ?? new Error("Falha ao chamar sistema externo.");
}
