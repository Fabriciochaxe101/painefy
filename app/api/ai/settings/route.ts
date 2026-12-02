import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import {
  getMonthKey,
  getOrCreateAiSettings,
  resolveWorkspaceAiConnection,
} from "@/lib/ai/provider";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const updateSchema = z.object({
  summary_enabled: z.boolean().optional(),
  spam_check_enabled: z.boolean().optional(),
  reply_suggest_enabled: z.boolean().optional(),
  faq_enabled: z.boolean().optional(),
  translate_enabled: z.boolean().optional(),
  faq_channel_id: z.string().uuid().nullable().optional(),
  monthly_limit_calls: z.number().int().min(10).max(100000).optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const [canManageKey, admin] = await Promise.all([
    verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin"),
    Promise.resolve(createAdminClient()),
  ]);

  const [settings, { summary: connection }] = await Promise.all([
    getOrCreateAiSettings(admin, ctx.workspace.id),
    resolveWorkspaceAiConnection(admin, ctx.workspace.id),
  ]);
  const monthKey = getMonthKey();

  const [{ data: usage }, { data: communities }] = await Promise.all([
    admin
      .from("ai_usage")
      .select("*")
      .eq("workspace_id", ctx.workspace.id)
      .eq("month_key", monthKey)
      .maybeSingle(),
    admin
      .from("communities")
      .select("id, name, platform, ai_enabled")
      .eq("workspace_id", ctx.workspace.id),
  ]);

  const commIds = (communities ?? []).map((c) => c.id);
  let channels: Array<Record<string, unknown>> = [];
  if (commIds.length > 0) {
    const { data: ch } = await admin
      .from("channels")
      .select("id, name, community_id")
      .in("community_id", commIds);
    channels = ch ?? [];
  }

  return NextResponse.json({
    configured: connection.configured && connection.status === "conectada",
    connection,
    canManageKey: Boolean(canManageKey),
    settings,
    usage: usage ?? {
      month_key: monthKey,
      calls_count: 0,
      input_tokens: 0,
      output_tokens: 0,
    },
    communities: communities ?? [],
    channels,
  });
}

export async function PATCH(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin");
  if (!role) {
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem alterar configurações de IA." },
      { status: 403 }
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = updateSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  await getOrCreateAiSettings(admin, ctx.workspace.id);

  const tryingToEnableFeature =
    parsed.data.summary_enabled === true ||
    parsed.data.spam_check_enabled === true ||
    parsed.data.reply_suggest_enabled === true ||
    parsed.data.faq_enabled === true ||
    parsed.data.translate_enabled === true;

  if (tryingToEnableFeature) {
    const { summary } = await resolveWorkspaceAiConnection(
      admin,
      ctx.workspace.id
    );
    if (!summary.configured || summary.status !== "conectada") {
      return NextResponse.json(
        {
          code: "ia_nao_configurada",
          error:
            "Conecte e valide sua própria chave de IA antes de ativar qualquer recurso.",
        },
        { status: 400 }
      );
    }
  }

  const { data: updated, error } = await admin
    .from("ai_settings")
    .update({
      ...parsed.data,
      updated_at: new Date().toISOString(),
    })
    .eq("workspace_id", ctx.workspace.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "ai_settings.updated",
    targetType: "ai_settings",
    targetId: ctx.workspace.id,
    metadata: { keys: Object.keys(parsed.data) },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ settings: updated });
}
