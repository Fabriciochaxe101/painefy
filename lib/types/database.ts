import type { Platform } from "@/lib/config";

export type WorkspaceRole =
  | "owner"
  | "admin"
  | "moderator"
  | "attendant"
  | "viewer"
  | "member";
export type BotStatus = "online" | "offline" | "error" | "connecting" | "removed";
export type MessageDirection = "in" | "out";
export type OutboxKind =
  | "send"
  | "delete"
  | "ban"
  | "unban"
  | "kick"
  | "mute"
  | "role_add"
  | "role_remove"
  | "leave_guild";
export type OutboxStatus = "pending" | "processing" | "sent" | "failed";
export type PlatformScope = "all" | Platform;

export interface HealthIssue {
  code: string;
  severity: "warning" | "critical";
  message: string;
  fixHint?: string;
}

export interface MessageEmbed {
  title?: string;
  description?: string;
  url?: string;
  color?: number;
  imageUrl?: string;
  thumbnailUrl?: string;
  footer?: string;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
}

export interface Workspace {
  id: string;
  name: string;
  owner_id: string;
  onboarding_completed_at?: string | null;
  created_at: string;
}

export interface WorkspaceMember {
  workspace_id: string;
  user_id: string;
  role: WorkspaceRole;
  created_at: string;
}

export interface Community {
  id: string;
  workspace_id: string;
  platform: Platform;
  external_id: string;
  name: string;
  icon_url: string | null;
  bot_status: BotStatus;
  bot_username?: string | null;
  health_issues?: HealthIssue[];
  last_event_at?: string | null;
  last_health_check_at?: string | null;
  bot_offline_since?: string | null;
  members_synced_at?: string | null;
  members_total?: number | null;
  ai_enabled?: boolean;
  discord_bot_mode?: "official" | "custom";
  bot_application_id?: string | null;
  created_at: string;
}

export interface Channel {
  id: string;
  community_id: string;
  external_id: string;
  parent_id?: string | null;
  parent_external_id?: string | null;
  category_name?: string | null;
  position?: number | null;
  name: string;
  type: string;
}

export interface Person {
  id: string;
  workspace_id: string;
  display_name: string;
  avatar_url: string | null;
  notes: string;
  tags: string[];
  created_at: string;
}

export interface Identity {
  id: string;
  person_id: string;
  community_id: string;
  platform: Platform;
  external_user_id: string;
  username: string | null;
  avatar_url: string | null;
  first_seen_at: string;
  last_seen_at: string;
  dm_blocked?: boolean;
  status?: "active" | "banned" | "left" | "kicked";
}

export interface MessageAttachment {
  url: string;
  storagePath?: string;
  name?: string;
  contentType?: string;
  size?: number;
  pendingMedia?: boolean;
  tooLarge?: boolean;
  animated?: boolean;
}

export interface Message {
  id: string;
  community_id: string;
  channel_id: string;
  identity_id: string | null;
  external_message_id: string | null;
  content: string;
  attachments: MessageAttachment[];
  embeds?: MessageEmbed[];
  direction: MessageDirection;
  reply_to: string | null;
  thread_id?: string | null;
  thread_external_id?: string | null;
  author_is_bot?: boolean;
  edited_at?: string | null;
  created_at: string;
  deleted_at: string | null;
}

export interface OutboxItem {
  id: string;
  community_id: string;
  channel_id: string | null;
  kind: OutboxKind;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  error: string | null;
  locked_at?: string | null;
  attempts?: number;
  next_attempt_at?: string | null;
  priority?: number;
  created_by: string | null;
  created_at: string;
}

export interface Command {
  id: string;
  community_id: string;
  trigger: string;
  response_text: string;
  platform_scope: PlatformScope;
  enabled: boolean;
  uses_count: number;
  created_at: string;
  description?: string | null;
  ephemeral?: boolean;
  embed_config?: Record<string, unknown> | null;
  components_config?: Record<string, unknown> | null;
  cooldown_seconds?: number;
  allowed_role_ids?: string[];
  allowed_channel_ids?: string[];
  aliases?: string[];
  allow_dm?: boolean;
}

export type BotConnectionState =
  | "online"
  | "offline"
  | "reconnecting"
  | "auth_error"
  | "insufficient_permissions"
  | "unknown";

export interface BotHealthMetric {
  community_id: string;
  workspace_id: string;
  platform: Platform;
  bot_mode: "official" | "custom";
  bot_name: string | null;
  bot_application_id: string | null;
  connection_status: BotConnectionState;
  gateway_latency_ms: number | null;
  events_processed_count: number;
  messages_sent_count: number;
  send_failures_count: number;
  reconnect_count: number;
  last_connected_at: string | null;
  last_event_at: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  permissions_ok: boolean | null;
  intents_ok: boolean | null;
  conflict_detected: boolean;
  conflict_note: string | null;
  metadata: Record<string, unknown>;
  updated_at: string;
}

export interface BotMonitoringEvent {
  id: string;
  workspace_id: string;
  community_id: string | null;
  bot_name: string | null;
  bot_mode: "official" | "custom";
  event_type: string;
  status: "success" | "warning" | "error";
  duration_ms: number | null;
  error_code: string | null;
  error_summary: string | null;
  correlation_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}
