import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { decryptSecret } from "@/lib/security/crypto";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const paramsSchema = z.object({
  id: z.string().uuid("Chave inválida."),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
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
      { error: "Apenas administradores podem copiar chaves de API." },
      { status: 403 }
    );
  }

  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json({ error: "Chave inválida." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: row, error } = await admin
    .from("api_keys")
    .select("id, name, prefix, revoked_at, encrypted_key")
    .eq("id", parsed.data.id)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();

  if (error) {
    const e = error as { code?: string; message?: string };
    if (
      e.code === "42703" ||
      e.code === "PGRST204" ||
      /encrypted_key/i.test(String(e.message ?? ""))
    ) {
      return NextResponse.json(
        {
          error:
            "Aplique a migration 0036 no Supabase para habilitar a cópia de chaves após a criação.",
        },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Erro ao localizar chave de API." },
      { status: 500 }
    );
  }

  if (!row) {
    return NextResponse.json(
      { error: "Chave de API não encontrada." },
      { status: 404 }
    );
  }

  if (row.revoked_at) {
    return NextResponse.json(
      { error: "Chaves revogadas não podem ser copiadas." },
      { status: 400 }
    );
  }

  if (!row.encrypted_key) {
    return NextResponse.json(
      {
        error:
          "Esta chave foi criada antes do suporte à cópia posterior (apenas o hash está salvo). Crie uma nova chave para poder copiá-la depois.",
      },
      { status: 409 }
    );
  }

  let fullKey: string;
  try {
    fullKey = decryptSecret(row.encrypted_key);
  } catch {
    return NextResponse.json(
      { error: "Não foi possível descriptografar esta chave de API." },
      { status: 500 }
    );
  }

  await recordAuditLog(admin, {
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    actorType: "user",
    action: "api_key.copied",
    targetType: "api_key",
    targetId: row.id,
    metadata: { name: row.name, prefix: row.prefix },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ fullKey });
}
