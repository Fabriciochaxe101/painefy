export function hasSupabaseAuthCookie(
  cookies: ReadonlyArray<{ name: string; value?: string }>
): boolean {
  return cookies.some(
    (cookie) => cookie.name.startsWith("sb-") && Boolean(cookie.value)
  );
}
