import crypto from "node:crypto";

export const TELEGRAM_ALLOWED_LOGIN_FIELDS = [
  "auth_date",
  "first_name",
  "id",
  "last_name",
  "photo_url",
  "username",
] as const;

export function verifyTelegramLoginHash(
  params: URLSearchParams,
  botToken: string,
  receivedHash: string
): boolean {
  const pairs: string[] = [];
  for (const key of TELEGRAM_ALLOWED_LOGIN_FIELDS) {
    const val = params.get(key);
    if (val !== null && val !== "") {
      pairs.push(`${key}=${val}`);
    }
  }
  pairs.sort();
  const dataCheckString = pairs.join("\n");

  const secretKey = crypto.createHash("sha256").update(botToken).digest();
  const computedHex = crypto
    .createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");

  const bufComputed = Buffer.from(computedHex, "hex");
  const bufReceived = Buffer.from(receivedHash.toLowerCase(), "hex");
  if (bufComputed.length !== bufReceived.length) return false;
  return crypto.timingSafeEqual(bufComputed, bufReceived);
}
