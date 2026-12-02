import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { encryptSecret } from "@/lib/security/crypto";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const updateSettingsSchema = z.object({
  dominios_permitidos: z.array(z.string().trim().min(3).max(255)).max(40).optional(),
  aviso_privacidade_padrao: z.string().trim().min(10).max(1000).optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:read"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: settings } = await admin
    .from("workspace_flow_settings")
    .select("workspace_id, dominios_permitidos, aviso_privacidade_padrao, secret_prefix, updated_at")
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  return NextResponse.json({
    settings: settings ?? {
      workspace_id: ctx.workspace.id,
      dominios_permitidos: [],
      aviso_privacidade_padrao:
        "Seus dados informados neste fluxo serão utilizados apenas para processar sua solicitação e apagados após a conclusão ou em até 24 horas.",
      secret_prefix: null,
      updated_at: null,
    },
  });
}

export async function PUT(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:manage"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = updateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Configuração inválida." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const normalizedDomains = (parsed.data.dominios_permitidos ?? [])
    .map((d) =>
      d
        .replace(/^https?:\/\//i, "")
        .split("/")[0]
        .trim()
        .toLowerCase()
    )
    .filter(Boolean);

  const patch: Record<string, unknown> = {
    workspace_id: ctx.workspace.id,
    updated_by: ctx.userId,
    updated_at: new Date().toISOString(),
  };
  if (parsed.data.dominios_permitidos !== undefined) {
    patch.dominios_permitidos = Array.from(new Set(normalizedDomains));
  }
  if (parsed.data.aviso_privacidade_padrao !== undefined) {
    patch.aviso_privacidade_padrao = parsed.data.aviso_privacidade_padrao;
  }

  const { data: updated, error } = await admin
    .from("workspace_flow_settings")
    .upsert(patch, { onConflict: "workspace_id" })
    .select("workspace_id, dominios_permitidos, aviso_privacidade_padrao, secret_prefix, updated_at")
    .single();

  if (error) {
    return NextResponse.json(
      { error: "Erro ao salvar configurações de fluxos." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "flow_settings.updated",
    targetType: "workspace_flow_settings",
    targetId: ctx.workspace.id,
    metadata: { domains_count: (updated?.dominios_permitidos ?? []).length },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ settings: updated });
}

/**
 * Gera ou rotaciona o segredo HMAC-SHA256 de X-Painefy-Signature (exibido 1 única vez).
 */
export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:manage"
  );
  if (!allowed) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const admin = createAdminClient();
  const rawSecret = `flsec_${crypto.randomBytes(24).toString("hex")}`;
  const prefix = rawSecret.slice(0, 12);

  await admin.from("workspace_flow_settings").upsert(
    {
      workspace_id: ctx.workspace.id,
      encrypted_signing_secret: encryptSecret(rawSecret),
      secret_prefix: prefix,
      updated_by: ctx.userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "workspace_id" }
  );

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "flow_settings.secret_rotated",
    targetType: "workspace_flow_settings",
    targetId: ctx.workspace.id,
    metadata: { secret_prefix: prefix },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({
    ok: true,
    signingSecret: rawSecret,
    secretPrefix: prefix,
  });
}
