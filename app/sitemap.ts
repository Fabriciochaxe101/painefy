import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = (
    process.env.NEXT_PUBLIC_APP_URL || "https://painefy.com"
  ).replace(/\/+$/, "");

  const now = new Date();
  const routes = [
    { path: "/", priority: 1, freq: "weekly" as const },
    { path: "/precos", priority: 0.9, freq: "weekly" as const },
    { path: "/recursos", priority: 0.9, freq: "weekly" as const },
    { path: "/docs", priority: 0.8, freq: "weekly" as const },
    { path: "/docs/ia", priority: 0.75, freq: "weekly" as const },
    { path: "/docs/fluxos", priority: 0.75, freq: "weekly" as const },
    { path: "/status", priority: 0.6, freq: "daily" as const },
    { path: "/changelog", priority: 0.6, freq: "weekly" as const },
    { path: "/contato", priority: 0.5, freq: "monthly" as const },
    { path: "/termos", priority: 0.4, freq: "monthly" as const },
    { path: "/privacidade", priority: 0.4, freq: "monthly" as const },
    { path: "/privacidade/dpa", priority: 0.3, freq: "monthly" as const },
    { path: "/privacidade/solicitacoes", priority: 0.4, freq: "monthly" as const },
    { path: "/cookies", priority: 0.3, freq: "monthly" as const },
    { path: "/login", priority: 0.5, freq: "monthly" as const },
  ];

  return routes.map((r) => ({
    url: `${baseUrl}${r.path}`,
    lastModified: now,
    changeFrequency: r.freq,
    priority: r.priority,
  }));
}
