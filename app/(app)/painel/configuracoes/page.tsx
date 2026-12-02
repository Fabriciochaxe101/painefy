import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { ROUTES } from "@/lib/routes";
import { SettingsClient } from "@/components/configuracoes/SettingsClient";

export const dynamic = "force-dynamic";

export default async function ConfiguracoesPage({
  searchParams,
}: {
  searchParams: Promise<{ telegram?: string; erro?: string }>;
}) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  const sp = await searchParams;
  const admin = createAdminClient();
  const { data: telegramIdentity } = await admin
    .from("user_identities")
    .select("provider_user_id, username, display_name")
    .eq("user_id", ctx.userId)
    .eq("provider", "telegram")
    .maybeSingle();

  let urlFeedback: { type: "success" | "error"; message: string } | null = null;
  if (sp.telegram === "vinculado") {
    urlFeedback = {
      type: "success",
      message: "Sua conta do Telegram foi vinculada com sucesso!",
    };
  } else if (sp.erro === "telegram_em_uso") {
    urlFeedback = {
      type: "error",
      message: "Esta conta do Telegram já está vinculada a outro usuário.",
    };
  }

  return (
    <SettingsClient
      initialWorkspace={ctx.workspace}
      currentUserId={ctx.userId}
      currentRole={ctx.role}
      linkedTelegram={telegramIdentity ?? null}
      urlFeedback={urlFeedback}
    />
  );
}
