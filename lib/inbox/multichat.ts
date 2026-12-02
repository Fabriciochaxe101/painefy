export type MultichatLayoutCount = 1 | 2 | 3 | 4;

export interface InboxMultichatState {
  layoutCount: MultichatLayoutCount;
  openChannelIds: string[];
  activeChannelId: string | null;
}

export function clampMultichatLayoutCount(value: unknown): MultichatLayoutCount {
  const num = typeof value === "number" ? value : Number(value);
  if (num === 2) return 2;
  if (num === 3) return 3;
  if (num === 4) return 4;
  return 1;
}

export function getMultichatStorageKey(
  userId: string,
  workspaceId: string
): string {
  return `painefy:inbox-multichat:v1:${userId}:${workspaceId}`;
}

/**
 * Garante unicidade de canais abertos, respeita o limite de colunas do modo atual
 * e mantém activeChannelId consistente.
 */
export function normalizeMultichatState(
  state: InboxMultichatState,
  validChannelIds?: ReadonlySet<string>
): InboxMultichatState {
  const layoutCount = clampMultichatLayoutCount(state.layoutCount);
  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const id of state.openChannelIds) {
    if (!id || seen.has(id)) continue;
    if (validChannelIds && !validChannelIds.has(id)) continue;
    seen.add(id);
    deduped.push(id);
  }

  let activeChannelId =
    state.activeChannelId &&
    (!validChannelIds || validChannelIds.has(state.activeChannelId))
      ? state.activeChannelId
      : null;

  if (activeChannelId && !seen.has(activeChannelId)) {
    if (deduped.length < layoutCount) {
      deduped.push(activeChannelId);
    } else if (layoutCount === 1) {
      deduped.splice(0, deduped.length, activeChannelId);
    }
  }

  const trimmed = deduped.slice(0, layoutCount);
  if (!activeChannelId || !trimmed.includes(activeChannelId)) {
    activeChannelId = trimmed[0] ?? null;
  }

  return {
    layoutCount,
    openChannelIds: trimmed,
    activeChannelId,
  };
}

/**
 * Seleção padrão na lista de conversas:
 * - No modo 1 conversa: troca o canal aberto para o selecionado.
 * - No modo Multichat: se a conversa já estiver aberta, apenas a foca;
 *   se ainda houver vaga na grade, adiciona; se estiver cheia, substitui a coluna ativa.
 */
export function selectChannelForInbox(
  prev: InboxMultichatState,
  channelId: string
): InboxMultichatState {
  if (!channelId) return prev;

  if (prev.layoutCount === 1) {
    return {
      layoutCount: 1,
      openChannelIds: [channelId],
      activeChannelId: channelId,
    };
  }

  const existingIdx = prev.openChannelIds.indexOf(channelId);
  if (existingIdx >= 0) {
    return {
      ...prev,
      activeChannelId: channelId,
    };
  }

  if (prev.openChannelIds.length < prev.layoutCount) {
    return normalizeMultichatState({
      layoutCount: prev.layoutCount,
      openChannelIds: [...prev.openChannelIds, channelId],
      activeChannelId: channelId,
    });
  }

  const replaceIdx = prev.activeChannelId
    ? prev.openChannelIds.indexOf(prev.activeChannelId)
    : -1;
  const targetIdx = replaceIdx >= 0 ? replaceIdx : prev.openChannelIds.length - 1;
  const nextOpen = [...prev.openChannelIds];
  nextOpen[targetIdx] = channelId;

  return normalizeMultichatState({
    layoutCount: prev.layoutCount,
    openChannelIds: nextOpen,
    activeChannelId: channelId,
  });
}

/**
 * Ação explícita "Abrir ao lado":
 * - Impede abrir a mesma conversa duas vezes (apenas destaca).
 * - Se estiver no modo 1 conversa, muda automaticamente para 2 conversas.
 * - Se todas as colunas do modo atual estiverem preenchidas (< 4), expande em +1 coluna até 4.
 */
export function openChannelSideBySide(
  prev: InboxMultichatState,
  channelId: string
): InboxMultichatState {
  if (!channelId) return prev;

  if (prev.openChannelIds.includes(channelId)) {
    return {
      ...prev,
      activeChannelId: channelId,
    };
  }

  let nextLayout = prev.layoutCount;
  if (nextLayout === 1) {
    nextLayout = 2;
  } else if (prev.openChannelIds.length >= nextLayout && nextLayout < 4) {
    nextLayout = clampMultichatLayoutCount(nextLayout + 1);
  }

  return selectChannelForInbox(
    {
      ...prev,
      layoutCount: nextLayout,
    },
    channelId
  );
}

/**
 * Fecha uma coluna específica sem alterar rascunhos nem mensagens das demais colunas.
 */
export function closeChannelColumn(
  prev: InboxMultichatState,
  channelId: string
): InboxMultichatState {
  const closedIdx = prev.openChannelIds.indexOf(channelId);
  if (closedIdx < 0) return prev;

  const nextOpen = prev.openChannelIds.filter((id) => id !== channelId);
  let nextActive = prev.activeChannelId;

  if (prev.activeChannelId === channelId) {
    nextActive = nextOpen[closedIdx] ?? nextOpen[closedIdx - 1] ?? null;
  }

  // Se no modo Multichat restar apenas 0 ou 1 conversa, mantém o layout escolhido para o usuário
  // preencher ou ajustar manualmente quando quiser, exceto se fechou a única no modo 1.
  return {
    layoutCount: prev.layoutCount,
    openChannelIds: nextOpen,
    activeChannelId: nextActive,
  };
}

export function setMultichatLayoutMode(
  prev: InboxMultichatState,
  nextCount: MultichatLayoutCount,
  fallbackChannelId?: string | null
): InboxMultichatState {
  const normalizedCount = clampMultichatLayoutCount(nextCount);

  if (normalizedCount === 1) {
    const primary =
      prev.activeChannelId ??
      prev.openChannelIds[0] ??
      fallbackChannelId ??
      null;
    return {
      layoutCount: 1,
      openChannelIds: primary ? [primary] : [],
      activeChannelId: primary,
    };
  }

  let nextOpen = [...prev.openChannelIds];
  if (nextOpen.length === 0 && (prev.activeChannelId || fallbackChannelId)) {
    const seed = prev.activeChannelId ?? fallbackChannelId;
    if (seed) nextOpen = [seed];
  }

  return normalizeMultichatState({
    layoutCount: normalizedCount,
    openChannelIds: nextOpen,
    activeChannelId: prev.activeChannelId ?? nextOpen[0] ?? null,
  });
}

export function reconcileOpenChannelsWithAvailable(
  prev: InboxMultichatState,
  availableChannelIds: string[]
): InboxMultichatState {
  const validSet = new Set(availableChannelIds);
  const normalized = normalizeMultichatState(prev, validSet);

  if (
    normalized.openChannelIds.length === 0 &&
    availableChannelIds.length > 0
  ) {
    const firstId = availableChannelIds[0];
    return {
      ...normalized,
      openChannelIds: [firstId],
      activeChannelId: firstId,
    };
  }

  return normalized;
}

export function parseStoredMultichatState(
  rawJson: string | null,
  validChannelIds: ReadonlySet<string>
): InboxMultichatState | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Partial<InboxMultichatState>;
    if (!parsed || typeof parsed !== "object") return null;

    const rawOpen = Array.isArray(parsed.openChannelIds)
      ? parsed.openChannelIds.filter((v): v is string => typeof v === "string")
      : [];
    const active =
      typeof parsed.activeChannelId === "string"
        ? parsed.activeChannelId
        : null;

    return normalizeMultichatState(
      {
        layoutCount: clampMultichatLayoutCount(parsed.layoutCount),
        openChannelIds: rawOpen,
        activeChannelId: active,
      },
      validChannelIds
    );
  } catch {
    return null;
  }
}
