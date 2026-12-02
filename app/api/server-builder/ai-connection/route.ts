import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { encryptSecret } from "@/lib/security/crypto";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import { normalizeStoredKeyMask } from "@/lib/ai/logic";
import {
  AI_PROVIDER_CATALOG,
  maskApiKeyLast4,
  resolveWorkspaceAiConnection,
  testWorkspaceAiKey,
} from "@/lib/ai/provider";

const saveConnectionSchema = z.object({
  provider: z.enum(["anthropic", "openai", "gemini"]),
  model: z.string().trim().min(2).max(100).optional(),
  apiKey: z.string().trim().max(300).optional(),
  enabled: z.boolean().optional().default(true),
  testBeforeSave: z.boolean().optional().default(true),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const isAdmin = await verifyWorkspaceRole(
    ctx.workspace.id,
    ctx.userId,
    "admin"
  );
  if (!isAdmin) {
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem acessar conexões de IA." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const { summary } = await resolveWorkspaceAiConnection(
    admin,
    ctx.workspace.id
  );
  return NextResponse.json({ connection: summary });
}

export async function PUT(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const isAdmin = await verifyWorkspaceRole(
    ctx.workspace.id,
    ctx.userId,
    "admin"
  );
  if (!isAdmin) {
    return NextResponse.json(
      {
        error:
          "Apenas proprietários e administradores podem gerenciar a chave de IA.",
      },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = saveConnectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const provider = parsed.data.provider;
  const model =
    parsed.data.model?.trim() || AI_PROVIDER_CATALOG[provider].defaultModel;

  const { data: existing } = await admin
    .from("ai_connections")
    .select("*")
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  let encryptedApiKey: string | null =
    (existing?.encrypted_api_key as string | null) ?? null;
  let keyMask: string | null =
    (existing?.key_prefix as string | null) ?? null;
  let rawKeyForTest: string | null = null;
  const hadPreviousKey = Boolean(existing?.encrypted_api_key);

  if (parsed.data.apiKey && parsed.data.apiKey.length >= 10) {
    rawKeyForTest = parsed.data.apiKey;
    encryptedApiKey = encryptSecret(rawKeyForTest);
    keyMask = maskApiKeyLast4(rawKeyForTest);
  } else if (!encryptedApiKey) {
    return NextResponse.json(
      { error: "Informe sua chave de API para conectar o provedor." },
      { status: 400 }
    );
  } else if (keyMask) {
    keyMask = normalizeStoredKeyMask(keyMask);
  }

  let testOk: boolean | null =
    (existing?.last_test_ok as boolean | null) ?? null;
  let testedAt: string | null =
    (existing?.last_tested_at as string | null) ?? null;
  let lastError: string | null =
    (existing?.last_error as string | null) ?? null;

  if (parsed.data.testBeforeSave && rawKeyForTest) {
    const rl = checkRateLimit(
      `ai-key-test:${ctx.workspace.id}`,
      12,
      60_000
    );
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: `Muitas verificações seguidas. Tente novamente em ${rl.retryAfterSec}s.`,
        },
        { status: 429 }
      );
    }

    const ping = await testWorkspaceAiKey({
      provider,
      model,
      apiKey: rawKeyForTest,
    });
    testedAt = new Date().toISOString();
    testOk = ping.ok;
    if (!ping.ok) {
      lastError = ping.error || "Não foi possível validar a chave de IA.";
      return NextResponse.json(
        { error: lastError },
        { status: 400 }
      );
    }
    lastError = null;
  } else if (rawKeyForTest) {
    lastError = null;
    testOk = true;
    testedAt = new Date().toISOString();
  }

  const nowIso = new Date().toISOString();
  const { error: upsertErr } = await admin.from("ai_connections").upsert(
    {
      workspace_id: ctx.workspace.id,
      provider,
      model,
      encrypted_api_key: encryptedApiKey,
      key_prefix: keyMask,
      enabled: parsed.data.enabled,
      last_tested_at: testedAt,
      last_test_ok: testOk,
      last_error: lastError,
      updated_by: ctx.userId,
      updated_at: nowIso,
    },
    { onConflict: "workspace_id" }
  );

  if (upsertErr) {
    return NextResponse.json(
      { error: "Erro ao salvar conexão de IA." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: hadPreviousKey ? "ai_connection.updated" : "ai_connection.connected",
    targetType: "ai_connection",
    targetId: ctx.workspace.id,
    metadata: {
      provider,
      model,
      key_last4: keyMask,
    },
    ip: extractRequestIp(request),
  });

  const { summary } = await resolveWorkspaceAiConnection(
    admin,
    ctx.workspace.id
  );
  return NextResponse.json({ ok: true, connection: summary });
}

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const isAdmin = await verifyWorkspaceRole(
    ctx.workspace.id,
    ctx.userId,
    "admin"
  );
  if (!isAdmin) {
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem testar a chave de IA." },
      { status: 403 }
    );
  }

  const rl = checkRateLimit(`ai-key-test:${ctx.workspace.id}`, 10, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Limite de testes atingido. Aguarde ${rl.retryAfterSec}s antes de tentar novamente.`,
      },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => null);
  const inlineParsed = z
    .object({
      provider: z.enum(["anthropic", "openai", "gemini"]).optional(),
      model: z.string().trim().min(2).max(100).optional(),
      apiKey: z.string().trim().min(10).max(300).optional(),
    })
    .safeParse(body ?? {});

  const admin = createAdminClient();

  let providerToTest: "anthropic" | "openai" | "gemini";
  let modelToTest: string;
  let keyToTest: string | null = null;
  let testingSavedKey = true;

  if (inlineParsed.success && inlineParsed.data.apiKey) {
    testingSavedKey = false;
    providerToTest = inlineParsed.data.provider ?? "anthropic";
    modelToTest =
      inlineParsed.data.model || AI_PROVIDER_CATALOG[providerToTest].defaultModel;
    keyToTest = inlineParsed.data.apiKey;
  } else {
    const { data: row } = await admin
      .from("ai_connections")
      .select("provider, model, encrypted_api_key")
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle();

    if (!row?.encrypted_api_key) {
      return NextResponse.json(
        { error: "Nenhuma chave configurada para testar." },
        { status: 400 }
      );
    }

    const { decryptSecret } = await import("@/lib/security/crypto");
    providerToTest = (row.provider as "anthropic" | "openai" | "gemini") || "anthropic";
    modelToTest =
      String(row.model || "").trim() ||
      AI_PROVIDER_CATALOG[providerToTest].defaultModel;
    try {
      keyToTest = decryptSecret(String(row.encrypted_api_key));
    } catch {
      return NextResponse.json(
        { error: "Falha ao ler chave salva. Informe novamente a chave." },
        { status: 400 }
      );
    }
  }

  const ping = await testWorkspaceAiKey({
    provider: providerToTest,
    model: modelToTest,
    apiKey: keyToTest,
  });

  const nowIso = new Date().toISOString();
  if (testingSavedKey) {
    await admin
      .from("ai_connections")
      .update({
        key_prefix: maskApiKeyLast4(keyToTest),
        last_tested_at: nowIso,
        last_test_ok: ping.ok,
        last_error: ping.ok ? null : (ping.error || "Chave inválida."),
        updated_at: nowIso,
      })
      .eq("workspace_id", ctx.workspace.id);
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "ai_connection.tested",
    targetType: "ai_connection",
    targetId: ctx.workspace.id,
    metadata: {
      provider: providerToTest,
      model: modelToTest,
      ok: ping.ok,
    },
    ip: extractRequestIp(request),
  });

  if (!ping.ok) {
    return NextResponse.json(
      { ok: false, error: ping.error || "Falha ao validar a chave no provedor." },
      { status: 400 }
    );
  }

  const { summary: refreshed } = await resolveWorkspaceAiConnection(
    admin,
    ctx.workspace.id
  );
  return NextResponse.json({ ok: true, connection: refreshed });
}

export async function DELETE(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const isAdmin = await verifyWorkspaceRole(
    ctx.workspace.id,
    ctx.userId,
    "admin"
  );
  if (!isAdmin) {
    return NextResponse.json(
      { error: "Apenas proprietários e administradores podem remover a chave de IA." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();
  await Promise.all([
    admin
      .from("ai_connections")
      .delete()
      .eq("workspace_id", ctx.workspace.id),
    admin
      .from("ai_settings")
      .update({
        summary_enabled: false,
        spam_check_enabled: false,
        reply_suggest_enabled: false,
        faq_enabled: false,
        translate_enabled: false,
        updated_at: nowIso,
      })
      .eq("workspace_id", ctx.workspace.id),
  ]);

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "ai_connection.removed",
    targetType: "ai_connection",
    targetId: ctx.workspace.id,
    ip: extractRequestIp(request),
  });

  const { summary } = await resolveWorkspaceAiConnection(
    admin,
    ctx.workspace.id
  );
  return NextResponse.json({ ok: true, connection: summary });
}
