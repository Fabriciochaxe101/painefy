import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { verifyWorkspaceRole } from "@/lib/workspaces/server";

const uuidSchema = z.string().uuid();

export async function GET(
  _request: Request,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path } = await context.params;
  if (!path || path.length < 3) {
    return NextResponse.json({ error: "Caminho inválido." }, { status: 400 });
  }

  const workspaceId = path[0];
  if (!uuidSchema.safeParse(workspaceId).success) {
    return NextResponse.json({ error: "Workspace inválido." }, { status: 400 });
  }

  if (path.some((seg) => seg.includes("..") || seg.includes("\\"))) {
    return NextResponse.json({ error: "Caminho proibido." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const role = await verifyWorkspaceRole(workspaceId, user.id, "viewer");
  if (!role) {
    return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
  }

  const storagePath = path.join("/");
  const admin = createAdminClient();

  // Tenta emitir URL assinada de curta duração (120s) no bucket privado 'message-media' ou legado 'community-media'
  for (const bucket of ["message-media", "community-media"]) {
    const { data: signed } = await admin.storage
      .from(bucket)
      .createSignedUrl(storagePath, 120);

    if (signed?.signedUrl) {
      return NextResponse.redirect(signed.signedUrl, {
        status: 307,
        headers: { "Cache-Control": "private, max-age=60" },
      });
    }
  }

  return NextResponse.json({ error: "Arquivo não encontrado." }, { status: 404 });
}
