import { FLOW_STEP_ACTION_TYPES } from "../automations/actions.ts";

export const FLOW_LIMITS = {
  maxSteps: 30,
  maxTransitionsPerSession: 100,
  defaultTimeoutMinutes: 15,
  defaultMaxStartsPerHour: 3,
  defaultRetentionHours: 24,
  maxHttpResponseBytes: 64 * 1024,
  httpTimeoutMs: 8000,
} as const;

export const PERGUNTAR_SUBTYPES = [
  "texto",
  "numero",
  "inteiro",
  "escolha",
  "multi_escolha",
  "telefone_br",
  "email",
  "url",
  "sim_nao",
] as const;

export type PerguntarSubtype = (typeof PERGUNTAR_SUBTYPES)[number];

/**
 * Derivado diretamente da fonte única lib/automations/actions.ts (subconjunto seguro para o navegador).
 */
export const ALLOWED_FLOW_STEP_ACTIONS = FLOW_STEP_ACTION_TYPES;

const FORBIDDEN_CARD_FIELD_RE =
  /(cartao|cart[aã]o|credit.?card|debit.?card|card.?number|numero.?do.?cartao|\bcvv\b|\bcvc\b|(?:^|[^a-z])pan(?:$|[^a-z])|validade.?cartao|codigo.?seguranca)/i;

export function isForbiddenCardField(text: string): boolean {
  return FORBIDDEN_CARD_FIELD_RE.test(text.trim());
}

export type {
  FlowActionItem,
  FlowConfig,
  FlowDefinition,
  FlowStep,
} from "./pure.ts";
