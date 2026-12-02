import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyWorkspacePermission } from "@/lib/workspaces/server";
import { getWorkspaceSubscriptionSummary } from "@/lib/billing/saas";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB (compatível com Discord e Telegram)
const BLOCKED_EXT_RE =
  /\.(html?|xhtml|svg|exe|bat|cmd|msi|ps1|sh|vbs|js|mjs|cjs)$/i;
const BLOCKED_MIME_RE =
  /^(text\/html|image\/svg\+xml|application\/(x-msdownload|x-sh|javascript|ecmascript))$/i;

const uploadFieldsSchema = z.object({
  communityId: z.string().uuid("Comunidade inválida."),
  channelId: z.string().uuid("Canal inválido."),
});

function sanitizeDisplayName(name: string): string {
  const cleaned = name
    .replace(/[\r\n\t\0/\\]/g, "_")
    .trim()
    .slice(0, 140);
  return cleaned || "anexo";
}

function sanitizeStorageFilename(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 80);
  return cleaned || "arquivo.bin";
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Corpo multipart inválido." },
      { status: 400 }
    );
  }

  const parsed = uploadFieldsSchema.safeParse({
    communityId: formData.get("communityId"),
    channelId: formData.get("channelId"),
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Parâmetros inválidos." },
      { status: 400 }
    );
  }

  const fileEntry = formData.get("file");
  if (!(fileEntry instanceof File)) {
    return NextResponse.json(
      { error: "Selecione um arquivo para anexar." },
      { status: 400 }
    );
  }

  if (fileEntry.size <= 0) {
    return NextResponse.json(
      { error: "O arquivo selecionado está vazio." },
      { status: 400 }
    );
  }

  if (fileEntry.size > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json(
      { error: "O arquivo excede o limite de 10 MB por anexo." },
      { status: 413 }
    );
  }

  const displayName = sanitizeDisplayName(fileEntry.name || "anexo");
  const mimeType =
    (fileEntry.type || "application/octet-stream").split(";")[0].trim() ||
    "application/octet-stream";

  if (BLOCKED_EXT_RE.test(displayName) || BLOCKED_MIME_RE.test(mimeType)) {
    return NextResponse.json(
      { error: "Este tipo de arquivo não é permitido por segurança." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("id", parsed.data.communityId)
    .maybeSingle();

  if (!community) {
    return NextResponse.json(
      { error: "Comunidade não encontrada." },
      { status: 404 }
    );
  }

  const role = await verifyWorkspacePermission(
    community.workspace_id,
    user.id,
    "messages:reply"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Sem permissão para enviar anexos neste workspace." },
      { status: 403 }
    );
  }

  const { data: channel } = await admin
    .from("channels")
    .select("id")
    .eq("id", parsed.data.channelId)
    .eq("community_id", community.id)
    .maybeSingle();

  if (!channel) {
    return NextResponse.json(
      { error: "Canal não encontrado nesta comunidade." },
      { status: 404 }
    );
  }

  // Enforça cota de armazenamento do plano do workspace no backend
  const subSummary = await getWorkspaceSubscriptionSummary(
    admin,
    community.workspace_id
  );
  const maxStorageBytes = subSummary.effectivePlan.maxStorageMb * 1024 * 1024;
  const { data: wsComms } = await admin
    .from("communities")
    .select("id")
    .eq("workspace_id", community.workspace_id);
  const wsCommIds = (wsComms ?? []).map((c) => c.id as string);

  let usedStorageBytes = 0;
  if (wsCommIds.length > 0) {
    const { data: attachMsgs } = await admin
      .from("messages")
      .select("attachments")
      .in("community_id", wsCommIds)
      .not("attachments", "eq", "[]")
      .limit(2000);
    for (const row of attachMsgs ?? []) {
      const list = Array.isArray(row.attachments)
        ? (row.attachments as Array<{ size?: number }>)
        : [];
      for (const att of list) {
        if (typeof att.size === "number" && att.size > 0) {
          usedStorageBytes += att.size;
        }
      }
    }
  }

  if (usedStorageBytes + fileEntry.size > maxStorageBytes) {
    return NextResponse.json(
      {
        error: `Limite de armazenamento (${subSummary.effectivePlan.maxStorageMb} MB) do plano ${subSummary.effectivePlan.name} atingido. Faça upgrade em Configurações → Plano.`,
      },
      { status: 402 }
    );
  }

  const safeFilename = sanitizeStorageFilename(displayName);
  const storagePath = `${community.workspace_id}/${community.id}/outbox/${crypto.randomUUID()}-${safeFilename}`;
  const buffer = Buffer.from(await fileEntry.arrayBuffer());

  const { error: uploadError } = await admin.storage
    .from("message-media")
    .upload(storagePath, buffer, {
      contentType: mimeType,
      upsert: false,
    });

  if (uploadError) {
    return NextResponse.json(
      { error: "Falha ao enviar arquivo para o armazenamento privado." },
      { status: 500 }
    );
  }

  return NextResponse.json(
    {
      attachment: {
        url: `/api/media/${storagePath}`,
        storagePath,
        name: displayName,
        contentType: mimeType,
        size: fileEntry.size,
      },
    },
    { status: 201 }
  );
}
