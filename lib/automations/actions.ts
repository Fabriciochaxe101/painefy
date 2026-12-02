import { z } from "zod";

/**
 * FONTE ÚNICA de tipos de ação para:
 * - Automações reativas (UI, API, worker Discord e adaptador Telegram)
 * - Webhooks de entrada (inbound_hooks)
 * - Fluxos de conversa em etapas
 */

export const REACTIVE_AUTOMATION_ACTION_TYPES = [
  "send_message",
  "delete_message",
  "mute",
  "kick",
  "ban",
  "add_role",
  "remove_role",
  "send_dm",
  "telegram_captcha",
  "call_webhook",
] as const;

export const INBOUND_HOOK_ACTION_TYPES = [
  "send_message",
  "add_role",
  "remove_role",
  "create_invite_link",
  "emit_event",
  "flow_resume",
] as const;

export const FLOW_STEP_ACTION_TYPES = [
  "add_role",
  "remove_role",
  "send_dm",
  "create_invite_link",
  "emit_event",
  "call_webhook",
  "create_ticket",
] as const;

export const FLOW_ACTION_TYPES = [
  ...FLOW_STEP_ACTION_TYPES,
  "requisicao_http",
  "mostrar_cobranca_externa",
  "aguardar_evento",
  "flow_resume",
] as const;

export const ALL_AUTOMATION_ACTION_TYPES = [
  "send_message",
  "delete_message",
  "mute",
  "kick",
  "ban",
  "add_role",
  "remove_role",
  "send_dm",
  "telegram_captcha",
  "call_webhook",
  "create_invite_link",
  "emit_event",
  "create_ticket",
  "requisicao_http",
  "mostrar_cobranca_externa",
  "aguardar_evento",
  "flow_resume",
] as const;

export type ReactiveAutomationActionType =
  (typeof REACTIVE_AUTOMATION_ACTION_TYPES)[number];
export type InboundHookActionType = (typeof INBOUND_HOOK_ACTION_TYPES)[number];
export type CanonicalAutomationActionType =
  (typeof ALL_AUTOMATION_ACTION_TYPES)[number];

/**
 * Aliases legados aceitos apenas na leitura e normalizados automaticamente.
 */
export const ACTION_TYPE_ALIASES: Record<string, CanonicalAutomationActionType> = {
  mute_user: "mute",
  send_webhook: "call_webhook",
};

export const ACTION_LABELS: Record<CanonicalAutomationActionType, string> = {
  send_message: "Enviar mensagem",
  delete_message: "Apagar mensagem",
  mute: "Silenciar membro (timeout)",
  kick: "Expulsar membro",
  ban: "Banir membro",
  add_role: "Atribuir cargo (Discord)",
  remove_role: "Remover cargo (Discord)",
  send_dm: "Enviar mensagem privada (DM)",
  telegram_captcha: "Enviar Captcha 2 min (Telegram)",
  call_webhook: "Chamar webhook HTTP",
  create_invite_link: "Gerar link de convite",
  emit_event: "Emitir evento interno",
  create_ticket: "Criar ticket de atendimento",
  requisicao_http: "Requisição HTTP externa",
  mostrar_cobranca_externa: "Mostrar cobrança externa",
  aguardar_evento: "Aguardar confirmação externa",
  flow_resume: "Retomar sessão de fluxo",
};

const CANONICAL_SET = new Set<string>(ALL_AUTOMATION_ACTION_TYPES);
const REACTIVE_SET = new Set<string>(REACTIVE_AUTOMATION_ACTION_TYPES);

export function canonicalizeActionType(
  rawType: unknown
): CanonicalAutomationActionType | null {
  if (typeof rawType !== "string") return null;
  const trimmed = rawType.trim();
  if (!trimmed) return null;
  if (trimmed in ACTION_TYPE_ALIASES) {
    return ACTION_TYPE_ALIASES[trimmed];
  }
  if (CANONICAL_SET.has(trimmed)) {
    return trimmed as CanonicalAutomationActionType;
  }
  return null;
}

export function getAutomationActionLabel(rawType: unknown): string {
  const canonical = canonicalizeActionType(rawType);
  if (canonical) return ACTION_LABELS[canonical];
  return typeof rawType === "string" && rawType.trim()
    ? rawType.trim()
    : "Ação";
}

export const automationActionTypeSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const canonical = canonicalizeActionType(val);
    if (!canonical) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Tipo de ação inválido: ${val}`,
      });
      return z.NEVER;
    }
    return canonical;
  });

export const reactiveAutomationActionTypeSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const canonical = canonicalizeActionType(val);
    if (!canonical || !REACTIVE_SET.has(canonical)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Ação de automação não suportada: ${val}`,
      });
      return z.NEVER;
    }
    return canonical as ReactiveAutomationActionType;
  });

export const reactiveAutomationActionSchema = z
  .object({
    type: reactiveAutomationActionTypeSchema,
    channel_id: z.string().uuid().optional(),
    text: z.string().max(2000).optional(),
    role_id: z.string().trim().max(80).optional(),
    duration_minutes: z.coerce.number().int().min(1).max(10080).optional(),
    url: z.string().trim().max(1000).optional(),
  })
  .passthrough();

export type ReactiveAutomationAction = z.infer<
  typeof reactiveAutomationActionSchema
>;

export function normalizeAutomationAction(
  raw: Record<string, unknown>
): Record<string, unknown> {
  const canonical = canonicalizeActionType(raw.type);
  if (!canonical) return { ...raw };
  return {
    ...raw,
    type: canonical,
  };
}

export function normalizeAutomationActionsList(
  rawList: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  return rawList.map(normalizeAutomationAction);
}
