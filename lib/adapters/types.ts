import type { Platform } from "@/lib/config";
import type {
  MessageAttachment,
  MessageEmbed,
  OutboxItem,
} from "@/lib/types/database";

export interface NormalizedInboundMessage {
  platform: Platform;
  communityExternalId: string;
  channelExternalId: string;
  parentExternalId?: string | null;
  threadExternalId?: string | null;
  channelName: string;
  channelType: string;
  externalMessageId: string;
  externalUserId: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
  content: string;
  attachments: MessageAttachment[];
  embeds?: MessageEmbed[];
  replyToExternalId?: string | null;
  authorIsBot?: boolean;
  editedAt?: string | null;
  createdAt: string;
}

export interface OutboxExecutionResult {
  success: boolean;
  externalMessageId?: string;
  savedMessage?: Record<string, unknown> | null;
  retryAfterSec?: number;
  error?: string;
}

export interface PlatformAdapter {
  readonly platform: Platform;
  executeOutbox(item: OutboxItem): Promise<OutboxExecutionResult>;
}
