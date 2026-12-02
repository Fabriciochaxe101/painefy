import type { Metadata } from "next";
import { APP_CONFIG } from "@/lib/config";
import { createClient } from "@/lib/supabase/server";
import { LandingClient } from "@/components/marketing/LandingClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${APP_CONFIG.name} | Sua comunidade Discord e Telegram em um só lugar`,
  description: APP_CONFIG.description,
  openGraph: {
    title: `${APP_CONFIG.name} | Gestão de Comunidades`,
    description: APP_CONFIG.description,
    type: "website",
    locale: "pt_BR",
    siteName: APP_CONFIG.name,
  },
};

export default async function LandingPage() {
  let isAuthenticated = false;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    isAuthenticated = Boolean(user);
  } catch {
    isAuthenticated = false;
  }

  return <LandingClient isAuthenticated={isAuthenticated} />;
}
