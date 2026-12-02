import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import {
  enforcePlanQuota,
  getWorkspaceSubscriptionSummary,
} from "@/lib/billing/saas";
import { API_KEY_SCOPES, generateApiKey } from "@/lib/api/auth";
import { encryptSecret } from "@/lib/security/crypto";

function isMissingEncryptedKeyColumnError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; message?: string };
  return (
    e.code === "42703" ||
    e.code === "PGRST204" ||
    /encrypted_key/i.test(String(e.message ?? ""))
  );
}

const createKeySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Informe um nome com pelo menos 2 caracteres.")
    .max(80, "Nome muito longo."),
  scopes: z
    .array(z.enum(API_KEY_SCOPES))
    .min(1, "Selecione pelo menos um escopo."),
  trusted: z.boolean().optional().default(false),
});

const revokeKeySchema = z.object({
  id: z.string().uuid("Chave inválida."),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "apikeys:manage"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Apenas administradores podem visualizar chaves de API." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const [keysWithCopyRes, { data: auditLogs }, subSummary] = await Promise.all([
    admin
      .from("api_keys")
      .select(
        "id, name, prefix, scopes, trusted, last_used_at, revoked_at, created_at, encrypted_key"
      )
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: false }),
    admin
      .from("mcp_audit_logs")
      .select("id, api_key_id, tool_name, params, status, result_summary, created_at")
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: false })
      .limit(40),
    getWorkspaceSubscriptionSummary(admin, ctx.workspace.id),
  ]);

  let keysRows: Array<Record<string, unknown>> = [];
  if (keysWithCopyRes.error && isMissingEncryptedKeyColumnError(keysWithCopyRes.error)) {
    const fallback = await admin
      .from("api_keys")
      .select(
        "id, name, prefix, scopes, trusted, last_used_at, revoked_at, created_at"
      )
      .eq("workspace_id", ctx.workspace.id)
      .order("created_at", { ascending: false });

    if (fallback.error) {
      return NextResponse.json(
        { error: "Erro ao listar chaves de API." },
        { status: 500 }
      );
    }
    keysRows = (fallback.data ?? []).map((k) => ({ ...k, canCopy: false }));
  } else if (keysWithCopyRes.error) {
    return NextResponse.json(
      { error: "Erro ao listar chaves de API." },
      { status: 500 }
    );
  } else {
    keysRows = (keysWithCopyRes.data ?? []).map(({ encrypted_key, ...rest }) => ({
      ...rest,
      canCopy: Boolean(encrypted_key),
    }));
  }

  return NextResponse.json({
    keys: keysRows,
    auditLogs: auditLogs ?? [],
    mcpEnabled: subSummary.effectivePlan.features.mcp,
    planName: subSummary.effectivePlan.name,
  });
}

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "apikeys:manage"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Apenas administradores podem criar chaves de API." },
      { status: 403 }
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = createKeySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Dados inválidos para chave.",
      },
      { status: 400 }
    );
  }

  const { fullKey, prefix, keyHash } = generateApiKey();
  const admin = createAdminClient();

  const quota = await enforcePlanQuota(admin, ctx.workspace.id, "api_key");
  if (!quota.allowed) {
    return NextResponse.json({ error: quota.error }, { status: 403 });
  }

  if (parsed.data.trusted && !quota.summary.effectivePlan.features.mcp) {
    return NextResponse.json(
      {
        error: `O servidor MCP e chaves confiáveis (MCP) só estão liberados nos planos Criador ou Pro (plano atual: ${quota.summary.effectivePlan.name}).`,
      },
      { status: 403 }
    );
  }

  let encryptedKey: string | null = null;
  try {
    encryptedKey = encryptSecret(fullKey);
  } catch {
    encryptedKey = null;
  }

  let insertRes = await admin
    .from("api_keys")
    .insert({
      workspace_id: ctx.workspace.id,
      name: parsed.data.name,
      prefix,
      key_hash: keyHash,
      scopes: parsed.data.scopes,
      trusted: parsed.data.trusted,
      created_by: ctx.userId,
      ...(encryptedKey ? { encrypted_key: encryptedKey } : {}),
    })
    .select("id, name, prefix, scopes, trusted, last_used_at, revoked_at, created_at")
    .single();

  if (insertRes.error && isMissingEncryptedKeyColumnError(insertRes.error)) {
    encryptedKey = null;
    insertRes = await admin
      .from("api_keys")
      .insert({
        workspace_id: ctx.workspace.id,
        name: parsed.data.name,
        prefix,
        key_hash: keyHash,
        scopes: parsed.data.scopes,
        trusted: parsed.data.trusted,
        created_by: ctx.userId,
      })
      .select("id, name, prefix, scopes, trusted, last_used_at, revoked_at, created_at")
      .single();
  }

  const { data: created, error } = insertRes;

  if (error || !created) {
    return NextResponse.json(
      { error: "Não foi possível criar a chave de API." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "api_key.created",
    targetType: "api_key",
    targetId: created.id,
    metadata: { name: created.name, prefix: created.prefix, scopes: created.scopes },
    ip: extractRequestIp(request),
  });

  // fullKey é retornada apenas nesta resposta de criação (ou sob demanda no botão Copiar)
  return NextResponse.json(
    { key: { ...created, canCopy: Boolean(encryptedKey) }, fullKey },
    { status: 201 }
  );
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Workspace não encontrado." }, { status: 404 });
  }

  const role = await verifyWorkspacePermission(
    ctx.workspace.id,
    user.id,
    "apikeys:manage"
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

  const parsed = revokeKeySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Chave inválida." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", parsed.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .is("revoked_at", null);

  if (error) {
    return NextResponse.json(
      { error: "Erro ao revogar chave de API." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: user.id,
    actorType: "user",
    action: "api_key.revoked",
    targetType: "api_key",
    targetId: parsed.data.id,
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ ok: true });
}
