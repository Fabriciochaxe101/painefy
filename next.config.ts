import type { NextConfig } from "next";

const SECURITY_HEADERS = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const DEFAULT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://telegram.org",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' https: wss://*.supabase.co",
  "frame-src 'self' https://oauth.telegram.org https://telegram.org",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "cdn.discordapp.com" },
      { protocol: "https", hostname: "api.telegram.org" },
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          ...SECURITY_HEADERS,
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: DEFAULT_CSP },
        ],
      },
    ];
  },
  async redirects() {
    return [
      { source: "/inbox", destination: "/painel/inbox", permanent: false },
      { source: "/membros", destination: "/painel/membros", permanent: false },
      { source: "/comandos", destination: "/painel/comandos", permanent: false },
      { source: "/automacoes", destination: "/painel/automacoes", permanent: false },
      { source: "/fluxos", destination: "/painel/fluxos", permanent: false },
      { source: "/tickets", destination: "/painel/tickets", permanent: false },
      { source: "/servidor", destination: "/painel/servidor", permanent: false },
      { source: "/aprovacoes", destination: "/painel/aprovacoes", permanent: false },
      { source: "/comunidades", destination: "/painel/comunidades", permanent: false },
      { source: "/configuracoes", destination: "/painel/configuracoes", permanent: false },
      {
        source: "/configuracoes/:path*",
        destination: "/painel/configuracoes/:path*",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
