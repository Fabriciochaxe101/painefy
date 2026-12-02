import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { processPendingTelegramOutbox } from "@/lib/adapters/telegram";
import { timingSafeEqualStr } from "@/lib/security/crypto";

export const dynamic = "force-dynamic";

async function handleProcess(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!cronSecret || !token || !timingSafeEqualStr(token, cronSecret)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const result = await processPendingTelegramOutbox(admin, 50);
  return NextResponse.json({ ok: true, ...result });
}

export async function POST(request: Request) {
  return handleProcess(request);
}

export async function GET(request: Request) {
  return handleProcess(request);
}
