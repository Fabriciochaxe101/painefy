import crypto from "node:crypto";
import { z } from "zod";
import { ROUTES, sanitizeRedirectTo } from "@/lib/routes";
import { timingSafeEqualStr } from "@/lib/security/crypto";

const statePayloadSchema = z.object({
  w: z.string().uuid(),
  r: z.string(),
  exp: z.number(),
});

function getStateSecret(): string {
  return (
    process.env.BOT_TOKENS_ENCRYPTION_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.DISCORD_CLIENT_SECRET ||
    "painefy-fallback-oauth-state-secret"
  );
}

export function signDiscordOAuthState(input: {
  workspaceId: string;
  returnTo?: string | null;
}): string {
  const safeReturnTo = sanitizeRedirectTo(input.returnTo, ROUTES.comunidades);
  const payload = {
    w: input.workspaceId,
    r: safeReturnTo,
    exp: Date.now() + 60 * 60 * 1000, // 1 hora
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", getStateSecret())
    .update(encoded)
    .digest("base64url");

  return `${encoded}.${sig}`;
}

export function verifyDiscordOAuthState(
  rawState: string | null | undefined
): { workspaceId: string; returnTo: string } | null {
  if (!rawState) return null;

  // Compatibilidade caso chegue apenas UUID legado
  if (z.string().uuid().safeParse(rawState).success) {
    return { workspaceId: rawState, returnTo: ROUTES.comunidades };
  }

  const parts = rawState.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getStateSecret())
    .update(encoded)
    .digest("base64url");

  if (!timingSafeEqualStr(sig, expectedSig)) return null;

  try {
    const rawJson = Buffer.from(encoded, "base64url").toString("utf8");
    const parsed = statePayloadSchema.safeParse(JSON.parse(rawJson));
    if (!parsed.success) return null;
    if (Date.now() > parsed.data.exp) return null;

    return {
      workspaceId: parsed.data.w,
      returnTo: sanitizeRedirectTo(parsed.data.r, ROUTES.comunidades),
    };
  } catch {
    return null;
  }
}
