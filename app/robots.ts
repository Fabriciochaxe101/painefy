import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (
    process.env.NEXT_PUBLIC_APP_URL || "https://painefy.com"
  ).replace(/\/+$/, "");

  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/precos",
          "/recursos",
          "/docs",
          "/status",
          "/changelog",
          "/contato",
          "/termos",
          "/privacidade",
          "/cookies",
          "/login",
        ],
        disallow: [
          "/painel",
          "/painel/",
          "/api",
          "/api/",
          "/admin",
          "/admin/",
          "/onboarding",
          "/convite/",
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
