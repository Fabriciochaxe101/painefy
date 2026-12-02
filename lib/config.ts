import { BRAND } from "@/lib/brand";

export type Platform = "discord" | "telegram";

export const APP_CONFIG = {
  name: BRAND.name,
  tagline: BRAND.tagline,
  description: BRAND.description,
  locale: BRAND.locale,
  platforms: {
    discord: {
      id: "discord" as const,
      label: "Discord",
      color: "#5865F2",
      bgSoft: "rgba(88, 101, 242, 0.12)",
    },
    telegram: {
      id: "telegram" as const,
      label: "Telegram",
      color: "#229ED9",
      bgSoft: "rgba(34, 158, 217, 0.12)",
    },
  },
} as const;

export const PLAN_LIMITS = {
  gratis: {
    label: "Grátis",
    maxCommunities: 1,
  },
  criador: {
    label: "Criador",
    maxCommunities: 3,
  },
  pro: {
    label: "Pro",
    maxCommunities: 20,
  },
} as const;

export type WorkspacePlanTier = keyof typeof PLAN_LIMITS;
export const DEFAULT_WORKSPACE_PLAN: WorkspacePlanTier = "criador";
