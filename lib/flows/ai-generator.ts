import type { SupabaseClient } from "@supabase/supabase-js";
import {
  resolveWorkspaceAiConnection,
  runWorkspaceAiCompletion,
  type AiProviderId,
} from "@/lib/ai/provider";
import {
  ALLOWED_FLOW_STEP_ACTIONS,
  PERGUNTAR_SUBTYPES,
  getFlowDefinitionJsonSchema,
  validateFlowDefinition,
  type FlowDefinition,
} from "@/lib/flows/schema";
import { sanitizeUntrustedServerString } from "@/lib/server-builder/presets";
import { extractJsonFromPastedText } from "@/lib/server-builder/schema";

export async function generateFlowDraftWithAi(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    prompt: string;
    communityName?: string | null;
    allowedDomains?: string[];
  }
): Promise<
  | {
      ok: true;
      flow: FlowDefinition;
      warnings: string[];
      provider: AiProviderId;
      model: string;
    }
  | { ok: false; error: string; statusCode?: number; code?: string }
> {
  const { summary } = await resolveWorkspaceAiConnection(
    admin,
    input.workspaceId
  );

  if (!summary.configured || summary.status !== "conectada") {
    return {
      ok: false,
      code: summary.status === "invalida" ? "ia_invalida" : "ia_nao_configurada",
      statusCode: 400,
      error:
        "Nenhuma chave de IA conectada. Cadastre sua própria chave (Anthropic, OpenAI ou Gemini) em Configurações → IA.",
    };
  }

  const schemaSummary = JSON.stringify(getFlowDefinitionJsonSchema()).slice(
    0,
    5500
  );
  const systemPrompt = [
    "Você gera apenas JSON válido representando um Fluxo de Conversa para Discord/Telegram no Painefy.",
    "REGRAS OBRIGATÓRIAS:",
    "1. Nunca inclua campos pedindo número de cartão, CVV ou validade.",
    "2. Retorne APENAS JSON puro (sem markdown fora do JSON).",
    "3. Tipos de passo permitidos: mensagem, perguntar, condicao, requisicao_http, mostrar_cobranca_externa, aguardar_evento, acoes, fim.",
    `4. Subtipos de 'perguntar': ${PERGUNTAR_SUBTYPES.join(", ")}.`,
    `5. Ações permitidas no passo 'acoes': ${ALLOWED_FLOW_STEP_ACTIONS.join(", ")}.`,
    "6. Sempre inclua um passo final 'fim' e mantenha todos os IDs conectados.",
    `Schema resumido:\n${schemaSummary}`,
  ].join("\n");

  const safeCommunity = input.communityName
    ? sanitizeUntrustedServerString(input.communityName, 80)
    : "Todas do workspace";

  const userPrompt = [
    `COMUNIDADE ALVO: ${safeCommunity}`,
    `OBJETIVO DESCRITO PELO ADMINISTRADOR:\n${input.prompt.trim().slice(0, 2000)}`,
  ].join("\n\n");

  const first = await runWorkspaceAiCompletion(admin, input.workspaceId, {
    system: systemPrompt,
    userPrompt,
    maxTokens: 3200,
    temperature: 0.2,
    jsonMode: true,
    maxPromptChars: 8_000,
    disableSafetySuffix: true,
  });

  if (!first.ok) {
    return {
      ok: false,
      code: first.code,
      statusCode: first.code === "limite_mensal_atingido" ? 429 : 422,
      error: first.error || "Não foi possível gerar o fluxo com IA.",
    };
  }

  try {
    let candidateObj = extractJsonFromPastedText(first.text);
    let check = validateFlowDefinition(candidateObj, {
      allowedDomains: input.allowedDomains ?? [],
    });

    if (!check.valid || !check.definition) {
      const repair = await runWorkspaceAiCompletion(admin, input.workspaceId, {
        system: systemPrompt,
        userPrompt: `Corrija os seguintes erros no JSON de fluxo mantendo o pedido original (${input.prompt.trim().slice(0, 600)}):\n${check.errors.join("; ")}\n\nJSON:\n${first.text.slice(0, 4500)}`,
        maxTokens: 3200,
        temperature: 0.2,
        jsonMode: true,
        maxPromptChars: 8_000,
        disableSafetySuffix: true,
      });
      if (repair.ok) {
        candidateObj = extractJsonFromPastedText(repair.text);
        check = validateFlowDefinition(candidateObj, {
          allowedDomains: input.allowedDomains ?? [],
        });
      }
    }

    if (!check.valid || !check.definition) {
      return {
        ok: false,
        statusCode: 422,
        error:
          check.errors[0] ??
          "A IA gerou uma estrutura que não passou na validação do fluxo.",
      };
    }

    return {
      ok: true,
      flow: check.definition,
      warnings: check.warnings,
      provider: first.provider!,
      model: first.model!,
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      error:
        err instanceof Error
          ? err.message
          : "Erro ao processar resposta do provedor de IA.",
    };
  }
}
