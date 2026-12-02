import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyTelegramLoginHash } from "@/lib/security/telegram-login";
import { ROUTES } from "@/lib/routes";

const MAX_AUTH_AGE_SECONDS = 600; // 10 minutos
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 20;

const rateLimitStore = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (rateLimitStore.get(ip) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX_ATTEMPTS) {
    rateLimitStore.set(ip, recent);
    return true;
  }
  recent.push(now);
  rateLimitStore.set(ip, recent);
  return false;
}

const telegramQuerySchema = z.object({
  id: z.string().regex(/^\d+$/),
  first_name: z.string().min(1),
  last_name: z.string().optional(),
  username: z.string().optional(),
  photo_url: z.string().url().optional(),
  auth_date: z.string().regex(/^\d+$/),
  hash: z.string().regex(/^[0-9a-f]{64}$/i),
});

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;

  const ipHeader =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";

  if (isRateLimited(ipHeader)) {
    return NextResponse.redirect(`${origin}/login?erro=telegram_limite`);
  }

  const botToken = process.env.TELEGRAM_LOGIN_BOT_TOKEN;
  if (!botToken) {
    return NextResponse.redirect(`${origin}/login?erro=telegram`);
  }

  const rawParams = Object.fromEntries(url.searchParams.entries());
  const parsed = telegramQuerySchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.redirect(`${origin}/login?erro=telegram`);
  }

  const data = parsed.data;
  const authDateSec = Number(data.auth_date);
  const nowSec = Math.floor(Date.now() / 1000);

  if (nowSec - authDateSec > MAX_AUTH_AGE_SECONDS || authDateSec > nowSec + 60) {
    return NextResponse.redirect(`${origin}/login?erro=telegram_expirado`);
  }

  const validHash = verifyTelegramLoginHash(url.searchParams, botToken, data.hash);
  if (!validHash) {
    return NextResponse.redirect(`${origin}/login?erro=telegram`);
  }

  const fullName = [data.first_name, data.last_name]
    .filter(Boolean)
    .join(" ")
    .trim();
  const telegramId = data.id;

  try {
    const supabase = await createClient();
    const admin = createAdminClient();

    // 1. Se o usuário já estiver logado, vincula o Telegram à conta atual
    const {
      data: { user: currentUser },
    } = await supabase.auth.getUser();

    if (currentUser) {
      const { data: existingIdentity } = await admin
        .from("user_identities")
        .select("user_id")
        .eq("provider", "telegram")
        .eq("provider_user_id", telegramId)
        .maybeSingle();

      if (existingIdentity && existingIdentity.user_id !== currentUser.id) {
        return NextResponse.redirect(
          `${origin}${ROUTES.configuracoes}?erro=telegram_em_uso`
        );
      }

      await admin.from("user_identities").upsert(
        {
          user_id: currentUser.id,
          provider: "telegram",
          provider_user_id: telegramId,
          username: data.username ?? null,
          display_name: fullName,
          avatar_url: data.photo_url ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,provider" }
      );

      await admin.auth.admin.updateUserById(currentUser.id, {
        user_metadata: {
          ...(currentUser.user_metadata ?? {}),
          telegram_id: telegramId,
          telegram_username: data.username ?? null,
        },
      });

      return NextResponse.redirect(
        `${origin}${ROUTES.configuracoes}?telegram=vinculado`
      );
    }

    // 2. Fluxo de login/cadastro via Telegram
    let targetUserId: string | null = null;
    let targetEmail: string | null = null;

    const { data: mappedIdentity } = await admin
      .from("user_identities")
      .select("user_id")
      .eq("provider", "telegram")
      .eq("provider_user_id", telegramId)
      .maybeSingle();

    if (mappedIdentity) {
      const { data: userLookup } = await admin.auth.admin.getUserById(
        mappedIdentity.user_id
      );
      if (userLookup.user) {
        targetUserId = userLookup.user.id;
        targetEmail = userLookup.user.email ?? null;
      }
    }

    const syntheticEmail = `tg_${telegramId}@telegram.invalid`;

    if (!targetUserId || !targetEmail) {
      const { data: created, error: createError } =
        await admin.auth.admin.createUser({
          email: syntheticEmail,
          email_confirm: true,
          user_metadata: {
            full_name: fullName,
            name: fullName,
            username: data.username ?? null,
            avatar_url: data.photo_url ?? null,
            telegram_id: telegramId,
          },
        });

      if (createError || !created.user) {
        // Caso o e-mail sintético já exista sem entrada em user_identities, busca por página
        const { data: listed } = await admin.auth.admin.listUsers({
          page: 1,
          perPage: 1000,
        });
        const existingByMeta = listed?.users.find(
          (u) =>
            u.email === syntheticEmail ||
            u.user_metadata?.telegram_id === telegramId
        );
        if (!existingByMeta || !existingByMeta.email) {
          return NextResponse.redirect(`${origin}/login?erro=telegram`);
        }
        targetUserId = existingByMeta.id;
        targetEmail = existingByMeta.email;
      } else {
        targetUserId = created.user.id;
        targetEmail = created.user.email ?? syntheticEmail;
      }

      await admin.from("user_identities").upsert(
        {
          user_id: targetUserId,
          provider: "telegram",
          provider_user_id: telegramId,
          username: data.username ?? null,
          display_name: fullName,
          avatar_url: data.photo_url ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,provider" }
      );
    }

    // 3. Gera magic link no servidor e troca por sessão SSR com verifyOtp
    const { data: linkData, error: linkError } =
      await admin.auth.admin.generateLink({
        type: "magiclink",
        email: targetEmail,
      });

    const hashedToken = linkData?.properties?.hashed_token;
    if (linkError || !hashedToken) {
      return NextResponse.redirect(`${origin}/login?erro=telegram`);
    }

    const { error: verifyError } = await supabase.auth.verifyOtp({
      token_hash: hashedToken,
      type: "magiclink",
    });

    if (verifyError) {
      return NextResponse.redirect(`${origin}/login?erro=telegram`);
    }

    // 4. Redireciona para /onboarding somente se não tiver workspace ou onboarding pendente
    const { data: memberships } = await admin
      .from("workspace_members")
      .select("workspace_id, workspaces(onboarding_completed_at)")
      .eq("user_id", targetUserId)
      .order("created_at", { ascending: true })
      .limit(1);

    const first = memberships?.[0];
    if (!first) {
      return NextResponse.redirect(`${origin}${ROUTES.onboarding}`);
    }

    const wsRaw = first.workspaces as
      | { onboarding_completed_at?: string | null }
      | Array<{ onboarding_completed_at?: string | null }>
      | null;
    const ws = Array.isArray(wsRaw) ? wsRaw[0] : wsRaw;

    if (!ws?.onboarding_completed_at) {
      const { count } = await admin
        .from("communities")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", first.workspace_id);
      if ((count ?? 0) === 0) {
        return NextResponse.redirect(`${origin}${ROUTES.onboarding}`);
      }
    }

    return NextResponse.redirect(`${origin}${ROUTES.painel}`);
  } catch (err) {
    console.error("[Telegram Login Callback Error]", err);
    return NextResponse.redirect(`${origin}${ROUTES.login}?erro=telegram`);
  }
}
