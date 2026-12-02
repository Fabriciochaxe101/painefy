import type { ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { DocsSidebar } from "@/components/marketing/DocsSidebar";
import { HelpProvider } from "@/components/help/HelpContext";

export default async function DocsLayout({
  children,
}: {
  children: ReactNode;
}) {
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
    <HelpProvider>
      <MarketingShell isAuthenticated={isAuthenticated} surface="surface">
        <div className="px-4 py-8 sm:px-6 sm:py-10 lg:px-10">
          <div className="mx-auto max-w-7xl lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start lg:gap-10">
            <DocsSidebar />
            <div className="min-w-0">{children}</div>
          </div>
        </div>
      </MarketingShell>
    </HelpProvider>
  );
}
