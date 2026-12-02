import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import { extractRequestIp } from "@/lib/audit";

const acceptSchema = z.object({
  document: z.enum(["terms", "privacy", "bundle"]).default("bundle"),
});

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data } = await admin
    .from("terms_acceptances")
    .select("document, version, accepted_at")
    .eq("user_id", user.id)
    .eq("version", LEGAL_CONFIG.termsVersion)
    .limit(1)
    .maybeSingle();

  return NextResponse.json({
    accepted: Boolean(data),
    currentVersion: LEGAL_CONFIG.termsVersion,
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

  const body = await request.json().catch(() => ({}));
  const parsed = acceptSchema.safeParse(body);
  const document = parsed.success ? parsed.data.document : "bundle";

  const admin = createAdminClient();
  await admin.from("terms_acceptances").insert({
    user_id: user.id,
    document,
    version: LEGAL_CONFIG.termsVersion,
    ip: extractRequestIp(request),
    user_agent: request.headers.get("user-agent") || null,
  });

  return NextResponse.json({
    ok: true,
    version: LEGAL_CONFIG.termsVersion,
  });
}
