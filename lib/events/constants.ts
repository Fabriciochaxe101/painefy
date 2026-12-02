export const APP_EVENT_TYPES = [
  "message.created",
  "message.updated",
  "message.deleted",
  "member.joined",
  "member.left",
  "member.updated",
  "command.used",
  "moderation.action",
  "automation.ran",
  "flow.started",
  "flow.completed",
  "flow.expired",
] as const;

export type AppEventType = (typeof APP_EVENT_TYPES)[number];

export const API_KEY_SCOPES = [
  "messages:read",
  "messages:write",
  "members:read",
  "members:moderate",
  "commands:write",
  "stats:read",
  "events:read",
  "serverbuilder:write",
  "flows:write",
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];
