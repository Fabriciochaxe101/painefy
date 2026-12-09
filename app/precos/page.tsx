import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { PricingSection } from "@/components/marketing/PricingSection";

export const metadata: Metadata = {
  title: `Preços e Planos | ${BRAND.name}`,
  description: `Compare os planos Grátis, Criador, Pro e Enterprise do ${BRAND.name} para comunidades Discord e Telegram.`,
};

export default async function PrecosPage() {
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

  return (
    <MarketingShell isAuthenticated={isAuthenticated}>
      <PricingSection isAuthenticated={isAuthenticated} headingAs="h1" />
    </MarketingShell>
  );
}
