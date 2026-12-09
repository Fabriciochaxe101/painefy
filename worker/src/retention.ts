import type { SupabaseClient } from "@supabase/supabase-js";
import { WORKER_POLL_INTERVALS } from "./consumption.js";
import { logWorker } from "./logger.js";

async function runWorkspaceRetentionSweep(admin: SupabaseClient) {
  const { data: workspaces } = await admin
    .from("workspaces")
    .select("id");

  const { data: settings } = await admin
    .from("workspace_privacy_settings")
    .select("workspace_id, retention_days");

  const retentionMap = new Map<string, number>();
  for (const s of settings ?? []) {
    retentionMap.set(s.workspace_id as string, Number(s.retention_days ?? 365));
  }

  for (const ws of workspaces ?? []) {
    const wsId = ws.id as string;
    const days = retentionMap.get(wsId) ?? 365;
    if (days <= 0) continue; // 0 = retenção ilimitada

    const cutoffIso = new Date(
      Date.now() - days * 24 * 60 * 60 * 1000
    ).toISOString();

    const { data: comms } = await admin
      .from("communities")
      .select("id")
      .eq("workspace_id", wsId);
    const commIds = (comms ?? []).map((c) => c.id as string);
    if (commIds.length === 0) continue;

    let totalPurged = 0;
    while (true) {
      const { data: expired } = await admin
        .from("messages")
        .select("id, attachments")
        .in("community_id", commIds)
        .lt("created_at", cutoffIso)
        .limit(200);

      if (!expired || expired.length === 0) break;

      const storagePaths: string[] = [];
      const msgIds: string[] = [];
      for (const m of expired) {
        msgIds.push(m.id as string);
        const atts = (m.attachments as Array<{ url?: string }> | null) ?? [];
        for (const a of atts) {
          if (a.url?.startsWith("/api/media/")) {
            storagePaths.push(a.url.replace("/api/media/", ""));
          }
        }
      }

      if (storagePaths.length > 0) {
        await Promise.all([
          admin.storage
            .from("message-media")
            .remove(storagePaths)
            .catch(() => {}),
          admin.storage
            .from("community-media")
            .remove(storagePaths)
            .catch(() => {}),
        ]);
      }

      const { count } = await admin
        .from("messages")
        .delete({ count: "exact" })
        .in("id", msgIds);

      totalPurged += count ?? msgIds.length;
      if (expired.length < 200) break;
    }

    if (totalPurged > 0) {
      await admin.from("audit_logs").insert({
        workspace_id: wsId,
        actor_id: "retention-job",
        actor_type: "system",
        action: "retention.purged",
        target_type: "messages",
        metadata: { retention_days: days, deleted_messages: totalPurged },
      });
      logWorker(
        "info",
        "Retention",
        `Workspace ${wsId}: ${totalPurged} mensagens vencidas removidas (> ${days} dias).`
      );
    }
  }
}

async function runFlowVarsAndSessionPurge(admin: SupabaseClient) {
  const nowIso = new Date().toISOString();

  const { data: expiredSessions } = await admin
    .from("flow_sessions")
    .update({
      estado: "expirada",
      vars_cifradas: null,
      concluido_em: nowIso,
      atualizado_em: nowIso,
    })
    .in("estado", ["ativa", "aguardando_evento"])
    .lte("expira_em", nowIso)
    .select("id, workspace_id, community_id, flow_id, plataforma");

  for (const s of expiredSessions ?? []) {
    await admin.from("events").insert({
      workspace_id: s.workspace_id,
      community_id: s.community_id,
      type: "flow.expired",
      payload: {
        flow_id: s.flow_id,
        session_id: s.id,
        platform: s.plataforma,
      },
    });
  }

  await admin
    .from("flow_sessions")
    .update({ vars_cifradas: null, atualizado_em: nowIso })
    .not("vars_cifradas", "is", null)
    .lte("vars_expira_em", nowIso);
}

export function startDailyRetentionJob(admin: SupabaseClient) {
  const runSafe = () => {
    void runWorkspaceRetentionSweep(admin).catch((err) => {
      console.error("[Retention] Falha no job diário:", err);
    });
  };
  const runFlowPurgeSafe = () => {
    void runFlowVarsAndSessionPurge(admin).catch((err) => {
      console.error("[Retention] Falha na purga de fluxos:", err);
    });
  };

  // Executa 1 min após subir e repete a cada 24h (mensagens) e 60 min (PII/sessões de fluxo)
  const retentionStart = setTimeout(runSafe, 60_000);
  retentionStart.unref?.();
  const retentionLoop = setInterval(runSafe, 24 * 60 * 60 * 1000);
  retentionLoop.unref?.();

  const flowPurgeStart = setTimeout(runFlowPurgeSafe, 30_000);
  flowPurgeStart.unref?.();
  const flowPurgeLoop = setInterval(runFlowPurgeSafe, WORKER_POLL_INTERVALS.flowPurgeMs);
  flowPurgeLoop.unref?.();
}
