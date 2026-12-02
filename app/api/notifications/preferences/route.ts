import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";

const EVENT_TYPES = [
  "bot_offline",
  "token_invalid",
  "payment_failed",
  "health_warning",
  "data_request",
  "billing",
] as const;

const updateSchema = z.object({
  preferences: z
    .array(
      z.object({
        event_type: z.enum(EVENT_TYPES),
        in_app_enabled: z.boolean(),
        email_enabled: z.boolean(),
      })
    )
    .min(1),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("notification_preferences")
    .select("event_type, in_app_enabled, email_enabled")
    .eq("workspace_id", ctx.workspace.id)
    .eq("user_id", ctx.userId);

  const byType = new Map(
    (data ?? []).map((row) => [row.event_type as string, row])
  );

  const preferences = EVENT_TYPES.map((eventType) => {
    const existing = byType.get(eventType);
    return {
      event_type: eventType,
      in_app_enabled: existing?.in_app_enabled ?? true,
      email_enabled: existing?.email_enabled ?? true,
    };
  });

  return NextResponse.json({ preferences });
}

export async function PUT(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const supabase = await createClient();
  const nowIso = new Date().toISOString();

  const rows = parsed.data.preferences.map((pref) => ({
    workspace_id: ctx.workspace.id,
    user_id: ctx.userId,
    event_type: pref.event_type,
    in_app_enabled: pref.in_app_enabled,
    email_enabled: pref.email_enabled,
    updated_at: nowIso,
  }));

  const { error } = await supabase
    .from("notification_preferences")
    .upsert(rows, { onConflict: "workspace_id,user_id,event_type" });

  if (error) {
    return NextResponse.json(
      { error: "Erro ao salvar preferências." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
