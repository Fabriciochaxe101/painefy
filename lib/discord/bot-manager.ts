import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { scrubSensitiveString } from "@/lib/observability/sentry";
import { dispatchWorkspaceNotification } from "@/lib/notifications/server";
import {
  resolveDiscordBotForCommunity,
  type ResolveDiscordBotResult,
} from "@/lib/discord/bot-token";
import { checkDiscordBotHealthRest } from "@/lib/adapters/discord-health";

export class DiscordBotResolutionError extends Error {
  code: string;
  mode: "official" | "custom";
  statusCode: number;

  constructor(
    message: string,
    code: string,
    mode: "official" | "custom",
    statusCode = 400
  ) {
    super(message);
    this.name = "DiscordBotResolutionError";
    this.code = code;
    this.mode = mode;
    this.statusCode = statusCode;
  }
}

export function createCorrelationId(prefix = "pf"): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
}

export function summarizeSafeError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Erro desconhecido";
  return scrubSensitiveString(raw).slice(0, 300);
}

/**
 * Resolve estritamente a identidade/token do bot Discord da comunidade.
 * Bloqueia acesso cross-workspace e nunca cai silenciosamente para o bot oficial
 * quando o cliente selecionou bot próprio.
 */
export async function resolveDiscordBotOrThrow(
  admin: SupabaseClient,
  communityId: string,
  expectedWorkspaceId?: string | null
): Promise<Extract<ResolveDiscordBotResult, { ok: true }>> {
  const resolved = await resolveDiscordBotForCommunity(
    admin,
    communityId,
    expectedWorkspaceId
  );

  if (!resolved.ok) {
    const status =
      resolved.code === "community_not_found"
        ? 404
        : resolved.code === "workspace_mismatch"
          ? 403
          : 422;
    throw new DiscordBotResolutionError(
      resolved.error,
      resolved.code,
      resolved.mode,
      status
    );
  }

  return resolved;
}

/**
 * Registra evento operacional sanitizado em `bot_monitoring_events` sem tokens ou conteúdo de mensagens.
 * Ignora falhas silenciosamente se a migration 0033 ainda não tiver sido aplicada.
 */
export async function recordBotMonitoringEvent(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    communityId?: string | null;
    botName?: string | null;
    botMode?: "official" | "custom";
    eventType: string;
    status: "success" | "warning" | "error";
    durationMs?: number | null;
    errorCode?: string | null;
    errorSummary?: string | null;
    correlationId?: string;
    metadata?: Record<string, unknown>;
  }
): Promise<string> {
  const correlationId = input.correlationId ?? createCorrelationId();
  try {
    await admin.from("bot_monitoring_events").insert({
      workspace_id: input.workspaceId,
      community_id: input.communityId ?? null,
      bot_name: input.botName ?? null,
      bot_mode: input.botMode ?? "official",
      event_type: input.eventType,
      status: input.status,
      duration_ms:
        typeof input.durationMs === "number"
          ? Math.max(0, Math.round(input.durationMs))
          : null,
      error_code: input.errorCode ?? null,
      error_summary: input.errorSummary
        ? scrubSensitiveString(input.errorSummary).slice(0, 300)
        : null,
      correlation_id: correlationId,
      metadata: input.metadata ?? {},
    });
  } catch {
    // Tabela pode não existir antes de rodar migration 0033
  }
  return correlationId;
}

export async function recordBotCounterDelta(
  admin: SupabaseClient,
  communityId: string,
  deltas: {
    events?: number;
    sent?: number;
    failures?: number;
    reconnects?: number;
  }
): Promise<void> {
  try {
    await admin.rpc("increment_bot_health_counter", {
      p_community_id: communityId,
      p_events_delta: deltas.events ?? 0,
      p_sent_delta: deltas.sent ?? 0,
      p_fail_delta: deltas.failures ?? 0,
      p_reconnect_delta: deltas.reconnects ?? 0,
    });
  } catch {
    // RPC pode não existir antes de rodar migration 0033
  }
}

/**
 * Executa chamada REST na Discord API usando o bot exato da comunidade,
 * respeitando rate limit (429 Retry-After), retries seguros somente para operações idempotentes,
 * atualização de contadores e alertas automáticos deduplicados em caso de token inválido ou rate limit.
 */
export async function executeDiscordBotRest(
  admin: SupabaseClient,
  params: {
    communityId: string;
    expectedWorkspaceId?: string | null;
    path: string;
    method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    body?: unknown;
    idempotent?: boolean;
    auditReason?: string;
    operationName?: string;
    timeoutMs?: number;
  }
): Promise<{
  ok: boolean;
  status: number;
  data: unknown;
  errorCode: string | null;
  errorMessage: string | null;
  correlationId: string;
  durationMs: number;
  botMode: "official" | "custom";
}> {
  const correlationId = createCorrelationId("dc");
  const startedAt = Date.now();
  const method = params.method ?? "GET";
  const isIdempotent =
    params.idempotent ?? (method === "GET" || method === "PUT" || method === "DELETE");

  let resolved: Extract<ResolveDiscordBotResult, { ok: true }>;
  try {
    resolved = await resolveDiscordBotOrThrow(
      admin,
      params.communityId,
      params.expectedWorkspaceId
    );
  } catch (err) {
    const mode =
      err instanceof DiscordBotResolutionError ? err.mode : "official";
    const code =
      err instanceof DiscordBotResolutionError ? err.code : "resolve_error";
    const msg = summarizeSafeError(err);
    return {
      ok: false,
      status: err instanceof DiscordBotResolutionError ? err.statusCode : 422,
      data: null,
      errorCode: code,
      errorMessage: msg,
      correlationId,
      durationMs: Date.now() - startedAt,
      botMode: mode,
    };
  }

  const url = params.path.startsWith("https://")
    ? params.path
    : `https://discord.com/api/v10${params.path}`;

  const maxAttempts = isIdempotent ? 3 : 2;
  let lastStatus = 500;
  let parsedData: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const headers: Record<string, string> = {
        Authorization: `Bot ${resolved.token}`,
      };
      if (params.body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      if (params.auditReason) {
        headers["X-Audit-Log-Reason"] = encodeURIComponent(
          params.auditReason.slice(0, 120)
        );
      }

      const res = await fetch(url, {
        method,
        headers,
        body:
          params.body !== undefined ? JSON.stringify(params.body) : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(params.timeoutMs ?? 15_000),
      });

      lastStatus = res.status;

      if (res.status === 429 && attempt < maxAttempts) {
        const retryJson = (await res.json().catch(() => ({}))) as {
          retry_after?: number;
        };
        const waitMs = Math.min(
          5000,
          Math.max(400, Math.round((retryJson.retry_after ?? 1) * 1000))
        );
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }

      if (res.status >= 500 && isIdempotent && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300 * attempt));
        continue;
      }

      if (res.status === 204) {
        parsedData = null;
      } else {
        parsedData = await res.json().catch(() => null);
      }

      if (res.ok) {
        const durationMs = Date.now() - startedAt;
        if (method === "POST" && params.path.includes("/messages")) {
          await recordBotCounterDelta(admin, params.communityId, { sent: 1 });
        }
        return {
          ok: true,
          status: res.status,
          data: parsedData,
          errorCode: null,
          errorMessage: null,
          correlationId,
          durationMs,
          botMode: resolved.mode,
        };
      }

      break;
    } catch (err) {
      if (isIdempotent && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 350 * attempt));
        continue;
      }
      const durationMs = Date.now() - startedAt;
      const errMsg = summarizeSafeError(err);
      await recordBotCounterDelta(admin, params.communityId, { failures: 1 });
      await recordBotMonitoringEvent(admin, {
        workspaceId: resolved.workspaceId,
        communityId: params.communityId,
        botName: resolved.botUsername,
        botMode: resolved.mode,
        eventType: params.operationName ?? "discord.rest_error",
        status: "error",
        durationMs,
        errorCode: "network_error",
        errorSummary: errMsg,
        correlationId,
      });
      return {
        ok: false,
        status: 503,
        data: null,
        errorCode: "network_error",
        errorMessage: errMsg,
        correlationId,
        durationMs,
        botMode: resolved.mode,
      };
    }
  }

  const durationMs = Date.now() - startedAt;
  const errObj = (parsedData && typeof parsedData === "object"
    ? parsedData
    : {}) as { code?: number; message?: string };
  const errorCode =
    lastStatus === 401
      ? "token_invalid"
      : lastStatus === 429
        ? "rate_limit"
        : errObj.code
          ? String(errObj.code)
          : `http_${lastStatus}`;
  const errorMessage = scrubSensitiveString(
    errObj.message ?? `Discord API retornou HTTP ${lastStatus}.`
  );

  await recordBotCounterDelta(admin, params.communityId, { failures: 1 });
  await recordBotMonitoringEvent(admin, {
    workspaceId: resolved.workspaceId,
    communityId: params.communityId,
    botName: resolved.botUsername,
    botMode: resolved.mode,
    eventType: params.operationName ?? "discord.rest_error",
    status: lastStatus === 429 ? "warning" : "error",
    durationMs,
    errorCode,
    errorSummary: errorMessage,
    correlationId,
  });

  if (lastStatus === 401) {
    try {
      await admin
        .from("bot_health_metrics")
        .upsert(
          {
            community_id: params.communityId,
            workspace_id: resolved.workspaceId,
            platform: "discord",
            bot_mode: resolved.mode,
            bot_name: resolved.botUsername,
            bot_application_id: resolved.botApplicationId,
            connection_status: "auth_error",
            last_error_code: "401",
            last_error_message:
              "Token recusado pelo Discord (401 Unauthorized).",
            updated_at: new Date().toISOString(),
          },
          { onConflict: "community_id" }
        );
    } catch {
      // ignora se migration não aplicada
    }

    await dispatchWorkspaceNotification(admin, {
      workspaceId: resolved.workspaceId,
      communityId: params.communityId,
      type: "token_invalid",
      severity: "critical",
      title: `Token Discord inválido (${resolved.communityName})`,
      body:
        resolved.mode === "custom"
          ? "O Discord recusou o token do bot próprio. Atualize o token em Comunidades."
          : "O Discord recusou o DISCORD_BOT_TOKEN configurado.",
      linkHref: "/painel/comunidades",
      dedupKey: `discord-token-invalid-${params.communityId}`,
    });
  } else if (lastStatus === 429) {
    await dispatchWorkspaceNotification(admin, {
      workspaceId: resolved.workspaceId,
      communityId: params.communityId,
      type: "health_warning",
      severity: "warning",
      title: `Rate limit frequente no Discord (${resolved.communityName})`,
      body: "O bot atingiu o limite de requisições da API do Discord nesta operação.",
      linkHref: "/painel/comunidades/monitoramento",
      dedupKey: `discord-rate-limit-${params.communityId}`,
    });
  }

  return {
    ok: false,
    status: lastStatus,
    data: parsedData,
    errorCode,
    errorMessage,
    correlationId,
    durationMs,
    botMode: resolved.mode,
  };
}

/**
 * Executa auditoria REST rápida para bot próprio ou oficial e atualiza métricas de saúde.
 */
export async function auditAndRefreshDiscordBotHealth(
  admin: SupabaseClient,
  communityId: string,
  expectedWorkspaceId?: string | null
) {
  const startedAt = Date.now();
  const resolved = await resolveDiscordBotForCommunity(
    admin,
    communityId,
    expectedWorkspaceId
  );

  if (!resolved.ok) {
    return { ok: false as const, error: resolved.error, code: resolved.code };
  }

  const issues = await checkDiscordBotHealthRest(
    resolved.externalId,
    resolved.token,
    admin,
    communityId
  );
  const hasCritical = issues.some((i) => i.severity === "critical");
  const hasPermMissing = issues.some(
    (i) => i.code === "discord_missing_permissions" || i.code === "role_hierarchy"
  );
  const hasAuthFailed = issues.some((i) => i.code === "discord_auth_failed");

  await admin
    .from("communities")
    .update({
      health_issues: issues,
      last_health_check_at: new Date().toISOString(),
      ...(hasAuthFailed ? { bot_status: "error" } : {}),
    })
    .eq("id", communityId);

  try {
    await admin.from("bot_health_metrics").upsert(
      {
        community_id: communityId,
        workspace_id: resolved.workspaceId,
        platform: "discord",
        bot_mode: resolved.mode,
        bot_name: resolved.botUsername,
        bot_application_id: resolved.botApplicationId,
        permissions_ok: !hasPermMissing,
        last_error_code: hasAuthFailed ? "401" : null,
        last_error_message: issues[0]?.message ?? null,
        ...(hasAuthFailed
          ? { connection_status: "auth_error" }
          : hasPermMissing
            ? { connection_status: "insufficient_permissions" }
            : {}),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "community_id" }
    );
  } catch {
    // Ignora antes de aplicar migration 0033
  }

  await recordBotMonitoringEvent(admin, {
    workspaceId: resolved.workspaceId,
    communityId,
    botName: resolved.botUsername,
    botMode: resolved.mode,
    eventType: "health.audit_rest",
    status: hasCritical ? "error" : issues.length > 0 ? "warning" : "success",
    durationMs: Date.now() - startedAt,
    errorCode: issues[0]?.code ?? null,
    errorSummary: issues[0]?.message ?? "Verificação de saúde concluída.",
  });

  return { ok: true as const, issues };
}
