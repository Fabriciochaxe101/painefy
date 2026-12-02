import { NextResponse } from "next/server";
import { Bot } from "grammy";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  markWorkspaceOnboardingCompleted,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import {
  encryptSecret,
  generateWebhookSecret,
  hashSecretSha256,
} from "@/lib/security/crypto";
import {
  inspectTelegramCommunityHealth,
  syncTelegramBotCommands,
  TELEGRAM_ALLOWED_UPDATES,
} from "@/lib/adapters/telegram";
import { enforcePlanQuota } from "@/lib/billing/saas";

const connectTelegramSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  botToken: z
    .string()
    .trim()
    .regex(/^\d+:[A-Za-z0-9_-]{20,}$/, "Token do BotFather inválido."),
  replaceExistingWebhook: z.boolean().optional().default(false),
});

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = connectTelegramSchema.safeParse(json);
  if (!parsed.success) {
    const flat = parsed.error.flatten().fieldErrors;
    return NextResponse.json(
      {
        error:
          flat.botToken?.[0] ??
          flat.workspaceId?.[0] ??
          "Dados inválidos para conectar bot do Telegram.",
      },
      { status: 400 }
    );
  }

  const role = await verifyWorkspaceRole(
    parsed.data.workspaceId,
    user.id,
    "admin"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Sem permissão neste workspace." },
      { status: 403 }
    );
  }

  const bot = new Bot(parsed.data.botToken);
  let me: Awaited<ReturnType<typeof bot.api.getMe>>;
  try {
    me = await bot.api.getMe();
  } catch {
    return NextResponse.json(
      {
        error:
          "Token rejeitado pelo Telegram. Confira o token gerado pelo @BotFather.",
      },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const botDisplayName = me.first_name || me.username || "Bot Telegram";

  const { data: existing } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("platform", "telegram")
    .eq("external_id", String(me.id))
    .maybeSingle();

  if (existing && existing.workspace_id !== parsed.data.workspaceId) {
    return NextResponse.json(
      { error: "Este bot do Telegram já está conectado em outro workspace." },
      { status: 409 }
    );
  }

  // Verifica antes de gravar/sobrescrever se o bot já tem webhook ativo de outro serviço externo
  const appOrigin = (
    process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin
  ).replace(/\/+$/, "");

  if (!parsed.data.replaceExistingWebhook) {
    const currentWebhook = await bot.api.getWebhookInfo().catch(() => null);
    const activeExternalUrl = currentWebhook?.url?.trim() || "";
    const belongsToPainefy =
      activeExternalUrl.startsWith(`${appOrigin}/api/telegram/`);
    if (activeExternalUrl && !belongsToPainefy) {
      return NextResponse.json(
        {
          code: "telegram_webhook_conflict",
          existingWebhookUrl: activeExternalUrl,
          error: `Este bot Telegram já possui um webhook ativo em outro serviço (${activeExternalUrl}). Confirme se deseja substituí-lo pelo Painefy.`,
        },
        { status: 409 }
      );
    }
  }

  if (!existing) {
    const quota = await enforcePlanQuota(
      admin,
      parsed.data.workspaceId,
      "community"
    );
    if (!quota.allowed) {
      return NextResponse.json({ error: quota.error }, { status: 403 });
    }
  }

  const { data: community, error: commError } = await admin
    .from("communities")
    .upsert(
      {
        workspace_id: parsed.data.workspaceId,
        platform: "telegram",
        external_id: String(me.id),
        name: `@${me.username ?? botDisplayName}`,
        bot_username: me.username ?? null,
        icon_url: null,
        bot_status: "connecting",
      },
      { onConflict: "platform,external_id" }
    )
    .select("*")
    .single();

  if (commError || !community) {
    return NextResponse.json(
      { error: "Não foi possível salvar a comunidade do Telegram." },
      { status: 500 }
    );
  }

  const webhookSecret = generateWebhookSecret();
  const webhookSecretHash = hashSecretSha256(webhookSecret);
  const encryptedToken = encryptSecret(parsed.data.botToken);

  const { error: secretError } = await admin.from("community_secrets").upsert(
    {
      community_id: community.id,
      encrypted_bot_token: encryptedToken,
      webhook_secret_hash: webhookSecretHash,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "community_id" }
  );

  if (secretError) {
    return NextResponse.json(
      { error: "Falha ao armazenar token criptografado no servidor." },
      { status: 500 }
    );
  }

  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin
  ).replace(/\/+$/, "");

  const webhookUrl = `${appUrl}/api/telegram/${community.id}`;
  let webhookRegistered = false;
  let webhookWarning: string | null = null;

  try {
    if (!webhookUrl.startsWith("https://")) {
      webhookWarning =
        "Bot salvo, mas o Telegram exige URL HTTPS pública para ativar o webhook em tempo real.";
    } else {
      await bot.api.setWebhook(webhookUrl, {
        secret_token: webhookSecret,
        allowed_updates: [...TELEGRAM_ALLOWED_UPDATES],
      });
      webhookRegistered = true;
    }

    await admin
      .from("communities")
      .update({
        bot_status: webhookRegistered ? "online" : "offline",
      })
      .eq("id", community.id);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro ao registrar webhook";
    webhookWarning = `Bot salvo, mas o webhook retornou erro: ${msg}`;
    await admin
      .from("communities")
      .update({ bot_status: "error" })
      .eq("id", community.id);
  }

  await markWorkspaceOnboardingCompleted(admin, parsed.data.workspaceId);

  const health = await inspectTelegramCommunityHealth(admin, community.id).catch(
    () => null
  );
  await syncTelegramBotCommands(admin, community.id).catch(() => undefined);

  return NextResponse.json(
    {
      community: {
        ...community,
        bot_status: health?.bot_status ?? (webhookRegistered ? "online" : "offline"),
        health_issues: health?.health_issues ?? [],
      },
      webhookRegistered,
      warning: webhookWarning,
    },
    { status: 201 }
  );
}
