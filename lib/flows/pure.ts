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
  min: z.number().optional(),
  max: z.number().optional(),
  regex: z.string().max(200).optional(),
  opcoes: z.array(perguntarOptionSchema).max(10).optional().default([]),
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

    if (step.tipo === "perguntar" && step.subtipo === "escolha" && step.opcoes.length < 2) {
      errors.push(`Pergunta "${step.id}" do tipo escolha precisa de pelo menos 2 opções.`);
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
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "PainefyConversationalFlowV1",
    type: "object",
    required: ["passos"],
    properties: {
      nome: { type: "string", minLength: 2, maxLength: 120 },
      descricao: { type: "string", maxLength: 400 },
      gatilho: {
        type: "object",
        properties: {
          tipo: { type: "string", enum: ["botao", "comando", "palavra_chave"] },
          comando: { type: "string", maxLength: 32 },
          palavra_chave: { type: "string", maxLength: 64 },
          label_botao: { type: "string", maxLength: 80 },
        },
      },
      config: {
        type: "object",
        properties: {
          timeout_minutos: { type: "integer", minimum: 1, maximum: 1440, default: 15 },
          max_inicios_por_usuario_hora: {
            type: "integer",
            minimum: 1,
            maximum: 100,
            default: 3,
          },
          aviso_privacidade: { type: "string", maxLength: 1000 },
          consentimento_obrigatorio: { type: "boolean", default: true },
          retencao_horas: { type: "integer", minimum: 1, maximum: 720, default: 24 },
          dominios_permitidos: { type: "array", items: { type: "string" } },
        },
      },
      passos: {
        type: "array",
        minItems: 1,
        maxItems: FLOW_LIMITS.maxSteps,
        items: {
          type: "object",
          required: ["id", "tipo"],
          properties: {
            id: { type: "string", pattern: "^[a-zA-Z0-9_-]+$" },
            tipo: {
              type: "string",
              enum: [
                "mensagem",
                "perguntar",
                "condicao",
                "requisicao_http",
                "mostrar_cobranca_externa",
                "aguardar_evento",
                "acoes",
                "fim",
              ],
            },
          },
        },
      },
    },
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
    if (!step.obrigatorio) return { ok: true, value: "" };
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
