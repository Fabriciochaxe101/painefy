import type { Platform } from "@/lib/config";
import type {
  Channel,
  Community,
  MessageAttachment,
  MessageEmbed,
  OutboxKind,
  OutboxStatus,
} from "@/lib/types/database";

export interface InboxIdentitySummary {
  id: string;
  person_id: string;
  platform: Platform;
  external_user_id: string;
  username: string | null;
  avatar_url: string | null;
  first_seen_at: string;
  last_seen_at: string;
  status?: "active" | "banned" | "left" | "kicked";
  people: {
    id: string;
    display_name: string;
    avatar_url: string | null;
    notes: string;
    tags: string[];
  } | null;
}

export interface InboxMessageRow {
  id: string;
  community_id: string;
  channel_id: string;
  identity_id: string | null;
  external_message_id: string | null;
  content: string;
  attachments: MessageAttachment[];
  embeds?: MessageEmbed[] | null;
  direction: "in" | "out";
  reply_to: string | null;
  author_is_bot?: boolean;
  created_at: string;
  edited_at?: string | null;
  deleted_at: string | null;
  identities: InboxIdentitySummary | null;
  // Metadados locais para UI otimista e reconciliação via outbox
  clientMessageId?: string;
  outboxId?: string;
  deliveryStatus?: OutboxStatus;
  deliveryError?: string | null;
}

export interface InboxChannelListItem extends Channel {
  lastMessageAuthor: string | null;
  lastMessagePreview: string | null;
  lastActivityAt: string | null;
  unreadCount: number;
  categoryPosition?: number | null;
}

export interface CommunitySummaryStats {
  communityId: string;
  memberCount: number;
  messagesToday: number;
}

export interface ModerationActionHistoryItem {
  id: string;
  kind: OutboxKind;
  status: OutboxStatus;
  error: string | null;
  created_at: string;
  payload: Record<string, unknown>;
}

export interface InboxInitialData {
  userId: string;
  communities: Community[];
  channels: InboxChannelListItem[];
  communityStats: CommunitySummaryStats[];
}
