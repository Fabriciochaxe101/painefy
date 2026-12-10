import type { EdgeQueueMetrics } from "./observability.ts";

export interface PersistedWebhookDeliveryContext {
  id: string;
  endpoint_id: string;
  event_id: string;
  status: "pending" | "success" | "failed";
  attempts: number;
  next_attempt_at: string;
  webhook_endpoints: {
    id: string;
    workspace_id: string;
    url: string;
    encrypted_secret: string | null;
    event_types: string[];
    enabled: boolean;
  } | null;
  events: {
    id: string;
    workspace_id: string;
    community_id: string | null;
    type: string;
    payload: Record<string, unknown>;
    created_at: string;
  } | null;
}

export interface EdgeSupabaseStore {
  getWebhookDelivery(
    deliveryId: string
  ): Promise<PersistedWebhookDeliveryContext | null>;
  updateWebhookDelivery(
    deliveryId: string,
    patch: {
      status: "pending" | "success" | "failed";
      attempts?: number;
      response_status?: number | null;
      response_ms?: number | null;
      next_attempt_at?: string;
      last_error?: string | null;
    },
    onlyIfStatus?: "pending"
  ): Promise<boolean>;
}

/**
 * Cliente PostgREST leve para Cloudflare Workers (sem dependências Node.js),
 * contabilizando cada operação no Supabase em `EdgeQueueMetrics`.
 */
export function createEdgeSupabaseStore(config: {
  supabaseUrl: string;
  serviceRoleKey: string;
  metrics: EdgeQueueMetrics;
  fetchImpl?: typeof fetch;
}): EdgeSupabaseStore {
  const baseUrl = config.supabaseUrl.trim().replace(/\/+$/, "");
  const headers = {
    apikey: config.serviceRoleKey.trim(),
    Authorization: `Bearer ${config.serviceRoleKey.trim()}`,
    "Content-Type": "application/json",
  };
  const doFetch = config.fetchImpl ?? fetch;

  return {
    async getWebhookDelivery(deliveryId: string) {
      config.metrics.supabaseOps += 1;
      const select = encodeURIComponent(
        "id,endpoint_id,event_id,status,attempts,next_attempt_at,webhook_endpoints(id,workspace_id,url,encrypted_secret,event_types,enabled),events(id,workspace_id,community_id,type,payload,created_at)"
      );
      const url = `${baseUrl}/rest/v1/webhook_deliveries?id=eq.${encodeURIComponent(deliveryId)}&select=${select}&limit=1`;
      const res = await doFetch(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        throw new Error(`Supabase REST GET webhook_deliveries falhou (${res.status})`);
      }
      const rows = (await res.json()) as PersistedWebhookDeliveryContext[];
      return rows[0] ?? null;
    },

    async updateWebhookDelivery(deliveryId, patch, onlyIfStatus) {
      config.metrics.supabaseOps += 1;
      const statusFilter = onlyIfStatus
        ? `&status=eq.${encodeURIComponent(onlyIfStatus)}`
        : "";
      const url = `${baseUrl}/rest/v1/webhook_deliveries?id=eq.${encodeURIComponent(deliveryId)}${statusFilter}`;
      const res = await doFetch(url, {
        method: "PATCH",
        headers: {
          ...headers,
          Prefer: "return=representation",
        },
        body: JSON.stringify(patch),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        throw new Error(`Supabase REST PATCH webhook_deliveries falhou (${res.status})`);
      }
      const updated = (await res.json().catch(() => [])) as Array<{ id: string }>;
      return updated.length > 0;
    },
  };
}
