export type PlanId = "free" | "creator" | "pro" | "enterprise";

export const BILLING_PRICING_VERSION = "v1-2026-12" as const;

export const OVERAGE_GRACE_DAYS_DEFAULT = 5;
export const OVERAGE_GRACE_DAYS_MIN = 3;
export const OVERAGE_GRACE_DAYS_MAX = 7;

export interface OveragePricingRule {
  allowed: boolean;
  blockSizeMembers: number;
  blockPriceCents: number;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  priceMonthlyCents: number;
  priceYearlyMonthlyCents: number;
  isCustomContract?: boolean;
  maxCommunities: number;
  maxWorkspaces: number;
  maxMembers: number;
  retentionDays: number;
  maxApiKeys: number;
  maxTeamMembers: number;
  maxStorageMb: number;
  maxBlueprintAppliesMonth: number;
  maxActiveFlows: number;
  maxFlowSessionsMonth: number;
  features: {
    webhooks: boolean;
    mcp: boolean;
    automations: boolean;
    auditLogs: boolean;
  };
  overage: OveragePricingRule;
  highlights: string[];
  featured: boolean;
}

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: "free",
    name: "Grátis",
    tagline: "Ideal para começar em uma comunidade pequena.",
    priceMonthlyCents: 0,
    priceYearlyMonthlyCents: 0,
    maxCommunities: 1,
    maxWorkspaces: 1,
    maxMembers: 500,
    retentionDays: 30,
    maxApiKeys: 1,
    maxTeamMembers: 2,
    maxStorageMb: 100,
    maxBlueprintAppliesMonth: 2,
    maxActiveFlows: 1,
    maxFlowSessionsMonth: 50,
    features: {
      webhooks: false,
      mcp: false,
      automations: true,
      auditLogs: false,
    },
    overage: {
      allowed: false,
      blockSizeMembers: 0,
      blockPriceCents: 0,
    },
    highlights: [
      "1 comunidade conectada (Discord ou Telegram)",
      "Até 500 membros monitorados",
      "Retenção de histórico de 30 dias",
      "Até 2 pessoas na equipe e 1 chave de API",
      "IA com a sua própria chave (Anthropic, OpenAI ou Gemini)",
    ],
    featured: false,
  },
  creator: {
    id: "creator",
    name: "Criador",
    tagline: "Para criadores, streamers e comunidades em crescimento.",
    priceMonthlyCents: 4900,
    priceYearlyMonthlyCents: 3900,
    maxCommunities: 3,
    maxWorkspaces: 2,
    maxMembers: 5000,
    retentionDays: 90,
    maxApiKeys: 5,
    maxTeamMembers: 5,
    maxStorageMb: 2048,
    maxBlueprintAppliesMonth: 15,
    maxActiveFlows: 5,
    maxFlowSessionsMonth: 2000,
    features: {
      webhooks: true,
      mcp: true,
      automations: true,
      auditLogs: true,
    },
    overage: {
      allowed: true,
      blockSizeMembers: 1000,
      blockPriceCents: 990,
    },
    highlights: [
      "Até 3 comunidades no mesmo workspace",
      "Até 5.000 membros monitorados",
      "Excedente opcional: +1.000 membros por R$ 9,90/mês",
      "Retenção configurável de até 90 dias",
      "Automações, comandos sincronizados e tickets",
      "5 chaves de API, Webhooks HMAC e Servidor MCP",
      "IA com a sua própria chave (você paga direto ao provedor)",
    ],
    featured: true,
  },
  pro: {
    id: "pro",
    name: "Pro",
    tagline: "Para grandes servidores, times de moderação e agências.",
    priceMonthlyCents: 12900,
    priceYearlyMonthlyCents: 9900,
    maxCommunities: 20,
    maxWorkspaces: 5,
    maxMembers: 50000,
    retentionDays: 365,
    maxApiKeys: 25,
    maxTeamMembers: 25,
    maxStorageMb: 20480,
    maxBlueprintAppliesMonth: 100,
    maxActiveFlows: 25,
    maxFlowSessionsMonth: 20000,
    features: {
      webhooks: true,
      mcp: true,
      automations: true,
      auditLogs: true,
    },
    overage: {
      allowed: true,
      blockSizeMembers: 10000,
      blockPriceCents: 2990,
    },
    highlights: [
      "Até 20 comunidades e múltiplos workspaces",
      "Até 50.000 membros monitorados",
      "Excedente opcional: +10.000 membros por R$ 29,90/mês",
      "Retenção configurável de até 365 dias",
      "25 chaves de API, Webhooks HMAC e Servidor MCP",
      "IA com a sua própria chave (você paga direto ao provedor)",
      "Até 25 membros na equipe + auditoria e exportação CSV",
    ],
    featured: false,
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    tagline: "Para grandes comunidades, empresas e operações de alta escala.",
    priceMonthlyCents: 89900,
    priceYearlyMonthlyCents: 89900,
    isCustomContract: true,
    maxCommunities: 50,
    maxWorkspaces: 10,
    maxMembers: 100000,
    retentionDays: 730,
    maxApiKeys: 50,
    maxTeamMembers: 50,
    maxStorageMb: 102400,
    maxBlueprintAppliesMonth: 500,
    maxActiveFlows: 100,
    maxFlowSessionsMonth: 200000,
    features: {
      webhooks: true,
      mcp: true,
      automations: true,
      auditLogs: true,
    },
    overage: {
      allowed: true,
      blockSizeMembers: 50000,
      blockPriceCents: 14900,
    },
    highlights: [
      "A partir de 100.000 membros monitorados",
      "Capacidade e comunidades sob contrato",
      "Workspaces e equipes avançadas",
      "API, webhooks e MCP",
      "IA com chave própria",
      "Retenção personalizada",
      "Suporte prioritário",
      "Capacidade adicional contratável",
    ],
    featured: false,
  },
};

export const PLAN_LIST: PlanDefinition[] = [
  PLANS.free,
  PLANS.creator,
  PLANS.pro,
  PLANS.enterprise,
];

export function formatPlanPriceBrl(cents: number): string {
  if (cents <= 0) return "R$ 0";
  return `R$ ${(cents / 100).toFixed(0)}`;
}

export function formatCurrencyBrlCents(cents: number): string {
  const safe = Math.max(0, Math.round(cents)) / 100;
  return safe.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
