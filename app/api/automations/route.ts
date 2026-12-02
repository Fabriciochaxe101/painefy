import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  normalizeAutomationActionsList,
  reactiveAutomationActionSchema,
} from "@/lib/automations/actions";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";

const createAutomationSchema = z.object({
  communityId: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(2).max(100),
  triggerEvent: z.string().trim().min(2),
  conditions: z.record(z.unknown()).default({}),
  actions: z.array(reactiveAutomationActionSchema).min(1).max(25),
  enabled: z.boolean().default(true),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const [{ data: automations }, { data: communities }, { data: logs }] =
    await Promise.all([
      admin
        .from("automations")
        .select("*")
        .eq("workspace_id", ctx.workspace.id)
        .order("created_at", { ascending: false }),
      admin
        .from("communities")
        .select("id, name, platform")
        .eq("workspace_id", ctx.workspace.id)
        .order("created_at", { ascending: true }),
      admin
        .from("events")
        .select("id, type, payload, created_at")
        .eq("workspace_id", ctx.workspace.id)
        .eq("type", "automation.ran")
        .order("created_at", { ascending: false })
        .limit(25),
    ]);

  const commIds = (communities ?? []).map((c) => c.id);
  let channels: Array<Record<string, unknown>> = [];
  if (commIds.length > 0) {
    const { data: chRows } = await admin
      .from("channels")
      .select("id, community_id, name, type")
      .in("community_id", commIds);
    channels = chRows ?? [];
  }

  return NextResponse.json({
    automations: automations ?? [],
    communities: communities ?? [],
    channels,
    logs: logs ?? [],
  });
}

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(
    ctx.workspace.id,
    ctx.userId,
    "moderator"
  );
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = createAutomationSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  if (parsed.data.communityId) {
    const { data: ownedComm } = await admin
      .from("communities")
      .select("id")
      .eq("id", parsed.data.communityId)
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle();

    if (!ownedComm) {
      return NextResponse.json(
        { error: "Comunidade não pertence a este workspace." },
        { status: 404 }
      );
    }
  }

  const { data: automation, error } = await admin
    .from("automations")
    .insert({
      workspace_id: ctx.workspace.id,
      community_id: parsed.data.communityId ?? null,
      name: parsed.data.name,
      trigger_event: parsed.data.triggerEvent,
      conditions: parsed.data.conditions,
      actions: normalizeAutomationActionsList(
        parsed.data.actions as Array<Record<string, unknown>>
      ),
      enabled: parsed.data.enabled,
    })
    .select("*")
    .single();

  if (error || !automation) {
    return NextResponse.json(
      { error: "Erro ao criar automação." },
      { status: 500 }
    );
  }

  return NextResponse.json({ automation }, { status: 201 });
}
