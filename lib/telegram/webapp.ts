import crypto from "node:crypto";

export interface TelegramWebAppUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface VerifiedWebAppInitData {
  ok: boolean;
  user?: TelegramWebAppUser;
  authDate?: number;
  error?: string;
}

/**
 * Valida initData de Telegram Mini App usando HMAC-SHA256 com chave derivada de "WebAppData".
 */
export function verifyTelegramWebAppInitData(
  rawInitData: string,
  botToken: string,
  maxAgeSeconds = 3600
): VerifiedWebAppInitData {
  const params = new URLSearchParams(rawInitData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) {
    return { ok: false, error: "Assinatura initData ausente ou inválida." };
  }

  const authDate = Number(params.get("auth_date") ?? 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authDate || nowSec - authDate > maxAgeSeconds) {
    return { ok: false, error: "Sessão do Mini App expirada." };
  }

  const pairs: string[] = [];
  for (const [k, v] of params.entries()) {
    if (k === "hash") continue;
    pairs.push(`${k}=${v}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join("\n");

  const secretKey = crypto
    .createHmac("sha256", "WebAppData")
    .update(botToken)
    .digest();

  const computedHex = crypto
    .createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");

  const bufA = Buffer.from(computedHex, "hex");
  const bufB = Buffer.from(hash.toLowerCase(), "hex");
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return { ok: false, error: "Assinatura WebAppData inválida." };
  }

  let user: TelegramWebAppUser | undefined;
  const rawUser = params.get("user");
  if (rawUser) {
    try {
      user = JSON.parse(rawUser) as TelegramWebAppUser;
    } catch {
      user = undefined;
    }
  }

  return { ok: true, user, authDate };
}
