import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { requireApiKey } from "@/lib/api/auth";
import { syncTelegramBotCommands } from "@/lib/adapters/telegram";

const createCommandSchema = z.object({
  community_id: z.string().uuid(),
  trigger: z.string().trim().min(1).max(64).regex(/^\S+$/),
  response_text: z.string().trim().min(1).max(2000),
  platform_scope: z.enum(["all", "discord", "telegram"]).default("all"),
  enabled: z.boolean().default(true),
});

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["commands:write"]);
  if (!auth.ok) return auth.response;

  const admin = createAdminClient();
  const { data: comms } = await admin
    .from("communities")
    .select("id")
    .eq("workspace_id", auth.context.workspaceId);

  const commIds = (comms ?? []).map((c) => c.id);
  if (commIds.length === 0) {
    return NextResponse.json({ data: [] });
  }

  const { data, error } = await admin
    .from("commands")
    .select("*")
    .in("community_id", commIds)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await requireApiKey(request, ["commands:write"]);
  if (!auth.ok) return auth.response;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = createCommandSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: comm } = await admin
    .from("communities")
    .select("id, platform")
    .eq("id", parsed.data.community_id)
    .eq("workspace_id", auth.context.workspaceId)
    .maybeSingle();

  if (!comm) {
    return NextResponse.json(
      { error: "Comunidade não encontrada." },
      { status: 404 }
    );
  }

  const { data: cmd, error } = await admin
    .from("commands")
    .insert({
      community_id: comm.id,
      trigger: parsed.data.trigger.toLowerCase(),
      response_text: parsed.data.response_text,
      platform_scope: parsed.data.platform_scope,
      enabled: parsed.data.enabled,
    })
    .select("*")
    .single();

  if (error || !cmd) {
    return NextResponse.json(
      { error: error?.message ?? "Erro ao criar comando." },
      { status: error?.code === "23505" ? 409 : 500 }
    );
  }

  if (comm.platform === "telegram") {
    void syncTelegramBotCommands(admin, comm.id).catch(() => undefined);
  }

  return NextResponse.json({ data: cmd }, { status: 201 });
}
