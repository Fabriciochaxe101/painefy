import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const rawToken = process.env.TELEGRAM_LOGIN_BOT_TOKEN?.trim() || "";
  const colonIdx = rawToken.indexOf(":");
  const rawId = colonIdx > 0 ? rawToken.slice(0, colonIdx).trim() : "";
  const botId = /^\d+$/.test(rawId) ? rawId : null;
  const botUsername =
    process.env.NEXT_PUBLIC_TELEGRAM_LOGIN_BOT_USERNAME?.trim().replace(/^@/, "") ||
    null;

  return NextResponse.json({
    configured: Boolean(botId),
    botId,
    botUsername,
  });
}
