import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { processPendingTelegramOutbox } from "@/lib/adapters/telegram";
import { timingSafeEqualStr } from "@/lib/security/crypto";
import { reportError } from "@/lib/observability/sentry";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!cronSecret || !token || !timingSafeEqualStr(token, cronSecret)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  const admin = createAdminClient();
  try {
    const result = await processPendingTelegramOutbox(admin, 25);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    await reportError(
      {
        source: "cron",
        message: "Erro ao drenar fila outbox Telegram",
        error: err,
      },
      admin
    );
    return NextResponse.json(
      { error: "Falha ao processar fila outbox." },
      { status: 500 }
    );
  }
}
