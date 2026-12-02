import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { inboundHookActionSchema } from "@/lib/hooks/inbound";

const createHookSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Informe um nome com pelo menos 2 caracteres.")
    .max(80),
  action: inboundHookActionSchema,
  enabled: z.boolean().optional().default(true),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const [{ data: hooks }, { data: communities }] = await Promise.all([
    admin
      .from("inbound_hooks")
      .select(
        "id, name, token_prefix, action, enabled, calls_count, last_called_at, created_at"
      )
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: false }),
    admin
      .from("communities")
      .select("id, name, platform")
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: true }),
  ]);

  const commIds = (communities ?? []).map((c) => c.id);
  let channels: Array<Record<string, unknown>> = [];
  if (commIds.length > 0) {
    const { data: chRows } = await admin
      .from("channels")
      .select("id, community_id, name, type")
      .in("community_id", commIds)
      .order("name", { ascending: true });
    channels = chRows ?? [];
  }

  const hookIds = (hooks ?? []).map((h) => h.id);
  let logs: Array<Record<string, unknown>> = [];
  if (hookIds.length > 0) {
    const { data: logRows } = await admin
      .from("inbound_hook_logs")
      .select("id, hook_id, status, payload, result, error, created_at")
      .in("hook_id", hookIds)
      .order("created_at", { ascending: false })
      .limit(40);
    logs = logRows ?? [];
  }

  return NextResponse.json({
    hooks: hooks ?? [],
    logs,
    communities: communities ?? [],
    channels,
  });
}

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, "admin");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = createHookSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const rawToken = `hk_live_${crypto.randomBytes(24).toString("hex")}`;
  const tokenPrefix = rawToken.slice(0, 16);
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");

  const admin = createAdminClient();
  const { data: hook, error } = await admin
    .from("inbound_hooks")
    .insert({
      workspace_id: ctx.workspace.id,
      name: parsed.data.name,
      token_hash: tokenHash,
      token_prefix: tokenPrefix,
      action: parsed.data.action,
      enabled: parsed.data.enabled,
    })
    .select(
      "id, name, token_prefix, action, enabled, calls_count, last_called_at, created_at"
    )
    .single();

  if (error || !hook) {
    return NextResponse.json(
      { error: "Erro ao criar hook de entrada." },
      { status: 500 }
    );
  }

  return NextResponse.json({ hook, token: rawToken }, { status: 201 });
}
