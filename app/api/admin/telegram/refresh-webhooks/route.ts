import { NextResponse } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  getTelegramBotForCommunity,
  inspectTelegramCommunityHealth,
  TELEGRAM_ALLOWED_UPDATES,
} from "@/lib/adapters/telegram";
import { rotateTelegramWebhookSecret } from "@/lib/adapters/telegram-webhook";
import { invalidateAdminDashboardCache } from "@/lib/admin/cache";
import { reportError } from "@/lib/observability/sentry";

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: appAdmin } = await admin
    .from("app_admins")
    .select("role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!appAdmin) {
    return NextResponse.json({ error: "Acesso restrito." }, { status: 403 });
  }

  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin
  ).replace(/\/+$/, "");

  if (!appUrl.startsWith("https://")) {
    return NextResponse.json(
      {
        error:
          "NEXT_PUBLIC_APP_URL precisa ser HTTPS para registrar webhooks no Telegram.",
      },
      { status: 400 }
    );
  }

  const { data: tgCommunities } = await admin
    .from("communities")
    .select("id, name")
    .eq("platform", "telegram");

  const results: Array<{
    communityId: string;
    name: string;
    ok: boolean;
    error?: string;
  }> = [];

  for (const comm of tgCommunities ?? []) {
    try {
      const bot = await getTelegramBotForCommunity(admin, comm.id);
      const webhookUrl = `${appUrl}/api/telegram/${comm.id}`;

      await rotateTelegramWebhookSecret({
        botApi: bot.api,
        admin: admin as never,
        communityId: comm.id,
        webhookUrl,
        allowedUpdates: TELEGRAM_ALLOWED_UPDATES,
      });

      await inspectTelegramCommunityHealth(admin, comm.id).catch(() => undefined);
      results.push({ communityId: comm.id, name: comm.name, ok: true });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Erro ao atualizar webhook";
      await reportError(
        {
          source: "web",
          communityId: comm.id,
          message: `Falha no refresh de webhook Telegram: ${msg}`,
          error: err,
        },
        admin
      );
      results.push({
        communityId: comm.id,
        name: comm.name,
        ok: false,
        error: msg,
      });
    }
  }

  invalidateAdminDashboardCache();

  return NextResponse.json({
    total: results.length,
    updated: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  });
}
