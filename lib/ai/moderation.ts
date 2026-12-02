import type { SupabaseClient } from "@supabase/supabase-js";
import { emitEvent } from "@/lib/events";
import {
  getOrCreateAiSettings,
  isCommunityAiEnabled,
  resolveWorkspaceAiConnection,
  runWorkspaceAiCompletion,
  wrapUntrusted,
} from "./provider";

const SUSPICIOUS_REGEX =
  /(https?:\/\/\S+|t\.me\/\S+|discord\.gg\/\S+|free nitro|airdrop|pix dobrado|renda extra|ganhe dinheiro|cripto grátis|clique aqui|urubu do pix)/i;

export function shouldRunCheapSpamPreFilter(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 8) return false;
  if (SUSPICIOUS_REGEX.test(trimmed)) return true;

  const upperCount = (trimmed.match(/[A-ZÀ-Ú]/g) ?? []).length;
  if (trimmed.length >= 25 && upperCount / trimmed.length > 0.72) {
    return true;
  }

  return false;
}

export async function analyzeInboundWithAi(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    communityId: string;
    channelId: string;
    messageId: string;
    externalUserId: string;
    content: string;
  }
): Promise<{
  flagged: boolean;
  faqAnswer: string | null;
}> {
  const [{ summary }, communityEnabled, settings] = await Promise.all([
    resolveWorkspaceAiConnection(admin, input.workspaceId),
    isCommunityAiEnabled(admin, input.communityId),
    getOrCreateAiSettings(admin, input.workspaceId),
  ]);

  if (!communityEnabled || !summary.configured || summary.status !== "conectada") {
    return { flagged: false, faqAnswer: null };
  }

  let flagged = false;
  let faqAnswer: string | null = null;

  // 1. Classificador de spam/toxicidade (apenas sinaliza — nunca modera sozinho)
  if (settings.spam_check_enabled && shouldRunCheapSpamPreFilter(input.content)) {
    const res = await runWorkspaceAiCompletion(admin, input.workspaceId, {
      system:
        "Você classifica mensagens de comunidades online brasileiras quanto a golpe (scam), spam ou toxicidade grave. Responda APENAS em JSON válido: {\"flagged\": boolean, \"category\": \"scam\"|\"spam\"|\"toxic\"|\"clean\", \"reason\": \"frase curta em português\"}. Seja conservador para evitar falsos positivos.",
      userPrompt: `Classifique a mensagem abaixo:\n${wrapUntrusted(input.content.slice(0, 1200))}`,
      maxTokens: 180,
      temperature: 0,
    });

    if (res.ok && res.text) {
      try {
        const cleanJson = res.text.replace(/```json|```/g, "").trim();
        const parsed = JSON.parse(cleanJson) as {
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
              external_user_id: input.externalUserId,
              category: parsed.category ?? "spam",
              reason: parsed.reason ?? "Suspeita detectada pela IA.",
            },
          });

          // Cria sugestão para revisão humana na fila /aprovacoes (sem executar sozinha)
          await admin.from("pending_actions").insert({
            workspace_id: input.workspaceId,
            tool_name: "delete_message",
            params: {
              source: "ai_classifier",
              community_id: input.communityId,
              message_id: input.messageId,
              channel_id: input.channelId,
              external_user_id: input.externalUserId,
              category: parsed.category ?? "spam",
              reason: parsed.reason ?? "Conteúdo sinalizado pela IA",
              preview: input.content.slice(0, 160),
            },
            summary: `[IA: ${parsed.category ?? "spam"}] Apagar mensagem suspeita: "${input.content.slice(0, 80)}"`,
            status: "pending",
          });
        }
      } catch {
        // Ignora erro de parse do classificador
      }
    }
  }

  // 2. FAQ automático baseado em knowledge_docs
  const trimmed = input.content.trim();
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
      const docsContext = docs
        .map((d) => `### ${d.title}\n${d.content}`)
        .join("\n\n")
        .slice(0, 8000);

      const res = await runWorkspaceAiCompletion(admin, input.workspaceId, {
        system:
          "Você é o assistente de FAQ da comunidade. Responda à dúvida do membro em português do Brasil usando EXCLUSIVAMENTE os documentos fornecidos. Se a resposta não estiver claramente nos documentos, responda exatamente: NAO_SEI. Respostas curtas (máximo 3 frases).",
        userPrompt: `DOCUMENTOS OFICIAIS:\n${docsContext}\n\nPERGUNTA DO MEMBRO:\n${wrapUntrusted(trimmed.slice(0, 600))}`,
        maxTokens: 250,
        temperature: 0.1,
      });

      if (res.ok && res.text && !res.text.toUpperCase().includes("NAO_SEI")) {
        faqAnswer = res.text;
      }
    }
  }

  return { flagged, faqAnswer };
}
