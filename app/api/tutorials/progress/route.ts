import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const saveProgressSchema = z.object({
  tutorialId: z.string().trim().min(1).max(120),
  mode: z.enum(["demo", "interactive", "guided"]).default("demo"),
  currentStep: z.number().int().min(0).max(200),
  completed: z.boolean().default(false),
});

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ progress: [] }, { status: 200 });
  }

  try {
    const { data, error } = await supabase
      .from("tutorial_progress")
      .select("tutorial_id, mode, current_step, completed, updated_at")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false });

    if (error) {
      return NextResponse.json({ progress: [] }, { status: 200 });
    }

    return NextResponse.json({
      progress: (data ?? []).map((row) => ({
        tutorialId: row.tutorial_id,
        mode: row.mode,
        currentStep: row.current_step,
        completed: row.completed,
        updatedAt: row.updated_at,
      })),
    });
  } catch {
    return NextResponse.json({ progress: [] }, { status: 200 });
  }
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

  const parsed = saveProgressSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  try {
    const nowIso = new Date().toISOString();
    const { error } = await supabase.from("tutorial_progress").upsert(
      {
        user_id: user.id,
        tutorial_id: parsed.data.tutorialId,
        mode: parsed.data.mode,
        current_step: parsed.data.currentStep,
        completed: parsed.data.completed,
        completed_at: parsed.data.completed ? nowIso : null,
        updated_at: nowIso,
      },
      { onConflict: "user_id,tutorial_id" }
    );

    if (error) {
      return NextResponse.json({ ok: false }, { status: 200 });
    }

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch {
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
