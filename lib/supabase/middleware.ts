import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { ROUTES } from "@/lib/routes";
import { hasSupabaseAuthCookie } from "./auth-cookie";

const PUBLIC_EXACT_PATHS = new Set<string>([
  ROUTES.home,
  ROUTES.login,
  ROUTES.status,
  ROUTES.precos,
  ROUTES.recursos,
  ROUTES.changelog,
  ROUTES.contato,
  ROUTES.termos,
  ROUTES.privacidade,
  ROUTES.cookies,
  "/sitemap.xml",
  "/robots.txt",
]);

const PUBLIC_PREFIX_PATHS = [
  ROUTES.authCallback,
  "/api/",
  "/convite/",
  "/privacidade/",
  ROUTES.docs,
];

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname)) return true;
  if (pathname === "/api") return true;
  return PUBLIC_PREFIX_PATHS.some((prefix) => pathname.startsWith(prefix));
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const pathname = request.nextUrl.pathname;

  // Se o ambiente ainda não tiver variáveis do Supabase configuradas,
  // mantém rotas públicas funcionando sem quebrar a inicialização local.
  if (!url || !anonKey) {
    if (!isPublicPath(pathname)) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = ROUTES.login;
      return NextResponse.redirect(loginUrl);
    }
    return supabaseResponse;
  }

  // Fast-path sem consulta ao Supabase Auth quando não existe cookie de sessão (`sb-*`).
  // Evita chamadas redundantes ao Auth em webhooks, crons, healthchecks, bots e visitantes públicos.
  if (!hasSupabaseAuthCookie(request.cookies.getAll())) {
    if (!isPublicPath(pathname)) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = ROUTES.login;
      const originalTarget = `${pathname}${request.nextUrl.search}`;
      loginUrl.searchParams.set("redirectTo", originalTarget);
      return NextResponse.redirect(loginUrl);
    }
    return supabaseResponse;
  }

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(
        cookiesToSet: Array<{
          name: string;
          value: string;
          options?: CookieOptions;
        }>
      ) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !isPublicPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = ROUTES.login;
    const originalTarget = `${pathname}${request.nextUrl.search}`;
    loginUrl.searchParams.set("redirectTo", originalTarget);
    return NextResponse.redirect(loginUrl);
  }

  if (user && pathname === ROUTES.login) {
    const painelUrl = request.nextUrl.clone();
    painelUrl.pathname = ROUTES.painel;
    painelUrl.searchParams.delete("redirectTo");
    return NextResponse.redirect(painelUrl);
  }

  return supabaseResponse;
}
