import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  ACTIVE_WORKSPACE_COOKIE,
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";

const createWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "O nome do workspace deve ter pelo menos 2 caracteres.")
    .max(100, "O nome do workspace pode ter no máximo 100 caracteres."),
});

const updateWorkspaceSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  name: z
    .string()
    .trim()
    .min(2, "O nome do workspace deve ter pelo menos 2 caracteres.")
    .max(100, "O nome do workspace pode ter no máximo 100 caracteres."),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ workspace: null, role: null, workspaces: [] });
  }
  return NextResponse.json({
    workspace: ctx.workspace,
    role: ctx.role,
    workspaces: ctx.workspaces,
  });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = createWorkspaceSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.flatten().fieldErrors.name?.[0] ??
          "Dados inválidos para criar workspace.",
      },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: workspace, error } = await admin
    .from("workspaces")
    .insert({
      name: parsed.data.name,
      owner_id: user.id,
    })
    .select("*")
    .single();

  if (error || !workspace) {
    return NextResponse.json(
      { error: "Não foi possível criar o workspace." },
      { status: 500 }
    );
  }

  const res = NextResponse.json({ workspace }, { status: 201 });
  res.cookies.set(ACTIVE_WORKSPACE_COOKIE, workspace.id, {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });
  return res;
}

export async function PUT(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = z.object({ workspaceId: z.string().uuid() }).safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Workspace inválido." }, { status: 400 });
  }

  const role = await verifyWorkspaceRole(
    parsed.data.workspaceId,
    user.id,
    "member"
  );
  if (!role) {
    return NextResponse.json({ error: "Sem acesso ao workspace." }, { status: 403 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(ACTIVE_WORKSPACE_COOKIE, parsed.data.workspaceId, {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });
  return res;
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = updateWorkspaceSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Dados inválidos para atualizar workspace." },
      { status: 400 }
    );
  }

  const role = await verifyWorkspaceRole(
    parsed.data.workspaceId,
    user.id,
    "admin"
  );
  if (!role) {
    return NextResponse.json(
      { error: "Sem permissão para editar este workspace." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const { data: workspace, error } = await admin
    .from("workspaces")
    .update({ name: parsed.data.name })
    .eq("id", parsed.data.workspaceId)
    .select("*")
    .single();

  if (error || !workspace) {
    return NextResponse.json(
      { error: "Erro ao atualizar nome do workspace." },
      { status: 500 }
    );
  }

  return NextResponse.json({ workspace });
}
