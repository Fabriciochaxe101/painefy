import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { getWorkspaceSubscriptionSummary } from "@/lib/billing/saas";

export async function GET(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const allowed = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "audit:read"
  );
  if (!allowed) {
    return NextResponse.json(
      { error: "Sem permissão para visualizar logs de auditoria." },
      { status: 403 }
    );
  }

  const url = new URL(request.url);
  const action = url.searchParams.get("action")?.trim() || "";
  const actorType = url.searchParams.get("actorType")?.trim() || "";
  const q = url.searchParams.get("q")?.trim() || "";
  const format = url.searchParams.get("format")?.trim() || "json";

  const admin = createAdminClient();
  const billingSummary = await getWorkspaceSubscriptionSummary(
    admin,
    ctx.workspace.id
  );
  if (!billingSummary.effectivePlan.features.auditLogs) {
    return NextResponse.json(
      {
        error: `Logs de auditoria e exportação CSV exigem o plano Criador ou Pro (plano atual: ${billingSummary.effectivePlan.name}).`,
      },
      { status: 402 }
    );
  }

  let query = admin
    .from("audit_logs")
    .select("id, actor_id, actor_type, action, target_type, target_id, metadata, ip, created_at")
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: false })
    .limit(format === "csv" ? 1000 : 120);

  if (action) {
    query = query.ilike("action", `%${action}%`);
  }
  if (actorType) {
    query = query.eq("actor_type", actorType);
  }
  if (q) {
    query = query.or(
      `action.ilike.%${q}%,target_type.ilike.%${q}%,target_id.ilike.%${q}%`
    );
  }

  const { data: logs, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: "Erro ao consultar logs de auditoria." },
      { status: 500 }
    );
  }

  const rows = logs ?? [];

  if (format === "csv") {
    const escapeCsv = (val: unknown) => {
      const s = String(val ?? "").replaceAll('"', '""');
      return `"${s}"`;
    };
    const header = [
      "id",
      "created_at",
      "actor_type",
      "actor_id",
      "action",
      "target_type",
      "target_id",
      "ip",
      "metadata",
    ].join(",");

    const lines = rows.map((r) =>
      [
        escapeCsv(r.id),
        escapeCsv(r.created_at),
        escapeCsv(r.actor_type),
        escapeCsv(r.actor_id),
        escapeCsv(r.action),
        escapeCsv(r.target_type),
        escapeCsv(r.target_id),
        escapeCsv(r.ip),
        escapeCsv(JSON.stringify(r.metadata ?? {})),
      ].join(",")
    );

    const csv = [header, ...lines].join("\n");
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="auditoria-${ctx.workspace.id.slice(0, 8)}.csv"`,
      },
    });
  }

  return NextResponse.json({ logs: rows });
}
