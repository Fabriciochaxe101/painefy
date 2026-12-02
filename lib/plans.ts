export type PlanId = "free" | "creator" | "pro";

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  priceMonthlyCents: number;
  priceYearlyMonthlyCents: number;
  maxCommunities: number;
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
    highlights: [
      "Até 3 comunidades no mesmo workspace",
      "Até 5.000 membros monitorados",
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
    highlights: [
      "Até 20 comunidades e múltiplos workspaces",
      "Até 50.000 membros monitorados",
      "Retenção de 365 dias ou sem limite",
      "25 chaves de API, Webhooks HMAC e Servidor MCP",
      "IA com a sua própria chave (você paga direto ao provedor)",
      "Até 25 membros na equipe + auditoria e exportação CSV",
    ],
    featured: false,
  },
};

export const PLAN_LIST: PlanDefinition[] = [
  PLANS.free,
  PLANS.creator,
  PLANS.pro,
];

export function formatPlanPriceBrl(cents: number): string {
  if (cents <= 0) return "R$ 0";
  return `R$ ${(cents / 100).toFixed(0)}`;
}
