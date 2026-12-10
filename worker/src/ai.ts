import type { SupabaseClient } from "@supabase/supabase-js";
import type { Message } from "discord.js";
import { workerCaches } from "./cache.js";
import { emitEvent } from "./events.js";
import { formatDiscordError } from "./errors.js";
import type { CommunityTaskQueue } from "./queue.js";

const SUSPICIOUS_REGEX =
  /(https?:\/\/\S+|t\.me\/\S+|discord\.gg\/\S+|free nitro|airdrop|pix dobrado|renda extra|ganhe dinheiro|cripto grátis|clique aqui|urubu do pix)/i;

function getMonthKey(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function wrapUntrusted(text: string): string {
  const safe = text.replace(/<\/?untrusted_community_message>/gi, "");
  return `<untrusted_community_message>\n${safe}\n</untrusted_community_message>`;
}

/**
 * Pré-checagem rápida no banco para evitar chamadas desnecessárias ou loops quando
 * a chave BYOK está ausente, inválida ou o limite mensal já foi atingido.
 */
async function canRunWorkspaceAi(
  admin: SupabaseClient,
  workspaceId: string,
  communityId?: string
): Promise<{
  ready: boolean;
  settings: {
    summary_enabled?: boolean;
    spam_check_enabled?: boolean;
    faq_enabled?: boolean;
    faq_channel_id?: string | null;
    monthly_limit_calls?: number;
  } | null;
}> {
  const cacheKey = `${workspaceId}:${communityId ?? "*"}`;
  return workerCaches.aiPrecheck.getOrLoad(cacheKey, async () => {
    const queries: [
      PromiseLike<{ data: Record<string, unknown> | null }>,
      PromiseLike<{ data: Record<string, unknown> | null }>,
      PromiseLike<{ data: Record<string, unknown> | null }>,
      PromiseLike<{ data: Record<string, unknown> | null }> | null
    ] = [
      admin
        .from("ai_connections")
        .select("encrypted_api_key, enabled, last_test_ok")
        .eq("workspace_id", workspaceId)
        .maybeSingle(),
      admin
        .from("ai_settings")
        .select(
          "summary_enabled, spam_check_enabled, faq_enabled, faq_channel_id, monthly_limit_calls"
        )
        .eq("workspace_id", workspaceId)
        .maybeSingle(),
      admin
        .from("ai_usage")
        .select("calls_count")
        .eq("workspace_id", workspaceId)
        .eq("month_key", getMonthKey())
        .maybeSingle(),
      communityId
        ? admin
            .from("communities")
            .select("ai_enabled")
            .eq("id", communityId)
            .maybeSingle()
        : null,
    ];

    const [connRes, settingsRes, usageRes, commRes] = await Promise.all([
      queries[0],
      queries[1],
      queries[2],
      queries[3],
    ]);

    if (communityId && !commRes?.data?.ai_enabled) {
      return { ready: false, settings: null };
    }

    const conn = connRes.data;
    if (
      !conn?.encrypted_api_key ||
      conn.enabled === false ||
      conn.last_test_ok === false
    ) {
      return { ready: false, settings: null };
    }

    const settings = settingsRes.data as {
      summary_enabled?: boolean;
      spam_check_enabled?: boolean;
      faq_enabled?: boolean;
      faq_channel_id?: string | null;
      monthly_limit_calls?: number;
    } | null;

    if (!settings) return { ready: false, settings: null };

    const limit = Number(settings.monthly_limit_calls ?? 500);
    const calls = Number(usageRes.data?.calls_count ?? 0);
    if (calls >= limit) {
      return { ready: false, settings: null };
    }

    return { ready: true, settings };
  });
}

/**
 * Toda chamada de IA passa EXCLUSIVAMENTE pela camada única lib/ai/provider.ts no painel.
 */
async function callCentralAiProvider(
  workspaceId: string,
  opts: {
    system: string;
    userPrompt: string;
    maxTokens?: number;
    temperature?: number;
  }
): Promise<string | null> {
  const baseUrl = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.CRON_SECRET?.trim();
  if (!baseUrl || !secret) return null;

  try {
    const res = await fetch(`${baseUrl}/api/internal/ai/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        workspaceId,
        system: opts.system,
        userPrompt: opts.userPrompt,
        maxTokens: opts.maxTokens ?? 400,
        temperature: opts.temperature,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      text?: string;
    };
    return data.ok && data.text ? data.text.trim() : null;
  } catch {
    return null;
  }
}

export async function analyzeDiscordMessageWithAi(
  admin: SupabaseClient,
  queue: CommunityTaskQueue,
  input: {
    workspaceId: string;
    communityId: string;
    channelId: string;
    messageId: string;
    message: Message;
    content: string;
  }
): Promise<void> {
  const { ready, settings } = await canRunWorkspaceAi(
    admin,
    input.workspaceId,
    input.communityId
  );
  if (!ready || !settings) return;
  if (!settings.spam_check_enabled && !settings.faq_enabled) return;

  let flagged = false;
  const trimmed = input.content.trim();
  const suspicious =
    trimmed.length >= 8 &&
    (SUSPICIOUS_REGEX.test(trimmed) ||
      (trimmed.length >= 25 &&
        (trimmed.match(/[A-ZÀ-Ú]/g) ?? []).length / trimmed.length > 0.72));

  if (settings.spam_check_enabled && suspicious) {
    const raw = await callCentralAiProvider(input.workspaceId, {
      system:
        'Classifique a mensagem quanto a golpe, spam ou toxicidade grave. Responda APENAS JSON válido: {"flagged": boolean, "category": "scam"|"spam"|"toxic"|"clean", "reason": "frase curta"}. Seja conservador.',
      userPrompt: wrapUntrusted(trimmed.slice(0, 1200)),
      maxTokens: 160,
      temperature: 0,
    });

    if (raw) {
      try {
        const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim()) as {
          flagged?: boolean;
          category?: string;
          reason?: string;
        };
        if (parsed.flagged) {
          flagged = true;
          await emitEvent(admin, {
            workspaceId: input.workspaceId,
            communityId: input.communityId,
            type: "moderation.action",
            payload: {
              ai_flag: true,
              auto_executed: false,
              message_id: input.messageId,
              channel_id: input.channelId,
              external_user_id: input.message.author.id,
              category: parsed.category ?? "spam",
              reason: parsed.reason ?? "Suspeita detectada pela IA.",
            },
          });

          await admin.from("pending_actions").insert({
            workspace_id: input.workspaceId,
            tool_name: "delete_message",
            params: {
              source: "ai_classifier",
              community_id: input.communityId,
              message_id: input.messageId,
              channel_id: input.channelId,
              external_user_id: input.message.author.id,
              category: parsed.category ?? "spam",
              reason: parsed.reason ?? "Conteúdo sinalizado pela IA",
              preview: trimmed.slice(0, 160),
            },
            summary: `[IA: ${parsed.category ?? "spam"}] Apagar mensagem suspeita: "${trimmed.slice(0, 80)}"`,
            status: "pending",
          });
        }
      } catch {
        // Ignora parse inválido
      }
    }
  }

  const looksLikeQuestion =
    trimmed.includes("?") ||
    /^(como|onde|qual|quais|quando|quanto|posso|consigo|tem como)\b/i.test(
      trimmed
    );

  if (
    !flagged &&
    settings.faq_enabled &&
    looksLikeQuestion &&
    (!settings.faq_channel_id || settings.faq_channel_id === input.channelId)
  ) {
    const { data: docs } = await admin
      .from("knowledge_docs")
      .select("title, content")
      .eq("workspace_id", input.workspaceId)
      .eq("enabled", true)
      .limit(12);

    if (docs && docs.length > 0) {
      const ctx = docs
        .map((d) => `### ${d.title}\n${d.content}`)
        .join("\n\n")
        .slice(0, 8000);

      const answer = await callCentralAiProvider(input.workspaceId, {
        system:
          "Responda à dúvida em português do Brasil usando EXCLUSIVAMENTE os documentos abaixo. Se a resposta não estiver clara nos documentos, responda apenas NAO_SEI. Máximo 3 frases.",
        userPrompt: `DOCUMENTOS:\n${ctx}\n\nPERGUNTA:\n${wrapUntrusted(trimmed.slice(0, 600))}`,
        maxTokens: 250,
        temperature: 0.1,
      });

      if (answer && !answer.toUpperCase().includes("NAO_SEI")) {
        try {
          const sent = await queue.enqueue(input.communityId, () =>
            input.message.reply(answer)
          );
          await admin.from("messages").upsert(
            {
              community_id: input.communityId,
              channel_id: input.channelId,
              identity_id: null,
              external_message_id: sent.id,
              content: answer,
              attachments: [],
              direction: "out",
              reply_to: input.messageId,
              created_at: sent.createdAt.toISOString(),
            },
            { onConflict: "community_id,external_message_id" }
          );
        } catch (err) {
          console.warn("[Worker AI FAQ Reply]", formatDiscordError(err));
        }
      }
    }
  }
}

export function startAiSummaryScheduler(admin: SupabaseClient): void {
  const runDailyCheck = async () => {
    const { data: workspaces } = await admin
      .from("ai_settings")
      .select("workspace_id")
      .eq("summary_enabled", true);

    const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

    for (const ws of workspaces ?? []) {
      const { ready } = await canRunWorkspaceAi(admin, ws.workspace_id);
      if (!ready) continue;

      const { data: recentSummary } = await admin
        .from("summaries")
        .select("id")
        .eq("workspace_id", ws.workspace_id)
        .gte("created_at", since24h)
        .limit(1)
        .maybeSingle();

      if (recentSummary) continue;

      const { data: comms } = await admin
        .from("communities")
        .select("id, ai_enabled")
        .eq("workspace_id", ws.workspace_id)
        .eq("ai_enabled", true);

      const commIds = (comms ?? []).map((c) => c.id);
      if (commIds.length === 0) continue;

      const { data: msgs } = await admin
        .from("messages")
        .select("content, direction, channels(name)")
        .in("community_id", commIds)
        .is("deleted_at", null)
        .gte("created_at", since24h)
        .order("created_at", { ascending: false })
        .limit(100);

      if (!msgs || msgs.length < 5) continue;

      const lines = msgs
        .reverse()
        .map((m) => {
          const chRaw = m.channels as { name?: string } | Array<{ name?: string }> | null;
          const chName = (Array.isArray(chRaw) ? chRaw[0] : chRaw)?.name ?? "canal";
          return `[#${chName}] ${m.direction === "out" ? "Equipe" : "Membro"}: ${m.content.slice(0, 220)}`;
        })
        .join("\n")
        .slice(0, 12000);

      const summary = await callCentralAiProvider(ws.workspace_id, {
        system:
          "Resuma em português em 3 bullets curtos: 1) Assuntos quentes, 2) Dúvidas recorrentes, 3) Sentimento geral.",
        userPrompt: `Mensagens das últimas 24h (${msgs.length}):\n${wrapUntrusted(lines)}`,
        maxTokens: 550,
      });

      if (summary) {
        await admin.from("summaries").insert({
          workspace_id: ws.workspace_id,
          community_id: null,
          period: "daily",
          content: summary,
          messages_count: msgs.length,
        });
      }
    }
  };

  setInterval(() => {
    void runDailyCheck();
  }, 6 * 3600 * 1000);
}
