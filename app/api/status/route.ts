import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const checkedAt = new Date().toISOString();
  let databaseOk = false;
  let workerStatus: "online" | "degraded" | "offline" = "offline";
  let workerLastSeenAt: string | null = null;
  let workerMeta: Record<string, unknown> = {};

  try {
    const admin = createAdminClient();
    const { error: dbErr } = await admin
      .from("workspaces")
      .select("id")
      .limit(1);
    databaseOk = !dbErr;

    const { data: hb } = await admin
      .from("worker_heartbeats")
      .select("status, last_seen_at, metadata")
      .eq("id", "discord-main")
      .maybeSingle();

    if (hb?.last_seen_at) {
      workerLastSeenAt = hb.last_seen_at;
      const ageMs = Date.now() - new Date(hb.last_seen_at).getTime();
      if (ageMs <= 90_000) {
        workerStatus = hb.status === "degraded" ? "degraded" : "online";
      } else if (ageMs <= 5 * 60_000) {
        workerStatus = "degraded";
      } else {
        workerStatus = "offline";
      }
      workerMeta = (hb.metadata as Record<string, unknown>) ?? {};
    }
  } catch {
    databaseOk = false;
  }

  return NextResponse.json({
    ok: databaseOk,
    checkedAt,
    services: {
      api: { status: "online" },
      database: { status: databaseOk ? "online" : "offline" },
      worker: {
        status: workerStatus,
        lastSeenAt: workerLastSeenAt,
        metadata: workerMeta,
      },
    },
  });
}
