import type { WorkspaceRole } from "@/lib/types/database";

export type CanonicalRole =
  | "owner"
  | "admin"
  | "moderator"
  | "attendant"
  | "viewer";

export type Permission =
  | "messages:read"
  | "messages:reply"
  | "messages:delete"
  | "members:read"
  | "members:edit"
  | "members:moderate"
  | "commands:read"
  | "commands:manage"
  | "automations:read"
  | "automations:manage"
  | "tickets:read"
  | "tickets:reply"
  | "tickets:manage"
  | "communities:read"
  | "communities:manage"
  | "webhooks:manage"
  | "apikeys:manage"
  | "ai:manage"
  | "team:read"
  | "team:manage"
  | "audit:read"
  | "privacy:manage"
  | "billing:manage"
  | "serverbuilder:plan"
  | "serverbuilder:apply"
  | "flows:read"
  | "flows:manage"
  | "flows:test"
  | "workspace:transfer"
  | "workspace:delete";

export const ROLE_LABELS: Record<CanonicalRole, string> = {
  owner: "Proprietário (Owner)",
  admin: "Administrador",
  moderator: "Moderador",
  attendant: "Atendente",
  viewer: "Leitor",
};

export const ROLE_DESCRIPTIONS: Record<CanonicalRole, string> = {
  owner: "Controle total do workspace, cobrança e transferência de propriedade.",
  admin: "Gerencia comunidades, equipe, plano SaaS, webhooks, chaves de API e IA.",
  moderator: "Modera membros e mensagens, gerencia comandos, automações e vê auditoria.",
  attendant: "Responde mensagens no Inbox, atende tickets e visualiza perfis de membros.",
  viewer: "Acesso somente leitura ao Inbox, métricas e listagem de membros.",
};

const PERMISSION_MATRIX: Record<CanonicalRole, readonly Permission[]> = {
  owner: [
    "messages:read",
    "messages:reply",
    "messages:delete",
    "members:read",
    "members:edit",
    "members:moderate",
    "commands:read",
    "commands:manage",
    "automations:read",
    "automations:manage",
    "tickets:read",
    "tickets:reply",
    "tickets:manage",
    "communities:read",
    "communities:manage",
    "webhooks:manage",
    "apikeys:manage",
    "ai:manage",
    "team:read",
    "team:manage",
    "audit:read",
    "privacy:manage",
    "billing:manage",
    "serverbuilder:plan",
    "serverbuilder:apply",
    "flows:read",
    "flows:manage",
    "flows:test",
    "workspace:transfer",
    "workspace:delete",
  ],
  admin: [
    "messages:read",
    "messages:reply",
    "messages:delete",
    "members:read",
    "members:edit",
    "members:moderate",
    "commands:read",
    "commands:manage",
    "automations:read",
    "automations:manage",
    "tickets:read",
    "tickets:reply",
    "tickets:manage",
    "communities:read",
    "communities:manage",
    "webhooks:manage",
    "apikeys:manage",
    "ai:manage",
    "team:read",
    "team:manage",
    "audit:read",
    "privacy:manage",
    "billing:manage",
    "serverbuilder:plan",
    "serverbuilder:apply",
    "flows:read",
    "flows:manage",
    "flows:test",
  ],
  moderator: [
    "messages:read",
    "messages:reply",
    "messages:delete",
    "members:read",
    "members:edit",
    "members:moderate",
    "commands:read",
    "commands:manage",
    "automations:read",
    "automations:manage",
    "tickets:read",
    "tickets:reply",
    "tickets:manage",
    "communities:read",
    "team:read",
    "audit:read",
    "flows:read",
    "flows:test",
  ],
  attendant: [
    "messages:read",
    "messages:reply",
    "members:read",
    "commands:read",
    "automations:read",
    "tickets:read",
    "tickets:reply",
    "communities:read",
    "team:read",
    "flows:read",
  ],
  viewer: [
    "messages:read",
    "members:read",
    "commands:read",
    "automations:read",
    "tickets:read",
    "communities:read",
    "team:read",
    "flows:read",
  ],
};

export function normalizeRole(role: WorkspaceRole | string | null | undefined): CanonicalRole {
  if (role === "owner" || role === "admin" || role === "moderator" || role === "attendant") {
    return role;
  }
  return "viewer";
}

export function hasPermission(
  role: WorkspaceRole | string | null | undefined,
  permission: Permission
): boolean {
  if (!role) return false;
  const canonical = normalizeRole(role);
  return PERMISSION_MATRIX[canonical].includes(permission);
}

export function listPermissions(role: WorkspaceRole | string): readonly Permission[] {
  return PERMISSION_MATRIX[normalizeRole(role)];
}
