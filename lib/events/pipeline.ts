export type SupportedPlatform = "discord" | "telegram";

export interface NormalizedPlatformEvent {
  platform: SupportedPlatform;
  workspaceId: string;
  communityId: string;
  eventId: string;
  type: string;
  occurredAt: string;
  actor: {
    externalUserId?: string;
    identityId?: string | null;
    username?: string;
    displayName?: string;
    isBot?: boolean;
  };
  channel: {
    channelId?: string | null;
    externalChannelId?: string | null;
    threadExternalId?: string | null;
  };
  message: {
    messageId?: string | null;
    externalMessageId?: string | null;
    content?: string;
    direction?: "in" | "out";
  };
  metadata?: Record<string, unknown>;
}

const LINK_REGEX = /https?:\/\/([^\s/]+)/gi;

export function createNormalizedPlatformEvent(
  input: Omit<NormalizedPlatformEvent, "occurredAt" | "eventId"> & {
    eventId?: string;
    occurredAt?: string;
  }
): NormalizedPlatformEvent {
  return {
    ...input,
    eventId:
      input.eventId ||
      `evt_${input.platform}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    occurredAt: input.occurredAt || new Date().toISOString(),
  };
}

export function buildEventPayloadFromNormalized(
  event: NormalizedPlatformEvent
): Record<string, unknown> {
  return {
    platform: event.platform,
    event_id: event.eventId,
    occurred_at: event.occurredAt,
    ...(event.channel.channelId ? { channel_id: event.channel.channelId } : {}),
    ...(event.channel.externalChannelId
      ? { external_channel_id: event.channel.externalChannelId }
      : {}),
    ...(event.actor.identityId ? { identity_id: event.actor.identityId } : {}),
    ...(event.actor.externalUserId
      ? { external_user_id: event.actor.externalUserId }
      : {}),
    ...(event.actor.username ? { username: event.actor.username } : {}),
    ...(event.actor.displayName
      ? { display_name: event.actor.displayName }
      : {}),
    ...(event.message.messageId ? { message_id: event.message.messageId } : {}),
    ...(event.message.externalMessageId
      ? { external_message_id: event.message.externalMessageId }
      : {}),
    ...(event.message.direction ? { direction: event.message.direction } : {}),
    ...(event.message.content !== undefined
      ? { content: event.message.content }
      : {}),
    ...(event.metadata ?? {}),
  };
}

function containsDisallowedUrl(text: string, allowedDomains: string[]): boolean {
  const matches = Array.from(text.matchAll(LINK_REGEX));
  if (matches.length === 0) return false;
  const allowed = allowedDomains
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length === 0) return true;

  return matches.some((m) => {
    const host = (m[1] ?? "").toLowerCase();
    return !allowed.some((a) => host === a || host.endsWith(`.${a}`));
  });
}

/**
 * Avaliação unificada de condições de automação para Discord e Telegram,
 * operando em cima do evento padronizado em memória sem consultas extras ao banco.
 */
export function evaluateNormalizedEventCondition(
  event: NormalizedPlatformEvent,
  conditions: Record<string, unknown>,
  spamTracker?: Map<string, Array<{ text: string; ts: number }>>,
  nowMs = Date.now()
): boolean {
  const kind = String(conditions.kind ?? "");
  const content = String(event.message.content ?? "");

  if (kind === "anti_link") {
    const allowed = Array.isArray(conditions.allowed_domains)
      ? (conditions.allowed_domains as string[])
      : [];
    return containsDisallowedUrl(content, allowed);
  }

  if (kind === "anti_spam") {
    const userId = String(event.actor.externalUserId ?? "");
    if (!userId || !content || !spamTracker) return false;
    const windowSec = Math.max(1, Number(conditions.window_seconds ?? 10));
    const threshold = Math.max(2, Number(conditions.repeat_count ?? 4));
    const key = `${event.communityId}:${userId}`;
    const normalizedText = content.trim().toLowerCase();
    const history = (spamTracker.get(key) ?? []).filter(
      (x) => nowMs - x.ts <= windowSec * 1000
    );
    history.push({ text: normalizedText, ts: nowMs });
    if (history.length > 50) history.splice(0, history.length - 50);
    spamTracker.set(key, history);
    const sameCount = history.filter((x) => x.text === normalizedText).length;
    return sameCount >= threshold || history.length >= threshold + 2;
  }

  if (kind === "contains_text") {
    const needle = String(conditions.text ?? "").trim().toLowerCase();
    return Boolean(needle && content.toLowerCase().includes(needle));
  }

  return true;
}
