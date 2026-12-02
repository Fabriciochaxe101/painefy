export const AI_PROVIDER_IDS = ["anthropic", "openai", "gemini"] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export type AiConnectionStatus =
  | "nao_configurada"
  | "conectada"
  | "invalida"
  | "desativada";

export type AiErrorCode =
  | "ia_nao_configurada"
  | "ia_invalida"
  | "limite_mensal_atingido"
  | "erro_provedor";

export interface AiProviderMeta {
  id: AiProviderId;
  label: string;
  consoleUrl: string;
  createGuide: string;
  keyPlaceholder: string;
  defaultModel: string;
  suggestedModels: string[];
}

export const AI_PROVIDER_CATALOG: Record<AiProviderId, AiProviderMeta> = {
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    consoleUrl: "https://console.anthropic.com/settings/keys",
    createGuide:
      "Acesse console.anthropic.com, abra API Keys, clique em Create Key e cole a chave sk-ant-... abaixo.",
    keyPlaceholder: "sk-ant-api03-...",
    defaultModel: "claude-sonnet-4-5",
    suggestedModels: [
      "claude-sonnet-4-5",
      "claude-3-7-sonnet-latest",
      "claude-3-5-haiku-latest",
    ],
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    consoleUrl: "https://platform.openai.com/api-keys",
    createGuide:
      "Acesse platform.openai.com/api-keys, clique em Create new secret key e cole a chave sk-... abaixo.",
    keyPlaceholder: "sk-proj-...",
    defaultModel: "gpt-4o-mini",
    suggestedModels: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    consoleUrl: "https://aistudio.google.com/app/apikey",
    createGuide:
      "Acesse aistudio.google.com/app/apikey, crie uma API key no projeto desejado e cole a chave AIza... abaixo.",
    keyPlaceholder: "AIzaSy...",
    defaultModel: "gemini-2.5-flash",
    suggestedModels: [
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "gemini-2.0-flash",
    ],
  },
};

/**
 * Mascara a chave exibindo apenas os 4 últimos caracteres (nunca prefixo ou chave completa).
 */
export function maskApiKeyLast4(rawKey: string | null | undefined): string | null {
  if (!rawKey) return null;
  const clean = rawKey.trim();
  if (clean.length < 4) return null;
  return `••••${clean.slice(-4)}`;
}

/**
 * Extrai os 4 últimos caracteres apenas de máscaras já normalizadas ("••••1234")
 * ou no formato "...XXXX" (4 caracteres após reticências). Caso contrário retorna null.
 */
export function normalizeStoredKeyMask(storedPrefix: string | null | undefined): string | null {
  if (!storedPrefix) return null;
  const clean = storedPrefix.trim();
  if (/^••••[^\s.]{4}$/.test(clean)) return clean;
  const match = clean.match(/\.\.\.([^\s.]{4})$/);
  if (match?.[1]) return `••••${match[1]}`;
  return null;
}

export function getMonthKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function checkMonthlyBudgetThreshold(
  callsSoFar: number,
  monthlyLimit: number
): {
  allowedBeforeCall: boolean;
  shouldNotify80: boolean;
  shouldNotify100AfterCall: boolean;
  nextCount: number;
} {
  const safeLimit = Math.max(1, monthlyLimit);
  if (callsSoFar >= safeLimit) {
    return {
      allowedBeforeCall: false,
      shouldNotify80: false,
      shouldNotify100AfterCall: true,
      nextCount: callsSoFar,
    };
  }
  const nextCount = callsSoFar + 1;
  const threshold80 = Math.max(1, Math.ceil(safeLimit * 0.8));
  return {
    allowedBeforeCall: true,
    shouldNotify80: nextCount >= threshold80 && nextCount < safeLimit,
    shouldNotify100AfterCall: nextCount >= safeLimit,
    nextCount,
  };
}

export function scrubProviderSecrets(raw: string): string {
  return raw
    .replace(/\bsk-ant-[A-Za-z0-9_-]{8,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]{12,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, "[AI_KEY_REDACTED]")
    .replace(/\bBearer\s+[^\s]+/gi, "Bearer [REDACTED]");
}

export function classifyProviderFailure(
  status: number,
  rawMessage: string
): {
  isKeyFailure: boolean;
  reason: "invalid_key" | "insufficient_credits" | "provider_error";
  userSummary: string;
} {
  const cleanMsg = scrubProviderSecrets(rawMessage).slice(0, 220);
  const low = cleanMsg.toLowerCase();

  if (
    status === 401 ||
    status === 403 ||
    /invalid.?api.?key|incorrect api key|authentication|unauthorized|permission denied|api key not valid|expired|revoked/i.test(
      low
    )
  ) {
    return {
      isKeyFailure: true,
      reason: "invalid_key",
      userSummary:
        cleanMsg || "Chave de API inválida, expirada ou revogada pelo provedor.",
    };
  }

  if (
    status === 402 ||
    /credit|billing|insufficient|quota exceeded|balance|payment required/i.test(low)
  ) {
    return {
      isKeyFailure: true,
      reason: "insufficient_credits",
      userSummary:
        cleanMsg || "Saldo ou cota de faturamento esgotada na conta do provedor.",
    };
  }

  return {
    isKeyFailure: false,
    reason: "provider_error",
    userSummary: cleanMsg || `Falha temporária no provedor de IA (HTTP ${status || 500}).`,
  };
}
