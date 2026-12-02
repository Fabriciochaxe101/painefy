import type {
  InboxChannelListItem,
  InboxMessageRow,
} from "../../components/inbox/types";

export const MAX_CHANNEL_MESSAGES = 500;
const OPTIMISTIC_FALLBACK_WINDOW_MS = 30_000;

export function createClientMessageId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  return `cm_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isTemporaryMessageId(id: string | null | undefined): boolean {
  if (!id) return false;
  return id.startsWith("optimistic-") || id.startsWith("outbox-");
}

function getTimeMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function compareInboxMessages(
  a: InboxMessageRow,
  b: InboxMessageRow
): number {
  const ta = getTimeMs(a.created_at);
  const tb = getTimeMs(b.created_at);
  if (ta !== tb) return ta - tb;
  const aTemp = isTemporaryMessageId(a.id) ? 1 : 0;
  const bTemp = isTemporaryMessageId(b.id) ? 1 : 0;
  if (aTemp !== bTemp) return aTemp - bTemp;
  return a.id.localeCompare(b.id);
}

function normalizeAttachmentsSignature(msg: InboxMessageRow): string {
  const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
  if (atts.length === 0) return "0";
  return `${atts.length}:${atts
    .map((att) => `${att.contentType ?? ""}:${att.name ?? ""}`)
    .join("|")}`;
}

function isUnboundPendingPlaceholder(msg: InboxMessageRow): boolean {
  return (
    isTemporaryMessageId(msg.id) &&
    msg.direction === "out" &&
    msg.deliveryStatus !== "failed" &&
    !msg.external_message_id
  );
}

/**
 * Mescla dados de uma mensagem existente com uma nova versão recebida,
 * preservando ID persistido, metadados de reconciliação e identity carregada.
 */
export function mergeMessageRecord(
  existing: InboxMessageRow,
  incoming: InboxMessageRow
): InboxMessageRow {
  const existingTemp = isTemporaryMessageId(existing.id);
  const incomingTemp = isTemporaryMessageId(incoming.id);

  // Nunca regredir uma mensagem já persistida para um placeholder temporário
  const canonicalId =
    !incomingTemp ? incoming.id : !existingTemp ? existing.id : incoming.id;

  const isPersisted = !isTemporaryMessageId(canonicalId);
  const primary = !incomingTemp ? incoming : !existingTemp ? existing : incoming;
  const secondary = primary === incoming ? existing : incoming;

  const resolvedIdentities =
    primary.identities ??
    (primary.identity_id &&
    secondary.identity_id &&
    primary.identity_id !== secondary.identity_id
      ? null
      : secondary.identities ?? null);

  const resolvedAttachments =
    Array.isArray(primary.attachments) && primary.attachments.length > 0
      ? primary.attachments
      : Array.isArray(secondary.attachments) && secondary.attachments.length > 0 && incomingTemp
        ? secondary.attachments
        : primary.attachments ?? secondary.attachments ?? [];

  let deliveryStatus = primary.deliveryStatus ?? secondary.deliveryStatus;
  let deliveryError = primary.deliveryError ?? secondary.deliveryError ?? null;

  if (isPersisted) {
    deliveryStatus = "sent";
    deliveryError = null;
  }

  return {
    ...secondary,
    ...primary,
    id: canonicalId,
    identities: resolvedIdentities,
    attachments: resolvedAttachments,
    clientMessageId:
      incoming.clientMessageId ?? existing.clientMessageId ?? undefined,
    outboxId: incoming.outboxId ?? existing.outboxId ?? undefined,
    external_message_id:
      primary.external_message_id ?? secondary.external_message_id ?? null,
    deliveryStatus,
    deliveryError,
  };
}

function findDirectMatches(
  list: InboxMessageRow[],
  incoming: InboxMessageRow
): number[] {
  const matched: number[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (item.channel_id !== incoming.channel_id) continue;

    if (item.id === incoming.id) {
      matched.push(i);
      continue;
    }
    if (incoming.outboxId && item.outboxId === incoming.outboxId) {
      matched.push(i);
      continue;
    }
    if (
      incoming.clientMessageId &&
      item.clientMessageId === incoming.clientMessageId
    ) {
      matched.push(i);
      continue;
    }
    if (
      incoming.external_message_id &&
      item.external_message_id &&
      item.external_message_id === incoming.external_message_id
    ) {
      matched.push(i);
    }
  }
  return matched;
}

/**
 * Fallback estrito apenas quando a mensagem recebida já é persistida (ex.: evento Realtime
 * que chegou antes do retorno HTTP de `/api/outbox`) e existe exatamente 1 placeholder
 * pendente idêntico na janela recente. Se houver ambiguidade (>1 envio idêntico simultâneo),
 * aguarda a correlação determinística via clientMessageId / outboxId para nunca fundir dois envios.
 */
function findUniquePendingPlaceholderIndex(
  list: InboxMessageRow[],
  incoming: InboxMessageRow
): number {
  if (isTemporaryMessageId(incoming.id) || incoming.direction !== "out") {
    return -1;
  }

  const incomingTime = getTimeMs(incoming.created_at);
  const incomingContent = incoming.content.trim();
  const incomingAttSig = normalizeAttachmentsSignature(incoming);
  const incomingReply = incoming.reply_to ?? null;

  const candidates: number[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (item.channel_id !== incoming.channel_id) continue;
    if (!isUnboundPendingPlaceholder(item)) continue;
    if (item.content.trim() !== incomingContent) continue;
    if ((item.reply_to ?? null) !== incomingReply) continue;

    const itemAttSig = normalizeAttachmentsSignature(item);
    if (incomingContent.length === 0 && itemAttSig !== incomingAttSig) {
      continue;
    }
    if (incomingAttSig !== "0" && itemAttSig !== "0" && itemAttSig !== incomingAttSig) {
      continue;
    }

    const itemTime = getTimeMs(item.created_at);
    if (
      incomingTime > 0 &&
      itemTime > 0 &&
      Math.abs(incomingTime - itemTime) > OPTIMISTIC_FALLBACK_WINDOW_MS
    ) {
      continue;
    }

    candidates.push(i);
  }

  return candidates.length === 1 ? candidates[0] : -1;
}

export interface ReconcileOptions {
  /** Mantém no máximo N mensagens (padrão 500). Passe null ao carregar histórico antigo. */
  maxMessages?: number | null;
  /** Canal ativo: ignora mensagens de outros canais. */
  activeChannelId?: string | null;
}

/**
 * Reconcilia uma única mensagem no array atual sem gerar duplicatas nem perder envios distintos.
 */
export function reconcileSingleMessage(
  prev: InboxMessageRow[],
  incoming: InboxMessageRow,
  options: ReconcileOptions = {}
): InboxMessageRow[] {
  if (
    options.activeChannelId &&
    incoming.channel_id !== options.activeChannelId
  ) {
    return prev;
  }

  let matchedIndices = findDirectMatches(prev, incoming);

  if (matchedIndices.length === 0) {
    const fallbackIdx = findUniquePendingPlaceholderIndex(prev, incoming);
    if (fallbackIdx >= 0) {
      matchedIndices = [fallbackIdx];
    }
  }

  let next: InboxMessageRow[];
  if (matchedIndices.length === 0) {
    next = [...prev, incoming];
  } else {
    const matchedSet = new Set(matchedIndices);
    let merged = incoming;
    for (const idx of matchedIndices) {
      merged = mergeMessageRecord(prev[idx], merged);
    }

    next = [];
    let inserted = false;
    for (let i = 0; i < prev.length; i += 1) {
      if (matchedSet.has(i)) {
        if (!inserted) {
          next.push(merged);
          inserted = true;
        }
        continue;
      }
      next.push(prev[i]);
    }
  }

  next.sort(compareInboxMessages);

  const maxMessages =
    options.maxMessages === undefined ? MAX_CHANNEL_MESSAGES : options.maxMessages;
  if (maxMessages !== null && next.length > maxMessages) {
    // Nunca descartar mensagens falhadas esperando retry manual se estiverem no fim
    next = next.slice(next.length - maxMessages);
  }

  return next;
}

/**
 * Reconcilia um lote completo vindo do servidor (snapshot inicial ou polling),
 * preservando mensagens otimistas locais pendentes ou falhadas do mesmo canal
 * que ainda não apareceram no snapshot.
 */
export function reconcileMessageBatch(
  prev: InboxMessageRow[],
  incomingBatch: InboxMessageRow[],
  options: ReconcileOptions & {
    replaceSnapshot?: boolean;
    pruneOrphanOutbox?: boolean;
  } = {}
): InboxMessageRow[] {
  const targetChannelId = options.activeChannelId;

  let base: InboxMessageRow[];
  if (options.replaceSnapshot) {
    // Preserva somente rascunhos otimistas locais ainda em andamento ou falhados do mesmo canal
    base = prev.filter(
      (msg) =>
        (!targetChannelId || msg.channel_id === targetChannelId) &&
        msg.id.startsWith("optimistic-") &&
        (msg.deliveryStatus === "pending" || msg.deliveryStatus === "failed")
    );
  } else {
    base = prev.filter(
      (msg) => !targetChannelId || msg.channel_id === targetChannelId
    );
  }

  let result = base;
  for (const row of incomingBatch) {
    result = reconcileSingleMessage(result, row, {
      activeChannelId: targetChannelId,
      maxMessages: null,
    });
  }

  // Limpa possíveis placeholders `outbox-...` órfãos se snapshot/sync veio do servidor sem eles
  if (options.replaceSnapshot || options.pruneOrphanOutbox) {
    const incomingOutboxIds = new Set(
      incomingBatch
        .map((m) => (m.id.startsWith("outbox-") ? m.outboxId ?? m.id.slice(7) : null))
        .filter((v): v is string => Boolean(v))
    );
    result = result.filter((msg) => {
      if (!msg.id.startsWith("outbox-")) return true;
      const oid = msg.outboxId ?? msg.id.slice(7);
      return incomingOutboxIds.has(oid);
    });
  }

  result.sort(compareInboxMessages);

  const maxMessages =
    options.maxMessages === undefined ? MAX_CHANNEL_MESSAGES : options.maxMessages;
  if (maxMessages !== null && result.length > maxMessages) {
    result = result.slice(result.length - maxMessages);
  }

  return result;
}

export function markMessageDeliveryFailed(
  prev: InboxMessageRow[],
  target: {
    clientMessageId?: string;
    outboxId?: string;
    id?: string;
    errorMessage: string;
  }
): InboxMessageRow[] {
  let changed = false;
  const next = prev.map((msg) => {
    const matches =
      (target.clientMessageId &&
        msg.clientMessageId === target.clientMessageId) ||
      (target.outboxId && msg.outboxId === target.outboxId) ||
      (target.id && msg.id === target.id);

    if (!matches) return msg;
    // Se a mensagem já foi confirmada e persistida no banco, não regredir para erro
    if (!isTemporaryMessageId(msg.id)) return msg;

    changed = true;
    return {
      ...msg,
      outboxId: target.outboxId ?? msg.outboxId,
      deliveryStatus: "failed" as const,
      deliveryError: target.errorMessage,
    };
  });

  return changed ? next : prev;
}

export function attachOutboxMetadataToMessage(
  prev: InboxMessageRow[],
  target: {
    clientMessageId?: string;
    outboxId: string;
    savedMessageId?: string;
    deliveryStatus?: InboxMessageRow["deliveryStatus"];
    deliveryError?: string | null;
  }
): InboxMessageRow[] {
  const matchedIndices: number[] = [];
  for (let i = 0; i < prev.length; i += 1) {
    const msg = prev[i];
    if (
      (target.savedMessageId && msg.id === target.savedMessageId) ||
      msg.outboxId === target.outboxId ||
      msg.id === `outbox-${target.outboxId}` ||
      (target.clientMessageId &&
        msg.clientMessageId === target.clientMessageId)
    ) {
      matchedIndices.push(i);
    }
  }

  if (matchedIndices.length === 0) return prev;

  // Se houver tanto o placeholder otimista/outbox quanto a linha persistida no estado,
  // funde todos em um único item canônico.
  let merged: InboxMessageRow = prev[matchedIndices[0]];
  for (let i = 1; i < matchedIndices.length; i += 1) {
    merged = mergeMessageRecord(merged, prev[matchedIndices[i]]);
  }

  const isPersisted = !isTemporaryMessageId(merged.id);
  const nextStatus = isPersisted
    ? "sent"
    : target.deliveryStatus ?? merged.deliveryStatus;
  const nextError = isPersisted
    ? null
    : target.deliveryError !== undefined
      ? target.deliveryError
      : merged.deliveryError ?? null;

  merged = {
    ...merged,
    outboxId: target.outboxId,
    clientMessageId: target.clientMessageId ?? merged.clientMessageId,
    deliveryStatus: nextStatus,
    deliveryError: nextError,
  };

  const matchedSet = new Set(matchedIndices);
  const next: InboxMessageRow[] = [];
  let inserted = false;
  for (let i = 0; i < prev.length; i += 1) {
    if (matchedSet.has(i)) {
      if (!inserted) {
        next.push(merged);
        inserted = true;
      }
      continue;
    }
    next.push(prev[i]);
  }

  return next.sort(compareInboxMessages);
}

export function sortInboxChannels(
  channels: InboxChannelListItem[]
): InboxChannelListItem[] {
  return [...channels].sort((a, b) => {
    const ta = a.lastActivityAt ? getTimeMs(a.lastActivityAt) : 0;
    const tb = b.lastActivityAt ? getTimeMs(b.lastActivityAt) : 0;
    if (tb !== ta) return tb - ta;
    const posA = a.position ?? Number.MAX_SAFE_INTEGER;
    const posB = b.position ?? Number.MAX_SAFE_INTEGER;
    if (posA !== posB) return posA - posB;
    return a.name.localeCompare(b.name, "pt-BR");
  });
}

/**
 * Mescla a lista autoritativa de canais retornada pelo servidor com o estado local,
 * adicionando novos canais/conversas automaticamente, atualizando nomes/últimas mensagens
 * e preservando contagem de não lidas sem voltar para estado obsoleto.
 */
export function mergeInboxChannels(
  prev: InboxChannelListItem[],
  serverChannels: InboxChannelListItem[],
  openChannelIds: string | ReadonlyArray<string> | null
): InboxChannelListItem[] {
  const prevById = new Map(prev.map((ch) => [ch.id, ch]));
  const openSet = new Set(
    typeof openChannelIds === "string"
      ? [openChannelIds]
      : Array.isArray(openChannelIds)
        ? openChannelIds
        : []
  );

  const merged = serverChannels.map((srv) => {
    const existing = prevById.get(srv.id);
    const isOpen = openSet.has(srv.id);
    if (!existing) {
      return isOpen ? { ...srv, unreadCount: 0 } : srv;
    }

    const existingTs = getTimeMs(existing.lastActivityAt);
    const serverTs = getTimeMs(srv.lastActivityAt);
    const useExistingActivity = existingTs > serverTs;

    const unreadCount = isOpen
      ? 0
      : useExistingActivity
        ? Math.max(existing.unreadCount, srv.unreadCount)
        : srv.unreadCount;

    return {
      ...srv,
      categoryPosition: srv.categoryPosition ?? existing.categoryPosition ?? null,
      lastMessageAuthor: useExistingActivity
        ? existing.lastMessageAuthor
        : srv.lastMessageAuthor,
      lastMessagePreview: useExistingActivity
        ? existing.lastMessagePreview
        : srv.lastMessagePreview,
      lastActivityAt: useExistingActivity
        ? existing.lastActivityAt
        : srv.lastActivityAt,
      unreadCount,
    };
  });

  return sortInboxChannels(merged);
}
