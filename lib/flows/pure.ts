import crypto from "node:crypto";
import QRCode from "qrcode";
import { z } from "zod";
import {
  ALLOWED_FLOW_STEP_ACTIONS,
  FLOW_LIMITS,
  PERGUNTAR_SUBTYPES,
  isForbiddenCardField,
  type PerguntarSubtype,
} from "./shared.ts";

export {
  ALLOWED_FLOW_STEP_ACTIONS,
  FLOW_LIMITS,
  PERGUNTAR_SUBTYPES,
  isForbiddenCardField,
  type PerguntarSubtype,
};

const stepIdSchema = z
  .string()
  .trim()
  .min(1, "ID do passo é obrigatório.")
  .max(64)
  .regex(
    /^[a-zA-Z0-9_-]+$/,
    "ID do passo deve conter apenas letras, números, hífen ou _."
  );

const varKeySchema = z
  .string()
  .trim()
  .min(1, "Chave da resposta é obrigatória.")
  .max(48)
  .regex(
    /^[a-zA-Z][a-zA-Z0-9_]*$/,
    "Chave deve começar com letra e conter apenas letras, números ou _."
  )
  .refine((v) => !isForbiddenCardField(v), {
    message:
      "É proibido criar campo para dados de cartão (número, CVV ou validade).",
  });

export const flowButtonSchema = z.object({
  label: z.string().trim().min(1).max(80),
  next_passo: stepIdSchema.optional(),
});

export const mensagemStepSchema = z.object({
  id: stepIdSchema,
  tipo: z.literal("mensagem"),
  texto: z.string().trim().min(1, "Texto da mensagem é obrigatório.").max(1900),
  imagem_url: z.string().trim().url().max(500).optional(),
  botoes: z.array(flowButtonSchema).max(5).optional().default([]),
  colunas: z.number().int().min(1).max(3).optional(),
  next_passo: stepIdSchema.optional(),
});

export const perguntarOptionSchema = z.object({
  label: z.string().trim().min(1).max(80),
  valor: z.string().trim().min(1).max(80),
});

export const perguntarStepSchema = z.object({
  id: stepIdSchema,
  tipo: z.literal("perguntar"),
  chave: varKeySchema,
  rotulo: z
    .string()
    .trim()
    .min(1, "Rótulo da pergunta é obrigatório.")
    .max(300)
    .refine((v) => !isForbiddenCardField(v), {
      message: "É proibido solicitar número de cartão, CVV ou validade.",
    }),
  subtipo: z.enum(PERGUNTAR_SUBTYPES),
  obrigatorio: z.boolean().optional().default(true),
  valor_padrao: z.string().trim().max(120).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  regex: z.string().max(200).optional(),
  opcoes: z.array(perguntarOptionSchema).max(10).optional().default([]),
  colunas: z.number().int().min(1).max(3).optional(),
  mensagem_erro: z.string().trim().max(300).optional(),
  max_tentativas: z.number().int().min(1).max(10).optional().default(3),
  next_passo: stepIdSchema.optional(),
});

export const condicaoStepSchema = z.object({
  id: stepIdSchema,
  tipo: z.literal("condicao"),
  var: z.string().trim().min(1).max(64),
  operador: z.enum([
    "igual",
    "diferente",
    "contem",
    "maior",
    "menor",
    "existe",
  ]),
  valor: z.union([z.string(), z.number(), z.boolean()]).optional(),
  then_passo: stepIdSchema,
  else_passo: stepIdSchema,
});

export const requisicaoHttpStepSchema = z.object({
  id: stepIdSchema,
  tipo: z.literal("requisicao_http"),
  url: z
    .string()
    .trim()
    .url("URL inválida.")
    .max(500)
    .refine((u) => u.startsWith("https://"), {
      message: "requisição HTTP aceita apenas HTTPS.",
    }),
  body_template: z.record(z.unknown()).optional().default({}),
  output_map: z
    .object({
      reference: z.string().trim().max(48).optional().default("reference"),
      pix_code: z.string().trim().max(48).optional().default("pix_code"),
      checkout_url: z.string().trim().max(48).optional().default("checkout_url"),
      expires_at: z.string().trim().max(48).optional().default("expires_at"),
      message: z.string().trim().max(48).optional().default("message"),
    })
    .optional()
    .default({}),
  erro_passo: stepIdSchema.optional(),
  next_passo: stepIdSchema.optional(),
});

export const mostrarCobrancaExternaStepSchema = z.object({
  id: stepIdSchema,
  tipo: z.literal("mostrar_cobranca_externa"),
  titulo: z.string().trim().max(120).optional().default("Pagamento externo"),
  texto: z.string().trim().max(1000).optional(),
  pix_code_var: z.string().trim().max(48).optional().default("pix_code"),
  checkout_url_var: z.string().trim().max(48).optional().default("checkout_url"),
  expires_at_var: z.string().trim().max(48).optional().default("expires_at"),
  mostrar_botao_ja_paguei: z.boolean().optional().default(true),
  ja_paguei_passo: stepIdSchema.optional(),
  next_passo: stepIdSchema.optional(),
});

export const aguardarEventoStepSchema = z.object({
  id: stepIdSchema,
  tipo: z.literal("aguardar_evento"),
  evento: z.string().trim().min(1).max(80).optional().default("payment_confirmed"),
  referencia_var: z.string().trim().max(48).optional().default("reference"),
  timeout_minutos: z.number().int().min(1).max(1440).optional().default(15),
  timeout_passo: stepIdSchema.optional(),
  next_passo: stepIdSchema.optional(),
});

export const flowActionItemSchema = z
  .object({
    type: z.enum(ALLOWED_FLOW_STEP_ACTIONS),
    role_id: z.string().trim().max(80).optional(),
    text: z.string().max(1900).optional(),
    channel_id: z.string().uuid().optional(),
    event_type: z.string().trim().max(80).optional(),
    url: z.string().trim().max(500).optional(),
    titulo: z.string().trim().max(140).optional(),
  })
  .passthrough();

export const acoesStepSchema = z.object({
  id: stepIdSchema,
  tipo: z.literal("acoes"),
  acoes: z.array(flowActionItemSchema).min(1).max(10),
  next_passo: stepIdSchema.optional(),
});

export const fimStepSchema = z.object({
  id: stepIdSchema,
  tipo: z.literal("fim"),
  texto: z.string().trim().max(1500).optional(),
});

export const flowStepSchema = z.discriminatedUnion("tipo", [
  mensagemStepSchema,
  perguntarStepSchema,
  condicaoStepSchema,
  requisicaoHttpStepSchema,
  mostrarCobrancaExternaStepSchema,
  aguardarEventoStepSchema,
  acoesStepSchema,
  fimStepSchema,
]);

export type FlowStep = z.infer<typeof flowStepSchema>;
export type FlowActionItem = z.infer<typeof flowActionItemSchema>;

export const flowTriggerSchema = z.object({
  tipo: z.enum(["botao", "comando", "palavra_chave"]).default("botao"),
  comando: z.string().trim().max(32).optional(),
  palavra_chave: z.string().trim().max(64).optional(),
  canal_id: z.string().uuid().optional(),
  label_botao: z.string().trim().max(80).optional().default("Iniciar atendimento"),
});

export const flowConfigSchema = z.object({
  timeout_minutos: z
    .number()
    .int()
    .min(1)
    .max(1440)
    .optional()
    .default(FLOW_LIMITS.defaultTimeoutMinutes),
  max_inicios_por_usuario_hora: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(FLOW_LIMITS.defaultMaxStartsPerHour),
  aviso_privacidade: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .default(
      "Seus dados informados neste fluxo serão utilizados apenas para processar sua solicitação e apagados após a conclusão ou em até 24 horas."
    ),
  consentimento_obrigatorio: z.boolean().optional().default(true),
  retencao_horas: z
    .number()
    .int()
    .min(1)
    .max(720)
    .optional()
    .default(FLOW_LIMITS.defaultRetentionHours),
  dominios_permitidos: z
    .array(z.string().trim().max(255))
    .max(30)
    .optional()
    .default([]),
  plataformas: z
    .array(z.enum(["discord", "telegram"]))
    .max(2)
    .optional()
    .default([]),
  canais_permitidos: z
    .array(z.string().trim().max(64))
    .max(30)
    .optional()
    .default([]),
  cargos_permitidos: z
    .array(z.string().trim().max(64))
    .max(30)
    .optional()
    .default([]),
  permitir_voltar: z.boolean().optional().default(true),
  permitir_reiniciar: z.boolean().optional().default(true),
  permitir_multiplas_sessoes: z.boolean().optional().default(false),
});

export const flowDefinitionSchema = z.object({
  nome: z.string().trim().min(2).max(120).optional(),
  descricao: z.string().trim().max(400).optional().default(""),
  gatilho: flowTriggerSchema
    .optional()
    .default({ tipo: "botao", label_botao: "Iniciar atendimento" }),
  passos: z
    .array(flowStepSchema)
    .min(1, "O fluxo deve conter ao menos 1 passo.")
    .max(FLOW_LIMITS.maxSteps, `Máximo de ${FLOW_LIMITS.maxSteps} passos por fluxo.`),
  config: flowConfigSchema.optional().default({}),
});

export type FlowDefinition = z.infer<typeof flowDefinitionSchema>;
export type FlowDefinitionInput = z.input<typeof flowDefinitionSchema>;
export type FlowConfig = z.infer<typeof flowConfigSchema>;

export interface FlowValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  definition: FlowDefinition | null;
}

function stepTransitions(
  step: FlowStep,
  defaultNext?: string
): Array<{ target: string; isPauseOrInput: boolean }> {
  const refs: Array<{ target: string; isPauseOrInput: boolean }> = [];
  const pushesPause =
    step.tipo === "perguntar" ||
    step.tipo === "aguardar_evento" ||
    (step.tipo === "mensagem" && step.botoes.length > 0) ||
    (step.tipo === "mostrar_cobranca_externa" && step.mostrar_botao_ja_paguei);

  if (step.tipo === "condicao") {
    refs.push({ target: step.then_passo, isPauseOrInput: false });
    refs.push({ target: step.else_passo, isPauseOrInput: false });
    return refs;
  }

  if (step.tipo === "mensagem") {
    for (const btn of step.botoes) {
      if (btn.next_passo) {
        refs.push({ target: btn.next_passo, isPauseOrInput: true });
      } else if (defaultNext) {
        refs.push({ target: defaultNext, isPauseOrInput: pushesPause });
      }
    }
    if (step.next_passo) {
      refs.push({ target: step.next_passo, isPauseOrInput: pushesPause });
    } else if (step.botoes.length === 0 && defaultNext) {
      refs.push({ target: defaultNext, isPauseOrInput: false });
    }
    return refs;
  }

  if (step.tipo === "requisicao_http") {
    if (step.erro_passo) {
      refs.push({ target: step.erro_passo, isPauseOrInput: false });
    }
    if (step.next_passo ?? defaultNext) {
      refs.push({
        target: (step.next_passo ?? defaultNext)!,
        isPauseOrInput: false,
      });
    }
    return refs;
  }

  if (step.tipo === "mostrar_cobranca_externa") {
    if (step.ja_paguei_passo) {
      refs.push({ target: step.ja_paguei_passo, isPauseOrInput: true });
    }
    if (step.next_passo ?? defaultNext) {
      refs.push({
        target: (step.next_passo ?? defaultNext)!,
        isPauseOrInput: pushesPause,
      });
    }
    return refs;
  }

  if (step.tipo === "aguardar_evento") {
    if (step.timeout_passo) {
      refs.push({ target: step.timeout_passo, isPauseOrInput: true });
    }
    if (step.next_passo ?? defaultNext) {
      refs.push({
        target: (step.next_passo ?? defaultNext)!,
        isPauseOrInput: true,
      });
    }
    return refs;
  }

  if (step.tipo === "perguntar" || step.tipo === "acoes") {
    const next = step.next_passo ?? defaultNext;
    if (next) refs.push({ target: next, isPauseOrInput: pushesPause });
  }

  return refs;
}

export function validateFlowDefinition(
  rawInput: unknown,
  options?: { allowedDomains?: string[] }
): FlowValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const parsed = flowDefinitionSchema.safeParse(rawInput);
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 10)) {
      const p = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      errors.push(`${p}${issue.message}`);
    }
    return { valid: false, errors, warnings, definition: null };
  }

  const def = parsed.data;
  const stepMap = new Map<string, FlowStep>();
  const indexMap = new Map<string, number>();

  def.passos.forEach((step, idx) => {
    if (stepMap.has(step.id)) {
      errors.push(`ID de passo duplicado: "${step.id}".`);
    } else {
      stepMap.set(step.id, step);
      indexMap.set(step.id, idx);
    }
  });

  if (errors.length > 0) {
    return { valid: false, errors, warnings, definition: null };
  }

  const allowedSet = (options?.allowedDomains ?? [])
    .concat(def.config.dominios_permitidos ?? [])
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);

  for (let idx = 0; idx < def.passos.length; idx++) {
    const step = def.passos[idx];
    const defaultNext = def.passos[idx + 1]?.id;
    const refs = stepTransitions(step, defaultNext);

    for (const r of refs) {
      if (!stepMap.has(r.target)) {
        errors.push(`Passo "${step.id}" aponta para destino inexistente "${r.target}".`);
      }
    }

    if (
      step.tipo === "perguntar" &&
      (step.subtipo === "escolha" || step.subtipo === "multi_escolha") &&
      step.opcoes.length < 2
    ) {
      errors.push(`Pergunta "${step.id}" do tipo ${step.subtipo} precisa de pelo menos 2 opções.`);
    }

    if (step.tipo === "perguntar" && step.regex) {
      try {
        new RegExp(step.regex);
      } catch {
        errors.push(`Passo "${step.id}" possui regex inválida.`);
      }
    }

    if (step.tipo === "requisicao_http") {
      try {
        const u = new URL(step.url);
        const host = u.hostname.toLowerCase();
        if (
          host === "localhost" ||
          host.endsWith(".local") ||
          host.endsWith(".internal")
        ) {
          errors.push(`Passo "${step.id}": hostname interno bloqueado por proteção SSRF.`);
        } else if (
          allowedSet.length > 0 &&
          !allowedSet.some((d) => host === d || host.endsWith(`.${d}`))
        ) {
          errors.push(
            `Passo "${step.id}": domínio "${host}" não está na lista de domínios permitidos.`
          );
        }
      } catch {
        errors.push(`Passo "${step.id}": URL HTTP inválida.`);
      }
    }

    if (step.tipo === "acoes") {
      for (const act of step.acoes) {
        if ((act.type === "add_role" || act.type === "remove_role") && !act.role_id) {
          errors.push(`Passo "${step.id}": ação ${act.type} exige role_id.`);
        }
        if (act.type === "send_dm" && !act.text?.trim()) {
          errors.push(`Passo "${step.id}": ação send_dm exige text.`);
        }
        if (act.type === "call_webhook" && (!act.url || !act.url.startsWith("https://"))) {
          errors.push(`Passo "${step.id}": ação call_webhook exige URL HTTPS.`);
        }
      }
    }
  }

  const reachable = new Set<string>();
  const queue: string[] = [def.passos[0].id];
  while (queue.length > 0) {
    const curId = queue.shift()!;
    if (reachable.has(curId)) continue;
    reachable.add(curId);
    const step = stepMap.get(curId);
    const curIdx = indexMap.get(curId) ?? 0;
    if (!step) continue;
    const defaultNext = def.passos[curIdx + 1]?.id;
    for (const edge of stepTransitions(step, defaultNext)) {
      if (!reachable.has(edge.target)) {
        queue.push(edge.target);
      }
    }
  }

  for (const step of def.passos) {
    if (!reachable.has(step.id)) {
      warnings.push(`Passo "${step.id}" está inalcançável a partir do início.`);
    }
  }

  const visited = new Set<string>();
  const onStack = new Set<string>();

  function hasUnpausedCycle(stepId: string): boolean {
    if (onStack.has(stepId)) return true;
    if (visited.has(stepId)) return false;

    visited.add(stepId);
    onStack.add(stepId);

    const step = stepMap.get(stepId);
    const curIdx = indexMap.get(stepId) ?? 0;
    if (step) {
      const defaultNext = def.passos[curIdx + 1]?.id;
      for (const edge of stepTransitions(step, defaultNext)) {
        if (!edge.isPauseOrInput && hasUnpausedCycle(edge.target)) {
          return true;
        }
      }
    }

    onStack.delete(stepId);
    return false;
  }

  for (const step of def.passos) {
    if (!visited.has(step.id) && hasUnpausedCycle(step.id)) {
      errors.push(
        `Ciclo infinito automático detectado envolvendo o passo "${step.id}" sem parada para resposta do usuário.`
      );
      break;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    definition: errors.length === 0 ? def : null,
  };
}

export function getFlowDefinitionJsonSchema(): Record<string, unknown> {
  const stepIdSchemaJson = { type: "string", pattern: "^[a-zA-Z0-9_-]+$", maxLength: 48 };
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "PainefyConversationalFlowV1",
    type: "object",
    required: ["passos"],
    template_interpolation:
      "Use {{nome_da_variavel}} em 'texto', 'rotulo', 'body_template' ou 'acoes[].text' para inserir respostas coletadas anteriormente.",
    navigation_commands:
      "Durante a sessão ativa, o usuário pode enviar /voltar, /pular (quando a pergunta for opcional), /reiniciar ou /cancelar (também aceitos como botões no Discord/Telegram).",
    properties: {
      nome: { type: "string", minLength: 2, maxLength: 120 },
      descricao: { type: "string", maxLength: 400 },
      gatilho: {
        type: "object",
        properties: {
          tipo: { type: "string", enum: ["botao", "comando", "palavra_chave"], default: "botao" },
          comando: { type: "string", maxLength: 32, description: "Sem barra inicial, ex: 'catalogo' ou 'comprar'." },
          palavra_chave: { type: "string", maxLength: 64 },
          canal_id: { type: "string", format: "uuid" },
          label_botao: { type: "string", maxLength: 80, default: "Iniciar atendimento" },
        },
      },
      config: {
        type: "object",
        properties: {
          timeout_minutos: { type: "integer", minimum: 1, maximum: 1440, default: 15 },
          max_inicios_por_usuario_hora: { type: "integer", minimum: 1, maximum: 100, default: 3 },
          aviso_privacidade: { type: "string", maxLength: 1000 },
          consentimento_obrigatorio: { type: "boolean", default: true },
          retencao_horas: { type: "integer", minimum: 1, maximum: 720, default: 24 },
          dominios_permitidos: { type: "array", items: { type: "string" }, maxItems: 30 },
          plataformas: {
            type: "array",
            items: { type: "string", enum: ["discord", "telegram"] },
            description: "Lista vazia permite ambas as plataformas.",
          },
          canais_permitidos: {
            type: "array",
            items: { type: "string" },
            description: "IDs externos ou internos de canais onde o fluxo pode iniciar (vazio = qualquer canal).",
          },
          cargos_permitidos: {
            type: "array",
            items: { type: "string" },
            description: "IDs de cargos do Discord permitidos para iniciar o fluxo (vazio = todos).",
          },
          permitir_voltar: { type: "boolean", default: true },
          permitir_reiniciar: { type: "boolean", default: true },
          permitir_multiplas_sessoes: {
            type: "boolean",
            default: false,
            description: "Se false, encerra ou bloqueia sessão duplicada para o mesmo usuário.",
          },
        },
      },
      passos: {
        type: "array",
        minItems: 1,
        maxItems: FLOW_LIMITS.maxSteps,
        items: {
          oneOf: [
            {
              type: "object",
              title: "mensagem",
              required: ["id", "tipo", "texto"],
              properties: {
                id: stepIdSchemaJson,
                tipo: { const: "mensagem" },
                texto: { type: "string", minLength: 1, maxLength: 1900 },
                imagem_url: { type: "string", format: "uri", maxLength: 500 },
                colunas: { type: "integer", minimum: 1, maximum: 3, default: 1, description: "Botões por linha (1 a 3)." },
                botoes: {
                  type: "array",
                  maxItems: 5,
                  items: {
                    type: "object",
                    required: ["label"],
                    properties: {
                      label: { type: "string", minLength: 1, maxLength: 80 },
                      next_passo: stepIdSchemaJson,
                    },
                  },
                },
                next_passo: stepIdSchemaJson,
              },
            },
            {
              type: "object",
              title: "perguntar",
              required: ["id", "tipo", "chave", "rotulo", "subtipo"],
              properties: {
                id: stepIdSchemaJson,
                tipo: { const: "perguntar" },
                chave: { type: "string", pattern: "^[a-zA-Z0-9_]+$", maxLength: 48 },
                rotulo: { type: "string", minLength: 1, maxLength: 300 },
                subtipo: { type: "string", enum: [...PERGUNTAR_SUBTYPES] },
                obrigatorio: { type: "boolean", default: true },
                valor_padrao: { type: "string", maxLength: 120, description: "Usado se o usuário pular uma pergunta opcional." },
                min: { type: "number" },
                max: { type: "number" },
                regex: { type: "string", maxLength: 200 },
                colunas: { type: "integer", minimum: 1, maximum: 3, default: 1, description: "Botões por linha para escolha/multi_escolha." },
                opcoes: {
                  type: "array",
                  maxItems: 10,
                  items: {
                    type: "object",
                    required: ["label", "valor"],
                    properties: {
                      label: { type: "string", minLength: 1, maxLength: 80 },
                      valor: { type: "string", minLength: 1, maxLength: 80 },
                    },
                  },
                },
                mensagem_erro: { type: "string", maxLength: 300 },
                max_tentativas: { type: "integer", minimum: 1, maximum: 10, default: 3 },
                next_passo: stepIdSchemaJson,
              },
            },
            {
              type: "object",
              title: "condicao",
              required: ["id", "tipo", "var", "operador", "then_passo", "else_passo"],
              properties: {
                id: stepIdSchemaJson,
                tipo: { const: "condicao" },
                var: { type: "string", minLength: 1, maxLength: 64 },
                operador: { type: "string", enum: ["igual", "diferente", "contem", "maior", "menor", "existe"] },
                valor: { type: ["string", "number", "boolean"] },
                then_passo: stepIdSchemaJson,
                else_passo: stepIdSchemaJson,
              },
            },
            {
              type: "object",
              title: "requisicao_http",
              required: ["id", "tipo", "url"],
              properties: {
                id: stepIdSchemaJson,
                tipo: { const: "requisicao_http" },
                url: { type: "string", format: "uri", pattern: "^https://" },
                body_template: { type: "object", additionalProperties: true },
                output_map: {
                  type: "object",
                  properties: {
                    reference: { type: "string", default: "reference" },
                    pix_code: { type: "string", default: "pix_code" },
                    checkout_url: { type: "string", default: "checkout_url" },
                    expires_at: { type: "string", default: "expires_at" },
                    message: { type: "string", default: "message" },
                  },
                },
                erro_passo: stepIdSchemaJson,
                next_passo: stepIdSchemaJson,
              },
            },
            {
              type: "object",
              title: "mostrar_cobranca_externa",
              required: ["id", "tipo"],
              properties: {
                id: stepIdSchemaJson,
                tipo: { const: "mostrar_cobranca_externa" },
                titulo: { type: "string", maxLength: 120, default: "Pagamento externo" },
                texto: { type: "string", maxLength: 1000 },
                pix_code_var: { type: "string", default: "pix_code" },
                checkout_url_var: { type: "string", default: "checkout_url" },
                expires_at_var: { type: "string", default: "expires_at" },
                mostrar_botao_ja_paguei: { type: "boolean", default: true },
                ja_paguei_passo: stepIdSchemaJson,
                next_passo: stepIdSchemaJson,
              },
            },
            {
              type: "object",
              title: "aguardar_evento",
              required: ["id", "tipo"],
              properties: {
                id: stepIdSchemaJson,
                tipo: { const: "aguardar_evento" },
                evento: { type: "string", default: "payment_confirmed" },
                referencia_var: { type: "string", default: "reference" },
                timeout_minutos: { type: "integer", minimum: 1, maximum: 1440, default: 15 },
                timeout_passo: stepIdSchemaJson,
                next_passo: stepIdSchemaJson,
              },
            },
            {
              type: "object",
              title: "acoes",
              required: ["id", "tipo", "acoes"],
              properties: {
                id: stepIdSchemaJson,
                tipo: { const: "acoes" },
                acoes: {
                  type: "array",
                  minItems: 1,
                  maxItems: 10,
                  items: {
                    type: "object",
                    required: ["type"],
                    properties: {
                      type: { type: "string", enum: [...ALLOWED_FLOW_STEP_ACTIONS] },
                      role_id: { type: "string" },
                      text: { type: "string" },
                      channel_id: { type: "string", format: "uuid" },
                      event_type: { type: "string" },
                      url: { type: "string", format: "uri" },
                      titulo: { type: "string" },
                    },
                  },
                },
                next_passo: stepIdSchemaJson,
              },
            },
            {
              type: "object",
              title: "fim",
              required: ["id", "tipo"],
              properties: {
                id: stepIdSchemaJson,
                tipo: { const: "fim" },
                texto: { type: "string", maxLength: 1500 },
              },
            },
          ],
        },
      },
    },
    examples: [
      {
        nome: "Pedido de Serviço com Ramificação",
        gatilho: { tipo: "comando", comando: "pedido", label_botao: "Fazer pedido" },
        config: { permitir_voltar: true, consentimento_obrigatorio: false },
        passos: [
          {
            id: "tipo_servico",
            tipo: "perguntar",
            chave: "servico",
            rotulo: "Escolha o serviço:",
            subtipo: "escolha",
            colunas: 2,
            opcoes: [
              { label: "Visualizações", valor: "views" },
              { label: "Seguidores", valor: "seguidores" },
            ],
            next_passo: "check_views",
          },
          {
            id: "check_views",
            tipo: "condicao",
            var: "servico",
            operador: "igual",
            valor: "views",
            then_passo: "formato",
            else_passo: "link",
          },
          {
            id: "formato",
            tipo: "perguntar",
            chave: "formato",
            rotulo: "Qual o formato?",
            subtipo: "escolha",
            opcoes: [
              { label: "Reels", valor: "reels" },
              { label: "Stories", valor: "stories" },
            ],
            next_passo: "link",
          },
          {
            id: "link",
            tipo: "perguntar",
            chave: "url",
            rotulo: "Envie a URL do perfil ou post:",
            subtipo: "url",
            next_passo: "resumo",
          },
          {
            id: "resumo",
            tipo: "fim",
            texto: "Pedido registrado! Serviço: {{servico}} | URL: {{url}}",
          },
        ],
      },
    ],
  };
}

export function looksLikePaymentCardNumber(raw: string): boolean {
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (dbl) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export function validateAnswerForQuestion(
  step: Extract<FlowStep, { tipo: "perguntar" }>,
  rawInput: string
): { ok: true; value: string | number | boolean } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  const customErr = step.mensagem_erro?.trim();

  if (looksLikePaymentCardNumber(trimmed)) {
    return {
      ok: false,
      error:
        "Por segurança, nunca envie números de cartão de crédito/débito aqui. Use apenas o checkout oficial.",
    };
  }

  if (!trimmed) {
    if (!step.obrigatorio) {
      return { ok: true, value: step.valor_padrao?.trim() ?? "" };
    }
    return { ok: false, error: customErr || "Esta resposta é obrigatória." };
  }

  if (step.subtipo === "texto") {
    if (step.min !== undefined && trimmed.length < step.min) {
      return { ok: false, error: customErr || `Digite pelo menos ${step.min} caracteres.` };
    }
    if (step.max !== undefined && trimmed.length > step.max) {
      return { ok: false, error: customErr || `Máximo de ${step.max} caracteres permitido.` };
    }
    if (step.regex) {
      const re = new RegExp(step.regex);
      if (!re.test(trimmed)) {
        return { ok: false, error: customErr || "Formato inválido para esta resposta." };
      }
    }
    return { ok: true, value: trimmed.slice(0, 1000) };
  }

  if (step.subtipo === "numero" || step.subtipo === "inteiro") {
    const num = Number(trimmed.replace(",", "."));
    if (!Number.isFinite(num)) {
      return { ok: false, error: customErr || "Informe um número válido." };
    }
    if (step.subtipo === "inteiro" && !Number.isInteger(num)) {
      return { ok: false, error: customErr || "Informe um número inteiro (sem decimais)." };
    }
    if (step.min !== undefined && num < step.min) {
      return { ok: false, error: customErr || `Valor mínimo: ${step.min}.` };
    }
    if (step.max !== undefined && num > step.max) {
      return { ok: false, error: customErr || `Valor máximo: ${step.max}.` };
    }
    return { ok: true, value: num };
  }

  if (step.subtipo === "telefone_br") {
    let digits = trimmed.replace(/\D/g, "");
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
      digits = digits.slice(2);
    }
    if (digits.length !== 10 && digits.length !== 11) {
      return {
        ok: false,
        error: customErr || "Informe um telefone brasileiro com DDD (10 ou 11 dígitos).",
      };
    }
    const ddd = Number(digits.slice(0, 2));
    if (ddd < 11 || ddd > 99) {
      return { ok: false, error: customErr || "DDD inválido." };
    }
    return { ok: true, value: digits };
  }

  if (step.subtipo === "email") {
    const lower = trimmed.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(lower) || lower.length > 180) {
      return { ok: false, error: customErr || "Informe um e-mail válido." };
    }
    return { ok: true, value: lower };
  }

  if (step.subtipo === "sim_nao") {
    const low = trimmed.toLowerCase();
    if (["sim", "s", "yes", "y", "1", "true"].includes(low)) {
      return { ok: true, value: true };
    }
    if (["nao", "não", "n", "no", "0", "false"].includes(low)) {
      return { ok: true, value: false };
    }
    return { ok: false, error: customErr || 'Responda com "Sim" ou "Não".' };
  }

  if (step.subtipo === "url") {
    try {
      const parsedUrl = new URL(trimmed);
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
        return {
          ok: false,
          error: customErr || "Informe uma URL válida começando com https:// ou http://.",
        };
      }
      if (step.max !== undefined && trimmed.length > step.max) {
        return { ok: false, error: customErr || `Máximo de ${step.max} caracteres permitido.` };
      }
      return { ok: true, value: parsedUrl.toString().slice(0, 500) };
    } catch {
      return {
        ok: false,
        error: customErr || "Informe uma URL válida começando com https:// ou http://.",
      };
    }
  }

  if (step.subtipo === "multi_escolha") {
    const tokens = trimmed
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) {
      return { ok: false, error: customErr || "Escolha pelo menos uma opção." };
    }
    const matchedValues: string[] = [];
    for (const token of tokens) {
      const found = step.opcoes.find(
        (opt) =>
          opt.valor.toLowerCase() === token.toLowerCase() ||
          opt.label.toLowerCase() === token.toLowerCase()
      );
      if (!found) {
        return {
          ok: false,
          error: customErr || `Opção inválida "${token}". Separe múltiplas opções por vírgula.`,
        };
      }
      if (!matchedValues.includes(found.valor)) {
        matchedValues.push(found.valor);
      }
    }
    return { ok: true, value: matchedValues.join(",") };
  }

  const match = step.opcoes.find(
    (opt) =>
      opt.valor.toLowerCase() === trimmed.toLowerCase() ||
      opt.label.toLowerCase() === trimmed.toLowerCase()
  );
  if (!match) {
    return { ok: false, error: customErr || "Escolha uma das opções disponíveis." };
  }
  return { ok: true, value: match.valor };
}

export function evaluateFlowCondition(
  step: Extract<FlowStep, { tipo: "condicao" }>,
  vars: Record<string, unknown>
): boolean {
  const actual = vars[step.var];
  const expected = step.valor;
  switch (step.operador) {
    case "existe":
      return actual !== undefined && actual !== null && String(actual).trim() !== "";
    case "igual":
      return String(actual ?? "").toLowerCase() === String(expected ?? "").toLowerCase();
    case "diferente":
      return String(actual ?? "").toLowerCase() !== String(expected ?? "").toLowerCase();
    case "contem":
      return String(actual ?? "")
        .toLowerCase()
        .includes(String(expected ?? "").toLowerCase());
    case "maior": {
      const a = Number(actual);
      const b = Number(expected);
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case "menor": {
      const a = Number(actual);
      const b = Number(expected);
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
  }
}

export function interpolateFlowTemplate(
  template: string,
  vars: Record<string, unknown>
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key) => {
    const val = vars[key];
    if (val === undefined || val === null) return "";
    return String(val);
  });
}

export function signFlowPayload(
  secret: string,
  timestampSec: number | string,
  bodyString: string
): string {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(`${timestampSec}.${bodyString}`)
    .digest("hex");
  return `sha256=${digest}`;
}

export function verifyPainefySignature(
  secret: string,
  timestampHeader: string | null,
  bodyString: string,
  signatureHeader: string | null,
  nowSec = Math.floor(Date.now() / 1000)
): boolean {
  if (!secret || !timestampHeader || !signatureHeader) return false;
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  if (Math.abs(nowSec - ts) > 300) return false;

  const expectedWithPrefix = signFlowPayload(secret, timestampHeader, bodyString);
  const expectedRawHex = expectedWithPrefix.replace(/^sha256=/, "");
  const received = signatureHeader.trim();
  const target = received.startsWith("sha256=")
    ? expectedWithPrefix
    : expectedRawHex;

  const aBuf = Buffer.from(received);
  const bBuf = Buffer.from(target);
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function isValidBrCode(rawPix: unknown): rawPix is string {
  if (typeof rawPix !== "string") return false;
  const trimmed = rawPix.trim();
  if (trimmed.length < 20 || trimmed.length > 512) return false;
  if (!trimmed.startsWith("000201")) return false;
  if (!/^[\x20-\x7E]+$/.test(trimmed)) return false;
  if (/[<>]/.test(trimmed)) return false;
  return true;
}

export function sanitizeExternalText(
  raw: unknown,
  maxLen: number
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maxLen);
  return cleaned || undefined;
}

export interface ExternalChargeResponse {
  ok: true;
  reference: string;
  pix_code?: string;
  checkout_url?: string;
  expires_at?: string;
  message?: string;
}

export interface ExternalChargeError {
  ok: false;
  error_code: string;
  user_message: string;
}

export type ParsedExternalHttpResponse =
  | ExternalChargeResponse
  | ExternalChargeError;

export async function sanitizeExternalFlowResponseWithValidator(
  rawText: string,
  allowedDomains: string[],
  validateCheckoutUrl: (
    url: string,
    domains: string[]
  ) => Promise<{ safe: true; url: URL } | { safe: false; reason: string }>
): Promise<ParsedExternalHttpResponse> {
  if (Buffer.byteLength(rawText, "utf8") > FLOW_LIMITS.maxHttpResponseBytes) {
    throw new Error("Resposta externa excedeu o limite de 64 KB.");
  }

  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error(
      "Sistema externo retornou resposta inválida (somente JSON é aceito)."
    );
  }

  if (!json || typeof json !== "object" || Array.isArray(json)) {
    throw new Error("Formato de resposta JSON externo inválido.");
  }

  const obj = json as Record<string, unknown>;
  if (obj.ok === false) {
    return {
      ok: false,
      error_code: sanitizeExternalText(obj.error_code, 64) ?? "EXTERNAL_ERROR",
      user_message:
        sanitizeExternalText(obj.user_message, 300) ??
        "Não foi possível concluir a solicitação no sistema externo.",
    };
  }

  if (obj.ok !== true) {
    throw new Error("Contrato JSON externo inválido: campo 'ok' booleano obrigatório.");
  }

  const reference = sanitizeExternalText(obj.reference, 120);
  if (!reference) {
    throw new Error("Contrato JSON externo inválido: campo 'reference' obrigatório.");
  }

  let pix_code: string | undefined;
  if (obj.pix_code !== undefined && obj.pix_code !== null && obj.pix_code !== "") {
    if (!isValidBrCode(obj.pix_code)) {
      throw new Error(
        "Código Pix devolvido pelo sistema externo é inválido (deve iniciar com 000201)."
      );
    }
    pix_code = obj.pix_code.trim();
  }

  let checkout_url: string | undefined;
  if (
    obj.checkout_url !== undefined &&
    obj.checkout_url !== null &&
    obj.checkout_url !== ""
  ) {
    if (typeof obj.checkout_url !== "string" || obj.checkout_url.length > 1000) {
      throw new Error("checkout_url inválido na resposta externa.");
    }
    const urlCheck = await validateCheckoutUrl(obj.checkout_url, allowedDomains);
    if (!urlCheck.safe) {
      throw new Error(`checkout_url bloqueado: ${urlCheck.reason}`);
    }
    checkout_url = urlCheck.url.toString();
  }

  const expires_at = sanitizeExternalText(obj.expires_at, 64);
  const message = sanitizeExternalText(obj.message, 600);

  return {
    ok: true,
    reference,
    pix_code,
    checkout_url,
    expires_at,
    message,
  };
}

export async function generatePixQrPngBuffer(pixCode: string): Promise<Buffer> {
  return QRCode.toBuffer(pixCode, {
    type: "png",
    width: 320,
    margin: 2,
    errorCorrectionLevel: "M",
  });
}

export interface FlowSimulationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  path: string[];
  messages: Array<{ step_id: string; tipo: string; text: string }>;
  vars: Record<string, unknown>;
  finished: boolean;
  awaiting_step?: string;
}

export function simulateFlowExecution(
  rawDefinition: unknown,
  sampleAnswers: Record<string, string | number | boolean> = {}
): FlowSimulationResult {
  const checked = validateFlowDefinition(rawDefinition);
  if (!checked.valid || !checked.definition) {
    return {
      valid: false,
      errors: checked.errors,
      warnings: checked.warnings,
      path: [],
      messages: [],
      vars: {},
      finished: false,
    };
  }

  const def = checked.definition;
  const stepMap = new Map(def.passos.map((s) => [s.id, s]));
  const vars: Record<string, unknown> = { ...sampleAnswers };
  const path: string[] = [];
  const messages: Array<{ step_id: string; tipo: string; text: string }> = [];
  const errors: string[] = [...checked.errors];
  let currentId: string | undefined = def.passos[0]?.id;
  let finished = false;
  let awaitingStep: string | undefined;

  for (let i = 0; i < 40 && currentId; i++) {
    const step = stepMap.get(currentId);
    if (!step) {
      errors.push(`Passo "${currentId}" não encontrado durante simulação.`);
      break;
    }
    path.push(step.id);

    if (step.tipo === "mensagem") {
      messages.push({
        step_id: step.id,
        tipo: step.tipo,
        text: interpolateFlowTemplate(step.texto, vars),
      });
      if (step.botoes.length > 0 && !step.next_passo) {
        const chosen = step.botoes.find(
          (b) =>
            String(sampleAnswers[step.id] ?? "").toLowerCase() === b.label.toLowerCase() ||
            Boolean(b.next_passo)
        );
        currentId = chosen?.next_passo;
        if (!currentId) {
          finished = true;
        }
      } else {
        currentId = step.next_passo;
        if (!currentId) finished = true;
      }
      continue;
    }

    if (step.tipo === "perguntar") {
      const promptText = interpolateFlowTemplate(step.rotulo, vars);
      messages.push({ step_id: step.id, tipo: step.tipo, text: promptText });
      const rawVal =
        sampleAnswers[step.chave] ?? sampleAnswers[step.id] ?? step.valor_padrao;
      if (rawVal === undefined) {
        awaitingStep = step.id;
        break;
      }
      const res = validateAnswerForQuestion(step, String(rawVal));
      if (!res.ok) {
        errors.push(`Passo "${step.id}" (${step.chave}): ${res.error}`);
        awaitingStep = step.id;
        break;
      }
      vars[step.chave] = res.value;
      currentId = step.next_passo;
      if (!currentId) finished = true;
      continue;
    }

    if (step.tipo === "condicao") {
      const ok = evaluateFlowCondition(step, vars);
      currentId = ok ? step.then_passo : step.else_passo;
      continue;
    }

    if (step.tipo === "requisicao_http") {
      const map = step.output_map ?? {};
      vars[map.reference ?? "reference"] = vars[map.reference ?? "reference"] ?? "sim-ref-001";
      vars[map.pix_code ?? "pix_code"] =
        vars[map.pix_code ?? "pix_code"] ?? "00020126580014br.gov.bcb.pix0136simulado5204000053039865802BR";
      vars[map.checkout_url ?? "checkout_url"] =
        vars[map.checkout_url ?? "checkout_url"] ?? "https://checkout.exemplo.com/sim";
      messages.push({
        step_id: step.id,
        tipo: step.tipo,
        text: `[HTTP simulado -> ${step.url}]`,
      });
      currentId = step.next_passo;
      if (!currentId) finished = true;
      continue;
    }

    if (step.tipo === "mostrar_cobranca_externa") {
      messages.push({
        step_id: step.id,
        tipo: step.tipo,
        text: interpolateFlowTemplate(step.texto || step.titulo, vars),
      });
      currentId = step.ja_paguei_passo || step.next_passo;
      if (!currentId) finished = true;
      continue;
    }

    if (step.tipo === "aguardar_evento") {
      messages.push({
        step_id: step.id,
        tipo: step.tipo,
        text: `[Aguardando evento "${step.evento}"]`,
      });
      currentId = step.next_passo;
      if (!currentId) finished = true;
      continue;
    }

    if (step.tipo === "acoes") {
      messages.push({
        step_id: step.id,
        tipo: step.tipo,
        text: `[Ações: ${step.acoes.map((a) => a.type).join(", ")}]`,
      });
      currentId = step.next_passo;
      if (!currentId) finished = true;
      continue;
    }

    if (step.tipo === "fim") {
      messages.push({
        step_id: step.id,
        tipo: step.tipo,
        text: interpolateFlowTemplate(step.texto ?? "Atendimento finalizado.", vars),
      });
      finished = true;
      currentId = undefined;
    }
  }

  if (path.length >= 40 && !finished && !awaitingStep) {
    errors.push("Simulação interrompida após 40 etapas (possível loop).");
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings: checked.warnings,
    path,
    messages,
    vars,
    finished,
    awaiting_step: awaitingStep,
  };
}
