import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { enforcePlanQuota } from "@/lib/billing/saas";
import { recordAuditLog } from "@/lib/audit";
import {
  fetchDiscordGuildSnapshot,
  validateAndSimulateDiscordBlueprint,
  type ValidationAndSimulationResult,
} from "@/lib/server-builder/engine";
import {
  fetchTelegramChatSnapshot,
  validateAndSimulateTelegramBlueprint,
} from "@/lib/server-builder/telegram-engine";
import { applyTelegramRun } from "@/lib/server-builder/telegram-executor";

export interface TargetCommunityRef {
  id: string;
  workspace_id?: string;
  name: string;
  platform: string;
  external_id: string;
}

export async function inspectAndSimulateForCommunity(
  admin: SupabaseClient,
  community: TargetCommunityRef,
  rawInput: string | unknown
): Promise<ValidationAndSimulationResult> {
  if (community.platform === "telegram") {
    const snapshot = await fetchTelegramChatSnapshot(
      admin,
      community.id,
      community.external_id
    );
    return validateAndSimulateTelegramBlueprint({ rawInput, snapshot });
  }

  if (community.platform === "discord") {
    const { resolveDiscordBotForCommunity } = await import(
      "@/lib/discord/bot-token"
    );
    const resolvedBot = await resolveDiscordBotForCommunity(
      admin,
      community.id,
      community.workspace_id ?? null
    );
    if (!resolvedBot.ok) {
      throw new Error(resolvedBot.error);
    }
    const snapshot = await fetchDiscordGuildSnapshot(
      community.external_id,
      resolvedBot.token
    );
    return validateAndSimulateDiscordBlueprint({ rawInput, snapshot });
  }

  throw new Error(`Plataforma não suportada: ${community.platform}`);
}

export async function enqueueAndStartBlueprintRun(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    blueprintId: string;
    userId: string;
    confirmTeamRoles?: boolean;
    confirmDestructive?: boolean;
    idempotencyKey?: string;
    pendingActionId?: string | null;
    ip?: string | null;
  }
): Promise<{ ok: true; run: Record<string, unknown>; idempotent?: boolean }> {
  const idempotencyKey =
    input.idempotencyKey ?? `bp_${input.blueprintId}_${crypto.randomUUID()}`;

  const { data: existingRun } = await admin
    .from("blueprint_runs")
    .select("*")
    .eq("workspace_id", input.workspaceId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existingRun) {
    return {
      ok: true,
      idempotent: true,
      run: existingRun as Record<string, unknown>,
    };
  }

  const quota = await enforcePlanQuota(
    admin,
    input.workspaceId,
    "blueprint_apply"
  );
  if (!quota.allowed) {
    const err = new Error(quota.error);
    (err as Error & { statusCode?: number }).statusCode = 402;
    throw err;
  }

  const { data: bp } = await admin
    .from("server_blueprints")
    .select("*, communities!inner(id, external_id, platform, name)")
    .eq("id", input.blueprintId)
    .eq("workspace_id", input.workspaceId)
    .maybeSingle();

  if (!bp) {
    const err = new Error("Plano não encontrado.");
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  if (bp.status === "aplicando") {
    const err = new Error(
      "Já existe uma aplicação em andamento para este plano."
    );
    (err as Error & { statusCode?: number }).statusCode = 409;
    throw err;
  }

  const commRaw = bp.communities as TargetCommunityRef | TargetCommunityRef[];
  const comm = Array.isArray(commRaw) ? commRaw[0] : commRaw;
  if (!comm || (comm.platform !== "discord" && comm.platform !== "telegram")) {
    const err = new Error("Comunidade inválida para este montador.");
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const validation = await inspectAndSimulateForCommunity(
    admin,
    comm,
    bp.blueprint
  );

  if (!validation.valid || !validation.simulation) {
    const err = new Error(
      validation.errors[0] ?? "Plano inválido no estado atual da comunidade."
    );
    (err as Error & { statusCode?: number }).statusCode = 422;
    throw err;
  }

  if (validation.requiresTeamConfirmation && !input.confirmTeamRoles) {
    const err = new Error(
      "Este plano inclui cargos ou permissões de equipe (moderacao/equipe_privado). Confirme explicitamente antes de aplicar."
    );
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  if (validation.requiresDestructiveConfirmation && !input.confirmDestructive) {
    const err = new Error(
      "Este plano inclui alterações destrutivas. Confirme explicitamente antes de aplicar."
    );
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const operations = validation.simulation.operations;

  const { data: run, error: runErr } = await admin
    .from("blueprint_runs")
    .insert({
      blueprint_id: bp.id,
      workspace_id: input.workspaceId,
      community_id: comm.id,
      platform: comm.platform,
      idempotency_key: idempotencyKey,
      pending_action_id: input.pendingActionId ?? null,
      status: "pendente",
      plano: validation.simulation,
      progresso: 0,
      total_itens: operations.length,
      concluidos: 0,
      aprovado_por: input.userId,
      aprovado_em: nowIso,
    })
    .select("*")
    .single();

  if (runErr || !run) {
    throw new Error("Erro ao registrar execução do plano.");
  }

  if (operations.length > 0) {
    await admin.from("blueprint_run_items").insert(
      operations.map((op) => ({
        run_id: run.id,
        seq: op.seq,
        op: op.op,
        target_key: op.targetKey,
        external_id: op.existingExternalId ?? null,
        payload: op.payload,
        status: "pendente",
      }))
    );
  }

  await admin
    .from("server_blueprints")
    .update({ status: "aguardando_aprovacao", updated_at: nowIso })
    .eq("id", bp.id);

  if (!input.pendingActionId) {
    await admin
      .from("pending_actions")
      .update({
        status: "approved",
        decided_by: input.userId,
        decided_at: nowIso,
        execution_result: {
          blueprint_id: bp.id,
          run_id: run.id,
          approved_from: "painel_servidor",
        },
      })
      .eq("workspace_id", input.workspaceId)
      .eq("tool_name", "apply_blueprint")
      .eq("status", "pending")
      .contains("params", { blueprint_id: bp.id });
  }

  await recordAuditLog(admin, {
    workspaceId: input.workspaceId,
    actorId: input.userId,
    actorType: "user",
    action: "server_builder.approved",
    targetType: "blueprint_run",
    targetId: run.id,
    metadata: {
      platform: comm.platform,
      blueprint_id: bp.id,
      hash: bp.hash,
      total_itens: operations.length,
      pending_action_id: input.pendingActionId ?? null,
    },
    ip: input.ip ?? null,
  });

  if (comm.platform === "telegram") {
    void applyTelegramRun(admin, run.id);
  }

  return { ok: true, run: run as Record<string, unknown> };
}
