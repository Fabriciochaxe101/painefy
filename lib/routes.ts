export const ROUTES = {
  home: "/",
  login: "/login",
  onboarding: "/onboarding",
  precos: "/precos",
  recursos: "/recursos",
  docs: "/docs",
  status: "/status",
  changelog: "/changelog",
  contato: "/contato",
  termos: "/termos",
  privacidade: "/privacidade",
  privacidadeDpa: "/privacidade/dpa",
  privacidadeSolicitacoes: "/privacidade/solicitacoes",
  cookies: "/cookies",
  convite: (token: string) => `/convite/${token}`,
  admin: "/admin",
  painel: "/painel",
  inbox: "/painel/inbox",
  membros: "/painel/membros",
  comandos: "/painel/comandos",
  automacoes: "/painel/automacoes",
  fluxos: "/painel/fluxos",
  tickets: "/painel/tickets",
  servidor: "/painel/servidor",
  aprovacoes: "/painel/aprovacoes",
  comunidades: "/painel/comunidades",
  comunidadesMonitoramento: "/painel/comunidades/monitoramento",
  comunidadePermissoes: (id: string) => `/painel/comunidades/${id}/permissoes`,
  configuracoes: "/painel/configuracoes",
  configuracoesEquipe: "/painel/configuracoes/equipe",
  configuracoesAuditoria: "/painel/configuracoes/auditoria",
  configuracoesNotificacoes: "/painel/configuracoes/notificacoes",
  configuracoesPrivacidade: "/painel/configuracoes/privacidade",
  configuracoesPlano: "/painel/configuracoes/plano",
  configuracoesSeguranca: "/painel/configuracoes/seguranca",
  configuracoesDesenvolvedores: "/painel/configuracoes/desenvolvedores",
  configuracoesWebhooks: "/painel/configuracoes/webhooks",
  configuracoesIa: "/painel/configuracoes/ia",
  configuracoesFluxos: "/painel/configuracoes/fluxos",
  authCallback: "/auth/callback",
  discordCallback: "/api/discord/callback",
  telegramAuthCallback: "/api/auth/telegram/callback",
} as const;

const LEGACY_PATH_MAP: Record<string, string> = {
  "/inbox": ROUTES.inbox,
  "/membros": ROUTES.membros,
  "/comandos": ROUTES.comandos,
  "/automacoes": ROUTES.automacoes,
  "/fluxos": ROUTES.fluxos,
  "/tickets": ROUTES.tickets,
  "/servidor": ROUTES.servidor,
  "/aprovacoes": ROUTES.aprovacoes,
  "/comunidades": ROUTES.comunidades,
  "/configuracoes": ROUTES.configuracoes,
  "/configuracoes/desenvolvedores": ROUTES.configuracoesDesenvolvedores,
  "/configuracoes/webhooks": ROUTES.configuracoesWebhooks,
  "/configuracoes/ia": ROUTES.configuracoesIa,
  "/configuracoes/fluxos": ROUTES.configuracoesFluxos,
};

const ALLOWED_REDIRECT_PREFIXES = [
  ROUTES.painel,
  ROUTES.onboarding,
  ROUTES.docs,
  ROUTES.admin,
  "/convite/",
  "/p/",
] as const;

/**
 * Garante que qualquer redirectTo/returnTo seja um caminho interno válido na allowlist,
 * bloqueando URLs absolutas, "//" ou esquemas externos (open redirect).
 */
export function sanitizeRedirectTo(
  raw: string | null | undefined,
  fallback: string = ROUTES.painel
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }

  let pathname: string;
  let search = "";
  try {
    const parsed = new URL(trimmed, "http://localhost");
    if (parsed.origin !== "http://localhost") return fallback;
    pathname = parsed.pathname;
    search = parsed.search;
  } catch {
    return fallback;
  }

  const mapped = LEGACY_PATH_MAP[pathname] ?? pathname;
  const allowed = ALLOWED_REDIRECT_PREFIXES.some(
    (prefix) =>
      mapped === prefix ||
      mapped.startsWith(`${prefix}/`) ||
      (prefix.endsWith("/") && mapped.startsWith(prefix))
  );

  if (!allowed) return fallback;
  return `${mapped}${search}`;
}
