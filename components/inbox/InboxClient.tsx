"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Columns2, Hash, Keyboard, PanelRight, X } from "lucide-react";
import type {
  Channel,
  Community,
  MessageAttachment,
  OutboxItem,
} from "@/lib/types/database";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/Button";
import { DiscordIcon, TelegramIcon } from "@/components/ui/Badge";
import { HelpButton } from "@/components/help/HelpButton";
import { useToast } from "@/components/ui/Toast";
import {
  ConversationList,
  type ChannelFilterTab,
} from "@/components/inbox/ConversationList";
import { ChatArea } from "@/components/inbox/ChatArea";
import { DetailsPanel } from "@/components/inbox/DetailsPanel";
import type {
  CommunitySummaryStats,
  InboxChannelListItem,
  InboxIdentitySummary,
  InboxMessageRow,
} from "@/components/inbox/types";
import {
  attachOutboxMetadataToMessage,
  createClientMessageId,
  markMessageDeliveryFailed,
  mergeInboxChannels,
  reconcileMessageBatch,
  reconcileSingleMessage,
  sortInboxChannels,
} from "@/lib/inbox/reconcile";
import {
  closeChannelColumn,
  getMultichatStorageKey,
  openChannelSideBySide,
  parseStoredMultichatState,
  reconcileOpenChannelsWithAvailable,
  selectChannelForInbox,
  setMultichatLayoutMode,
  type InboxMultichatState,
  type MultichatLayoutCount,
} from "@/lib/inbox/multichat";
import "@/components/inbox/inbox.css";

const PAGE_SIZE = 50;
const LAYOUT_OPTIONS: MultichatLayoutCount[] = [1, 2, 3, 4];

const MESSAGE_SELECT = `
  id,
  community_id,
  channel_id,
  identity_id,
  external_message_id,
  content,
  attachments,
  embeds,
  direction,
  reply_to,
  created_at,
  edited_at,
  deleted_at,
  identities (
    id,
    person_id,
    platform,
    external_user_id,
    username,
    avatar_url,
    first_seen_at,
    last_seen_at,
    people ( id, display_name, avatar_url, notes, tags )
  )
`;

interface InboxClientProps {
  userId: string;
  workspaceId?: string;
  communities: Community[];
  initialChannels: InboxChannelListItem[];
  communityStats: CommunitySummaryStats[];
}

export function InboxClient({
  userId,
  workspaceId,
  communities: initialCommunities,
  initialChannels,
  communityStats,
}: InboxClientProps) {
  const { toast } = useToast();
  const supabase = useMemo(() => createClient(), []);
  const resolvedWorkspaceId =
    workspaceId ?? initialCommunities[0]?.workspace_id ?? "default";

  const [communities, setCommunities] =
    useState<Community[]>(initialCommunities);
  const [channels, setChannels] =
    useState<InboxChannelListItem[]>(initialChannels);
  const [filter, setFilter] = useState<ChannelFilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [multichat, setMultichat] = useState<InboxMultichatState>(() => ({
    layoutCount: 1,
    openChannelIds: initialChannels[0]?.id ? [initialChannels[0].id] : [],
    activeChannelId: initialChannels[0]?.id ?? null,
  }));
  const [prefsHydrated, setPrefsHydrated] = useState(false);

  // Mobile em camadas: "list" -> "chat" -> "details"
  const [mobilePane, setMobilePane] = useState<"list" | "chat" | "details">(
    "list"
  );
  // Abaixo de xl, o painel direito vira drawer; no xl+, começa aberto no modo simples
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Estado normalizado e isolado por canal (mensagens, carregamento, histórico, rascunhos)
  const [messagesByChannel, setMessagesByChannel] = useState<
    Record<string, InboxMessageRow[]>
  >({});
  const [loadingByChannel, setLoadingByChannel] = useState<
    Record<string, boolean>
  >({});
  const [loadingMoreByChannel, setLoadingMoreByChannel] = useState<
    Record<string, boolean>
  >({});
  const [hasMoreByChannel, setHasMoreByChannel] = useState<
    Record<string, boolean>
  >({});
  const [draftsByChannel, setDraftsByChannel] = useState<
    Record<string, string>
  >({});
  const [realtimeSubscribed, setRealtimeSubscribed] = useState(false);

  const [selectedIdentity, setSelectedIdentity] =
    useState<InboxIdentitySummary | null>(null);
  const [keyboardChannelId, setKeyboardChannelId] = useState<string | null>(
    null
  );

  const multichatRef = useRef(multichat);
  multichatRef.current = multichat;
  const activeChannelId = multichat.activeChannelId;
  const activeChannelIdRef = useRef<string | null>(activeChannelId);
  activeChannelIdRef.current = activeChannelId;
  const openChannelIdsKey = multichat.openChannelIds.join(",");
  const openChannelIdsRef = useRef<string[]>(multichat.openChannelIds);
  openChannelIdsRef.current = multichat.openChannelIds;

  const channelsRef = useRef<InboxChannelListItem[]>(channels);
  channelsRef.current = channels;
  const loadedChannelsRef = useRef<Set<string>>(new Set());
  const inFlightInitialFetchRef = useRef<Set<string>>(new Set());
  const syncInFlightRef = useRef(false);
  const syncPendingRef = useRef(false);
  const syncAbortRef = useRef<AbortController | null>(null);
  const syncNowRef = useRef<(() => Promise<void>) | null>(null);
  const retryingIdsRef = useRef(new Set<string>());

  const initialChannelsRef = useRef(initialChannels);
  initialChannelsRef.current = initialChannels;

  useEffect(() => {
    setCommunities(initialCommunities);
  }, [initialCommunities]);

  // Reset e reidratação isolados SOMENTE ao trocar de usuário ou workspace
  useEffect(() => {
    const seedChannels = initialChannelsRef.current;
    loadedChannelsRef.current = new Set();
    inFlightInitialFetchRef.current = new Set();
    setMessagesByChannel({});
    setLoadingByChannel({});
    setLoadingMoreByChannel({});
    setHasMoreByChannel({});
    setDraftsByChannel({});
    setSelectedIdentity(null);
    setKeyboardChannelId(null);
    setPrefsHydrated(false);

    const validIds = new Set(seedChannels.map((c) => c.id));
    let nextState: InboxMultichatState = {
      layoutCount: 1,
      openChannelIds: seedChannels[0]?.id ? [seedChannels[0].id] : [],
      activeChannelId: seedChannels[0]?.id ?? null,
    };

    try {
      const storageKey = getMultichatStorageKey(userId, resolvedWorkspaceId);
      const stored = parseStoredMultichatState(
        window.localStorage.getItem(storageKey),
        validIds
      );
      if (stored && (stored.openChannelIds.length > 0 || stored.layoutCount > 1)) {
        nextState =
          stored.openChannelIds.length > 0
            ? stored
            : {
                ...stored,
                openChannelIds: seedChannels[0]?.id ? [seedChannels[0].id] : [],
                activeChannelId: seedChannels[0]?.id ?? null,
              };
      }
    } catch {
      // Fallback silencioso caso localStorage esteja indisponível
    }

    setMultichat(nextState);
    setDetailsOpen(nextState.layoutCount === 1);
    setPrefsHydrated(true);
  }, [userId, resolvedWorkspaceId]);

  // Persiste preferência por usuário e workspace
  useEffect(() => {
    if (!prefsHydrated) return;
    try {
      const storageKey = getMultichatStorageKey(userId, resolvedWorkspaceId);
      window.localStorage.setItem(storageKey, JSON.stringify(multichat));
    } catch {
      // Ignora erro de quota/privacidade
    }
  }, [multichat, prefsHydrated, resolvedWorkspaceId, userId]);

  useEffect(() => {
    setChannels((prev) =>
      mergeInboxChannels(prev, initialChannels, openChannelIdsRef.current)
    );
    setMultichat((prev) =>
      reconcileOpenChannelsWithAvailable(
        prev,
        initialChannels.map((c) => c.id)
      )
    );
  }, [initialChannels]);

  const commIdsKey = useMemo(
    () => communities.map((c) => c.id).sort().join(","),
    [communities]
  );

  const communityMap = useMemo(() => {
    const map = new Map<string, Community>();
    communities.forEach((c) => map.set(c.id, c));
    return map;
  }, [communities]);

  const channelMap = useMemo(() => {
    const map = new Map<string, InboxChannelListItem>();
    channels.forEach((c) => map.set(c.id, c));
    return map;
  }, [channels]);

  const statsMap = useMemo(() => {
    const map = new Map<string, CommunitySummaryStats>();
    communityStats.forEach((s) => map.set(s.communityId, s));
    return map;
  }, [communityStats]);

  const selectedChannel = useMemo(
    () => (activeChannelId ? channelMap.get(activeChannelId) ?? null : null),
    [activeChannelId, channelMap]
  );

  const selectedCommunity = selectedChannel
    ? communityMap.get(selectedChannel.community_id) ?? null
    : null;

  const selectedStats = selectedCommunity
    ? statsMap.get(selectedCommunity.id) ?? null
    : null;

  const keyboardChannel = useMemo(
    () => (keyboardChannelId ? channelMap.get(keyboardChannelId) ?? null : null),
    [channelMap, keyboardChannelId]
  );
  const keyboardCommunity = keyboardChannel
    ? communityMap.get(keyboardChannel.community_id) ?? null
    : null;

  const markChannelsAsRead = useCallback(
    async (channelIdsToMark: string[]) => {
      if (channelIdsToMark.length === 0) return;
      const markSet = new Set(channelIdsToMark);
      setChannels((prev) =>
        prev.map((ch) =>
          markSet.has(ch.id) && ch.unreadCount !== 0
            ? { ...ch, unreadCount: 0 }
            : ch
        )
      );

      const nowIso = new Date().toISOString();
      try {
        await supabase.from("channel_reads").upsert(
          channelIdsToMark.map((chId) => ({
            user_id: userId,
            channel_id: chId,
            last_read_at: nowIso,
          })),
          { onConflict: "user_id,channel_id" }
        );
      } catch {
        // Fallback silencioso caso a migration 0005 ainda não tenha sido aplicada
      }
    },
    [supabase, userId]
  );

  const fetchBatchInitialMessages = useCallback(
    async (targetIds: string[]) => {
      const toFetch = targetIds.filter(
        (id) =>
          channelMap.has(id) &&
          !loadedChannelsRef.current.has(id) &&
          !inFlightInitialFetchRef.current.has(id)
      );
      if (toFetch.length === 0) return;

      toFetch.forEach((id) => inFlightInitialFetchRef.current.add(id));
      setLoadingByChannel((prev) => {
        const next = { ...prev };
        toFetch.forEach((id) => {
          next[id] = true;
        });
        return next;
      });

      try {
        const qs = new URLSearchParams({
          channelIds: toFetch.join(","),
          limit: String(PAGE_SIZE),
          syncSidebar: "1",
        });
        const res = await fetch(`/api/inbox/messages?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as {
          messagesByChannel?: Record<
            string,
            { messages?: InboxMessageRow[]; hasMore?: boolean }
          >;
          channels?: InboxChannelListItem[];
          deletedChannelIds?: string[];
          error?: string;
        };

        if (!res.ok) throw new Error(data.error || "Falha ao carregar");

        if (Array.isArray(data.channels)) {
          setChannels((prev) =>
            mergeInboxChannels(prev, data.channels!, openChannelIdsRef.current)
          );
        }

        if (data.deletedChannelIds && data.deletedChannelIds.length > 0) {
          const deletedSet = new Set(data.deletedChannelIds);
          setMultichat((prev) => {
            let cur = prev;
            for (const delId of deletedSet) {
              cur = closeChannelColumn(cur, delId);
            }
            return cur;
          });
        }

        const batchMap = data.messagesByChannel ?? {};
        setMessagesByChannel((prev) => {
          const next = { ...prev };
          for (const chId of toFetch) {
            const payload = batchMap[chId];
            if (!payload) continue;
            next[chId] = reconcileMessageBatch(
              next[chId] ?? [],
              payload.messages ?? [],
              {
                activeChannelId: chId,
                replaceSnapshot: true,
              }
            );
            loadedChannelsRef.current.add(chId);
          }
          return next;
        });

        setHasMoreByChannel((prev) => {
          const next = { ...prev };
          for (const chId of toFetch) {
            if (batchMap[chId]) {
              next[chId] = Boolean(batchMap[chId].hasMore);
            }
          }
          return next;
        });

        void markChannelsAsRead(
          toFetch.filter((id) => Boolean(batchMap[id]))
        );
      } catch {
        toast({
          type: "error",
          title: "Erro ao carregar mensagens",
          description: "Verifique sua conexão e tente novamente.",
        });
      } finally {
        toFetch.forEach((id) => inFlightInitialFetchRef.current.delete(id));
        setLoadingByChannel((prev) => {
          const next = { ...prev };
          toFetch.forEach((id) => {
            next[id] = false;
          });
          return next;
        });
      }
    },
    [channelMap, markChannelsAsRead, toast]
  );

  // Carrega automaticamente colunas abertas ainda não buscadas
  useEffect(() => {
    if (!prefsHydrated) return;
    if (multichat.openChannelIds.length === 0) return;
    void fetchBatchInitialMessages(multichat.openChannelIds);
  }, [fetchBatchInitialMessages, multichat.openChannelIds, prefsHydrated]);

  const loadOlderMessagesForChannel = useCallback(
    async (targetChannelId: string): Promise<number> => {
      const currentList = messagesByChannel[targetChannelId] ?? [];
      if (currentList.length === 0 || loadingMoreByChannel[targetChannelId]) {
        return 0;
      }

      const oldest = currentList.find(
        (m) => !m.id.startsWith("optimistic-") && !m.id.startsWith("outbox-")
      );
      if (!oldest) return 0;

      setLoadingMoreByChannel((prev) => ({ ...prev, [targetChannelId]: true }));
      try {
        const res = await fetch(
          `/api/inbox/messages?channelId=${encodeURIComponent(targetChannelId)}&before=${encodeURIComponent(oldest.created_at)}&limit=${PAGE_SIZE}`,
          { cache: "no-store" }
        );
        const data = (await res.json()) as {
          messages?: InboxMessageRow[];
          hasMore?: boolean;
        };
        if (!res.ok) throw new Error("Falha ao carregar mensagens anteriores");

        const olderAsc = data.messages ?? [];
        setHasMoreByChannel((prev) => ({
          ...prev,
          [targetChannelId]: Boolean(data.hasMore),
        }));

        if (olderAsc.length > 0) {
          setMessagesByChannel((prev) => ({
            ...prev,
            [targetChannelId]: reconcileMessageBatch(
              prev[targetChannelId] ?? [],
              olderAsc,
              {
                activeChannelId: targetChannelId,
                maxMessages: null,
              }
            ),
          }));
        }

        return olderAsc.length;
      } finally {
        setLoadingMoreByChannel((prev) => ({
          ...prev,
          [targetChannelId]: false,
        }));
      }
    },
    [loadingMoreByChannel, messagesByChannel]
  );

  // Assinatura Realtime compartilhada por todo o workspace (zero assinatura duplicada por coluna)
  useEffect(() => {
    const commIds = commIdsKey ? commIdsKey.split(",") : [];
    if (commIds.length === 0) {
      setRealtimeSubscribed(false);
      return;
    }

    let cancelled = false;
    setRealtimeSubscribed(false);

    const sub = supabase
      .channel(`inbox-workspace-${resolvedWorkspaceId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        async (payload) => {
          if (cancelled) return;
          const raw = payload.new as Partial<InboxMessageRow> & {
            id?: string;
            channel_id?: string;
            community_id?: string;
            content?: string;
            attachments?: Array<{ name?: string }> | null;
            direction?: "in" | "out";
            created_at?: string;
            identity_id?: string | null;
          };

          if (
            !raw?.id ||
            !raw.channel_id ||
            !raw.community_id ||
            !commIds.includes(raw.community_id)
          ) {
            return;
          }

          const targetChannelId = raw.channel_id;
          const isOpen = openChannelIdsRef.current.includes(targetChannelId);

          if (!channelsRef.current.some((ch) => ch.id === targetChannelId)) {
            void syncNowRef.current?.();
            return;
          }

          let hydrated: InboxMessageRow | null = null;
          let authorLabel = raw.direction === "out" ? "Você" : "Membro";

          if (raw.direction === "in" && raw.identity_id) {
            const { data: fullRow } = await supabase
              .from("messages")
              .select(MESSAGE_SELECT)
              .eq("id", raw.id)
              .maybeSingle();

            if (cancelled) return;
            if (fullRow) {
              hydrated = fullRow as unknown as InboxMessageRow;
              const pName = hydrated.identities?.people?.display_name;
              authorLabel =
                pName || hydrated.identities?.username || "Membro";
            }
          }

          if (!hydrated) {
            hydrated = {
              ...(raw as InboxMessageRow),
              attachments: Array.isArray(raw.attachments)
                ? raw.attachments
                : [],
              identities: null,
            };
          }

          const preview =
            hydrated.content ||
            (Array.isArray(hydrated.attachments) &&
            hydrated.attachments.length > 0
              ? `📎 ${hydrated.attachments[0]?.name || "Anexo"}`
              : "");

          setChannels((prev) =>
            sortInboxChannels(
              prev.map((ch) => {
                if (ch.id !== targetChannelId) return ch;
                return {
                  ...ch,
                  lastMessageAuthor: authorLabel,
                  lastMessagePreview: preview,
                  lastActivityAt: hydrated.created_at,
                  unreadCount:
                    !isOpen && hydrated.direction === "in"
                      ? ch.unreadCount + 1
                      : 0,
                };
              })
            )
          );

          if (openChannelIdsRef.current.includes(targetChannelId)) {
            setMessagesByChannel((prev) => ({
              ...prev,
              [targetChannelId]: reconcileSingleMessage(
                prev[targetChannelId] ?? [],
                {
                  ...hydrated,
                  deliveryStatus:
                    hydrated.direction === "out" ? "sent" : undefined,
                },
                { activeChannelId: targetChannelId }
              ),
            }));

            if (hydrated.direction === "in") {
              void markChannelsAsRead([targetChannelId]);
            }
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages" },
        async (payload) => {
          if (cancelled) return;
          const raw = payload.new as Partial<InboxMessageRow> & {
            id?: string;
            channel_id?: string;
            community_id?: string;
          };
          if (
            !raw?.id ||
            !raw.channel_id ||
            !raw.community_id ||
            !commIds.includes(raw.community_id)
          ) {
            return;
          }

          const targetChannelId = raw.channel_id;
          if (openChannelIdsRef.current.includes(targetChannelId)) {
            const hydrated: InboxMessageRow = {
              ...(raw as InboxMessageRow),
              attachments: Array.isArray(raw.attachments)
                ? raw.attachments
                : [],
              identities: null,
            };
            setMessagesByChannel((prev) => ({
              ...prev,
              [targetChannelId]: reconcileSingleMessage(
                prev[targetChannelId] ?? [],
                {
                  ...hydrated,
                  deliveryStatus:
                    hydrated.direction === "out" ? "sent" : undefined,
                },
                { activeChannelId: targetChannelId }
              ),
            }));
          }
          void syncNowRef.current?.();
        }
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "messages" },
        (payload) => {
          if (cancelled) return;
          const oldRow = payload.old as {
            id?: string;
            channel_id?: string;
          } | null;
          const deletedId = oldRow?.id;
          if (!deletedId) return;

          setMessagesByChannel((prev) => {
            if (oldRow?.channel_id && prev[oldRow.channel_id]) {
              return {
                ...prev,
                [oldRow.channel_id]: prev[oldRow.channel_id].filter(
                  (m) => m.id !== deletedId
                ),
              };
            }
            const next = { ...prev };
            for (const chId of Object.keys(next)) {
              const filtered = next[chId].filter((m) => m.id !== deletedId);
              if (filtered.length !== next[chId].length) {
                next[chId] = filtered;
              }
            }
            return next;
          });
          void syncNowRef.current?.();
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "outbox" },
        (payload) => {
          if (cancelled) return;
          const item = payload.new as OutboxItem;
          if (
            item.kind !== "send" ||
            !item.channel_id ||
            !openChannelIdsRef.current.includes(item.channel_id)
          ) {
            return;
          }

          const targetChannelId = item.channel_id;
          const pl = (item.payload ?? {}) as Record<string, unknown>;
          const clientMessageId =
            typeof pl.client_message_id === "string"
              ? pl.client_message_id
              : undefined;
          const savedMessageId =
            typeof pl.saved_message_id === "string"
              ? pl.saved_message_id
              : undefined;

          setMessagesByChannel((prev) => ({
            ...prev,
            [targetChannelId]: attachOutboxMetadataToMessage(
              prev[targetChannelId] ?? [],
              {
                outboxId: item.id,
                clientMessageId,
                savedMessageId,
                deliveryStatus: item.status,
                deliveryError: item.error,
              }
            ),
          }));
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "communities" },
        (payload) => {
          if (cancelled) return;
          const updated = payload.new as Community;
          setCommunities((prev) =>
            prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c))
          );
        }
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "channels" },
        (payload) => {
          if (cancelled) return;
          const inserted = payload.new as Channel;
          if (!commIds.includes(inserted.community_id)) return;
          setChannels((prev) => {
            if (prev.some((ch) => ch.id === inserted.id)) return prev;
            return sortInboxChannels([
              {
                ...inserted,
                lastMessageAuthor: null,
                lastMessagePreview: null,
                lastActivityAt: new Date().toISOString(),
                unreadCount: 0,
              },
              ...prev,
            ]);
          });
          setMultichat((prev) =>
            prev.openChannelIds.length === 0
              ? selectChannelForInbox(prev, inserted.id)
              : prev
          );
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "channels" },
        (payload) => {
          if (cancelled) return;
          const updated = payload.new as Channel;
          if (!commIds.includes(updated.community_id)) return;
          setChannels((prev) =>
            sortInboxChannels(
              prev.map((ch) =>
                ch.id === updated.id ? { ...ch, ...updated } : ch
              )
            )
          );
        }
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "channels" },
        (payload) => {
          if (cancelled) return;
          const deletedId = (payload.old as { id?: string } | null)?.id;
          if (!deletedId) return;
          setChannels((prev) => prev.filter((ch) => ch.id !== deletedId));
          setMultichat((prev) => closeChannelColumn(prev, deletedId));
        }
      )
      .subscribe((status) => {
        if (cancelled) return;
        const ok = status === "SUBSCRIBED";
        setRealtimeSubscribed(ok);
        if (ok) {
          void syncNowRef.current?.();
        }
      });

    return () => {
      cancelled = true;
      setRealtimeSubscribed(false);
      void supabase.removeChannel(sub);
    };
  }, [commIdsKey, markChannelsAsRead, resolvedWorkspaceId, supabase]);

  // Sincronização unificada e adaptativa para TODAS as colunas abertas + sidebar em 1 request
  const syncNow = useCallback(async () => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      return;
    }
    if (syncInFlightRef.current) {
      syncPendingRef.current = true;
      return;
    }

    syncInFlightRef.current = true;
    const openIdsSnapshot = [...openChannelIdsRef.current];
    const controller = new AbortController();
    syncAbortRef.current = controller;

    try {
      const qs = new URLSearchParams({ syncSidebar: "1" });
      if (openIdsSnapshot.length > 0) {
        qs.set("channelIds", openIdsSnapshot.join(","));
        qs.set("limit", String(PAGE_SIZE));
      }

      const res = await fetch(`/api/inbox/messages?${qs.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok || controller.signal.aborted) return;

      const data = (await res.json()) as {
        messagesByChannel?: Record<
          string,
          { messages?: InboxMessageRow[]; hasMore?: boolean }
        >;
        deletedChannelIds?: string[];
        channels?: InboxChannelListItem[];
        channelSummaries?: Array<{
          id: string;
          lastMessageAuthor: string | null;
          lastMessagePreview: string | null;
          lastActivityAt: string | null;
          unreadCount: number;
        }>;
      };

      if (Array.isArray(data.channels)) {
        const serverChannels = data.channels;
        setChannels((prev) =>
          mergeInboxChannels(prev, serverChannels, openChannelIdsRef.current)
        );
        setMultichat((prev) =>
          reconcileOpenChannelsWithAvailable(
            prev,
            serverChannels.map((c) => c.id)
          )
        );
      } else if (data.channelSummaries && data.channelSummaries.length > 0) {
        const summaryById = new Map(
          data.channelSummaries.map((s) => [s.id, s])
        );
        const openSet = new Set(openChannelIdsRef.current);
        setChannels((prev) =>
          sortInboxChannels(
            prev.map((ch) => {
              const s = summaryById.get(ch.id);
              if (!s) return ch;
              const unreadCount = openSet.has(ch.id) ? 0 : s.unreadCount;
              if (
                ch.lastActivityAt === s.lastActivityAt &&
                ch.lastMessagePreview === s.lastMessagePreview &&
                ch.unreadCount === unreadCount
              ) {
                return ch;
              }
              return {
                ...ch,
                lastMessageAuthor: s.lastMessageAuthor ?? ch.lastMessageAuthor,
                lastMessagePreview:
                  s.lastMessagePreview ?? ch.lastMessagePreview,
                lastActivityAt: s.lastActivityAt ?? ch.lastActivityAt,
                unreadCount,
              };
            })
          )
        );
      }

      if (data.deletedChannelIds && data.deletedChannelIds.length > 0) {
        const delSet = new Set(data.deletedChannelIds);
        setMultichat((prev) => {
          let cur = prev;
          for (const delId of delSet) {
            cur = closeChannelColumn(cur, delId);
          }
          return cur;
        });
      }

      const batchMap = data.messagesByChannel ?? {};
      const channelsWithNewInbound: string[] = [];

      if (Object.keys(batchMap).length > 0) {
        setMessagesByChannel((prev) => {
          const next = { ...prev };
          for (const chId of openIdsSnapshot) {
            if (!openChannelIdsRef.current.includes(chId)) continue;
            const payload = batchMap[chId];
            if (!payload?.messages) continue;
            const current = next[chId] ?? [];
            const prevIds = new Set(current.map((m) => m.id));
            if (
              payload.messages.some(
                (m) => !prevIds.has(m.id) && m.direction === "in"
              )
            ) {
              channelsWithNewInbound.push(chId);
            }
            next[chId] = reconcileMessageBatch(current, payload.messages, {
              activeChannelId: chId,
              replaceSnapshot: false,
              pruneOrphanOutbox: true,
            });
            loadedChannelsRef.current.add(chId);
          }
          return next;
        });
      }

      if (channelsWithNewInbound.length > 0) {
        void markChannelsAsRead(channelsWithNewInbound);
      }
    } catch {
      // Silencioso em erro transitório ou abortado
    } finally {
      syncInFlightRef.current = false;
      if (syncPendingRef.current) {
        syncPendingRef.current = false;
        if (
          typeof document === "undefined" ||
          document.visibilityState !== "hidden"
        ) {
          void syncNow();
        }
      }
    }
  }, [markChannelsAsRead]);

  syncNowRef.current = syncNow;

  // Ciclo adaptativo + retomada ao voltar para a aba, focar janela ou reconectar
  useEffect(() => {
    const intervalMs = realtimeSubscribed ? 120_000 : 3_500;
    if (openChannelIdsKey.length === 0) {
      void syncNow();
    }

    const timer = window.setInterval(() => {
      void syncNow();
    }, intervalMs);

    const handleResume = () => {
      if (document.visibilityState === "hidden") return;
      void syncNow();
    };

    window.addEventListener("focus", handleResume);
    window.addEventListener("online", handleResume);
    document.addEventListener("visibilitychange", handleResume);

    return () => {
      window.clearInterval(timer);
      syncAbortRef.current?.abort();
      window.removeEventListener("focus", handleResume);
      window.removeEventListener("online", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, [openChannelIdsKey, realtimeSubscribed, syncNow]);

  async function handleSendMessage(
    targetChannelId: string,
    content: string,
    replyToId: string | null,
    attachments: MessageAttachment[] = []
  ) {
    const targetChannel = channelsRef.current.find(
      (c) => c.id === targetChannelId
    );
    if (!targetChannel) return;
    const targetCommunity = communityMap.get(targetChannel.community_id);
    if (!targetCommunity) return;

    const clientMessageId = createClientMessageId();
    const tempId = `optimistic-${clientMessageId}`;

    const optimisticMsg: InboxMessageRow = {
      id: tempId,
      clientMessageId,
      community_id: targetCommunity.id,
      channel_id: targetChannelId,
      identity_id: null,
      external_message_id: null,
      content,
      attachments,
      direction: "out",
      reply_to: replyToId,
      created_at: new Date().toISOString(),
      deleted_at: null,
      identities: null,
      deliveryStatus: "pending",
    };

    const previewLabel =
      content ||
      (attachments.length === 1
        ? `📎 ${attachments[0]?.name || "Anexo"}`
        : attachments.length > 1
          ? `📎 ${attachments.length} anexos`
          : "");

    setMessagesByChannel((prev) => ({
      ...prev,
      [targetChannelId]: reconcileSingleMessage(
        prev[targetChannelId] ?? [],
        optimisticMsg,
        { activeChannelId: targetChannelId }
      ),
    }));
    setChannels((prev) =>
      sortInboxChannels(
        prev.map((ch) =>
          ch.id === targetChannelId
            ? {
                ...ch,
                lastMessageAuthor: "Você",
                lastMessagePreview: previewLabel,
                lastActivityAt: optimisticMsg.created_at,
              }
            : ch
        )
      )
    );

    try {
      const res = await fetch("/api/outbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "send",
          communityId: targetCommunity.id,
          channelId: targetChannelId,
          content,
          clientMessageId,
          attachments: attachments.map((a) => ({
            url: a.url,
            storagePath: a.storagePath,
            name: a.name || "anexo",
            contentType: a.contentType,
            size: a.size,
          })),
          replyToId,
        }),
      });

      const data = (await res.json()) as {
        error?: string;
        outbox?: OutboxItem;
        message?: InboxMessageRow | null;
      };

      if (!res.ok) {
        setMessagesByChannel((prev) => ({
          ...prev,
          [targetChannelId]: markMessageDeliveryFailed(
            prev[targetChannelId] ?? [],
            {
              id: tempId,
              clientMessageId,
              outboxId: data.outbox?.id,
              errorMessage:
                data.error || "Não foi possível enviar a mensagem.",
            }
          ),
        }));
        return;
      }

      const outbox = data.outbox;
      const savedMsg = data.message;

      if (savedMsg) {
        const reconciledRow: InboxMessageRow = {
          ...savedMsg,
          clientMessageId: savedMsg.clientMessageId ?? clientMessageId,
          outboxId: savedMsg.outboxId ?? outbox?.id,
          deliveryStatus: "sent",
          deliveryError: null,
        };
        setMessagesByChannel((prev) => ({
          ...prev,
          [targetChannelId]: reconcileSingleMessage(
            prev[targetChannelId] ?? [],
            reconciledRow,
            { activeChannelId: targetChannelId }
          ),
        }));
        return;
      }

      if (outbox?.id) {
        setMessagesByChannel((prev) => ({
          ...prev,
          [targetChannelId]: attachOutboxMetadataToMessage(
            prev[targetChannelId] ?? [],
            {
              clientMessageId,
              outboxId: outbox.id,
              deliveryStatus: outbox.status,
              deliveryError: outbox.error,
            }
          ),
        }));
      }
    } catch (err) {
      setMessagesByChannel((prev) => ({
        ...prev,
        [targetChannelId]: markMessageDeliveryFailed(
          prev[targetChannelId] ?? [],
          {
            id: tempId,
            clientMessageId,
            errorMessage:
              err instanceof Error ? err.message : "Falha de rede ao enviar.",
          }
        ),
      }));
    }
  }

  async function handleRetryMessage(
    targetChannelId: string,
    failedMsg: InboxMessageRow
  ) {
    if (retryingIdsRef.current.has(failedMsg.id)) return;
    retryingIdsRef.current.add(failedMsg.id);
    try {
      setMessagesByChannel((prev) => ({
        ...prev,
        [targetChannelId]: (prev[targetChannelId] ?? []).filter(
          (m) => m.id !== failedMsg.id
        ),
      }));
      await handleSendMessage(
        targetChannelId,
        failedMsg.content,
        failedMsg.reply_to,
        failedMsg.attachments ?? []
      );
    } finally {
      retryingIdsRef.current.delete(failedMsg.id);
    }
  }

  async function handleDeleteMessage(msg: InboxMessageRow) {
    try {
      const res = await fetch("/api/outbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "delete",
          communityId: msg.community_id,
          channelId: msg.channel_id,
          messageId: msg.id,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao apagar mensagem.");

      toast({
        type: "success",
        title: "Solicitação enviada",
        description: "A mensagem será apagada na plataforma.",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Não foi possível apagar",
        description:
          err instanceof Error
            ? err.message
            : "Verifique as permissões do bot.",
      });
    }
  }

  function handleSelectChannel(channelId: string) {
    setMultichat((prev) => selectChannelForInbox(prev, channelId));
    setSelectedIdentity(null);
    setMobilePane("chat");
  }

  function handleOpenSideBySide(channelId: string) {
    const prevCount = multichatRef.current.layoutCount;
    const next = openChannelSideBySide(multichatRef.current, channelId);
    setMultichat(next);
    if (prevCount === 1 && next.layoutCount > 1) {
      setDetailsOpen(false);
    }
    setSelectedIdentity(null);
    setMobilePane("chat");
  }

  function handleCloseColumn(channelId: string) {
    setMultichat((prev) => closeChannelColumn(prev, channelId));
    setSelectedIdentity(null);
    setKeyboardChannelId((prev) => (prev === channelId ? null : prev));
  }

  function handleChangeLayoutCount(nextCount: MultichatLayoutCount) {
    setMultichat((prev) =>
      setMultichatLayoutMode(prev, nextCount, channels[0]?.id ?? null)
    );
    if (nextCount > 1) {
      setDetailsOpen(false);
    } else {
      setDetailsOpen(true);
    }
  }

  const isMultichat = multichat.layoutCount > 1;
  const slots = useMemo(
    () =>
      isMultichat
        ? Array.from({ length: multichat.layoutCount }, (_, idx) => {
            return multichat.openChannelIds[idx] ?? null;
          })
        : [multichat.activeChannelId],
    [isMultichat, multichat.activeChannelId, multichat.layoutCount, multichat.openChannelIds]
  );

  const layoutSwitcher = (
    <div
      role="group"
      aria-label="Modo de visualização multichat"
      className="hidden lg:inline-flex items-center gap-0.5 rounded-full border border-border-default bg-surface p-0.5"
    >
      <span
        className="flex h-6 w-6 items-center justify-center text-text-secondary"
        title="Conversas lado a lado"
      >
        <Columns2 className="h-3.5 w-3.5" />
      </span>
      {LAYOUT_OPTIONS.map((count) => {
        const active = multichat.layoutCount === count;
        return (
          <button
            key={count}
            type="button"
            onClick={() => handleChangeLayoutCount(count)}
            aria-pressed={active}
            title={
              count === 1
                ? "Uma conversa"
                : `${count} conversas lado a lado`
            }
            className={cn(
              "inbox-transition h-6 min-w-6 rounded-full px-2 text-xs font-medium transition-colors cursor-pointer",
              count === 4 && "hidden xl:inline-flex items-center justify-center",
              active
                ? "bg-accent text-text-on-dark"
                : "text-text-secondary hover:bg-secondary hover:text-text-primary"
            )}
          >
            {count}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Card principal ocupando 100% da largura e altura restante */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden rounded-3xl border border-border-default bg-primary">
        {/* Coluna 1: Lista de conversas */}
        <ConversationList
          communities={communities}
          channels={channels}
          selectedChannelId={multichat.activeChannelId}
          openChannelIds={multichat.openChannelIds}
          filter={filter}
          onFilterChange={setFilter}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSelectChannel={handleSelectChannel}
          onOpenSideBySide={handleOpenSideBySide}
          className={cn(
            isMultichat
              ? "w-full lg:w-[290px] xl:w-[320px] lg:shrink-0"
              : "w-full lg:w-[340px] lg:shrink-0",
            mobilePane !== "list" && "hidden lg:flex"
          )}
        />

        {/* Coluna 2: Área central (1 chat padrão ou grade multichat 2..4) */}
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col bg-surface",
            mobilePane !== "chat" && "hidden lg:flex"
          )}
        >
          {/* Barra superior discreta no modo Multichat (desktop) */}
          {isMultichat && (
            <div className="hidden lg:flex shrink-0 items-center justify-between gap-3 border-b border-border-default bg-primary px-4 py-2">
              <div className="flex min-w-0 items-center gap-2.5 text-xs text-text-secondary">
                <span className="font-medium text-text-primary">
                  Multichat
                </span>
                <span>
                  {multichat.openChannelIds.length}/{multichat.layoutCount} abertas
                </span>
                {realtimeSubscribed && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
                    <span className="h-1.5 w-1.5 rounded-full bg-success animate-pulse" />
                    Ao vivo
                  </span>
                )}
                {keyboardChannel && keyboardCommunity && (
                  <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-accent/35 bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent-soft-text">
                    <Keyboard className="h-3 w-3 shrink-0 text-accent" />
                    <span className="shrink-0">Teclado em:</span>
                    {keyboardCommunity.platform === "discord" ? (
                      <DiscordIcon className="h-3 w-3 shrink-0 text-discord" />
                    ) : (
                      <TelegramIcon className="h-3 w-3 shrink-0 text-telegram" />
                    )}
                    <span className="max-w-[180px] truncate font-semibold">
                      #{keyboardChannel.name}
                    </span>
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {layoutSwitcher}
                <HelpButton
                  tutorialId="inbox-workflow"
                  variant="icon"
                  label="Como usar a Inbox"
                />
                <IconButton
                  size="sm"
                  variant={detailsOpen ? "outline" : "secondary"}
                  label={detailsOpen ? "Fechar resumo" : "Abrir resumo"}
                  onClick={() => {
                    setDetailsOpen((prev) => !prev);
                    setDrawerOpen((prev) => !prev);
                  }}
                >
                  <PanelRight className="h-4 w-4" />
                </IconButton>
              </div>
            </div>
          )}

          {/* Abas rápidas no mobile quando houver 2+ conversas abertas */}
          {multichat.openChannelIds.length > 1 && (
            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-default bg-primary px-3 py-2 lg:hidden">
              {multichat.openChannelIds.map((chId) => {
                const ch = channelMap.get(chId);
                const comm = ch ? communityMap.get(ch.community_id) : undefined;
                if (!ch || !comm) return null;
                const active = chId === multichat.activeChannelId;

                return (
                  <div
                    key={chId}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 rounded-full border pl-2.5 pr-1 py-1 text-xs font-medium",
                      active
                        ? "border-accent/40 bg-accent-soft text-accent-soft-text"
                        : "border-border-default bg-surface text-text-secondary"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectChannel(chId)}
                      className="inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {comm.platform === "discord" ? (
                        <DiscordIcon className="h-3 w-3 text-discord" />
                      ) : (
                        <TelegramIcon className="h-3 w-3 text-telegram" />
                      )}
                      <span className="max-w-[110px] truncate">{ch.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCloseColumn(chId)}
                      aria-label={`Fechar ${ch.name}`}
                      className="rounded-full p-0.5 text-text-secondary hover:bg-secondary cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Trilha de colunas (1 em modo simples; 2..4 lado a lado no Multichat) */}
          <div
            className={cn(
              "flex min-h-0 flex-1",
              isMultichat && "overflow-x-auto inbox-scroll divide-x divide-border-default"
            )}
          >
            {slots.map((chId, slotIdx) => {
              if (!chId) {
                if (!isMultichat) {
                  return (
                    <ChatArea
                      key="empty-single"
                      selectedChannel={null}
                      selectedCommunity={null}
                      messages={[]}
                      loading={false}
                      loadingMore={false}
                      hasMore={false}
                      realtimeSubscribed={realtimeSubscribed}
                      detailsOpen={detailsOpen}
                      onToggleDetails={() => {
                        setDetailsOpen((prev) => !prev);
                        setDrawerOpen((prev) => !prev);
                      }}
                      onBackToList={() => setMobilePane("list")}
                      onOpenMobileDetails={() => {
                        setMobilePane("details");
                        setDrawerOpen(true);
                      }}
                      onLoadOlder={async () => 0}
                      onSelectAuthor={() => undefined}
                      onSendMessage={async () => undefined}
                      onRetryMessage={async () => undefined}
                      onDeleteMessage={async () => undefined}
                      layoutSwitcher={layoutSwitcher}
                    />
                  );
                }

                return (
                  <section
                    key={`empty-slot-${slotIdx}`}
                    className="hidden lg:flex min-w-[320px] flex-1 flex-col items-center justify-center bg-surface p-6 text-center"
                  >
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-border-default bg-primary text-text-secondary">
                      <Hash className="h-5 w-5" />
                    </div>
                    <p className="mt-3 text-sm font-medium text-text-primary">
                      Espaço livre #{slotIdx + 1}
                    </p>
                    <p className="mt-1 max-w-[230px] text-xs text-text-secondary">
                      Selecione uma conversa ou clique em &ldquo;Abrir ao lado&rdquo; na lista à esquerda.
                    </p>
                  </section>
                );
              }

              const ch = channelMap.get(chId) ?? null;
              const comm = ch ? communityMap.get(ch.community_id) ?? null : null;
              const isFocused = multichat.activeChannelId === chId;

              return (
                <ChatArea
                  key={chId}
                  selectedChannel={ch}
                  selectedCommunity={comm}
                  messages={messagesByChannel[chId] ?? []}
                  loading={Boolean(loadingByChannel[chId])}
                  loadingMore={Boolean(loadingMoreByChannel[chId])}
                  hasMore={Boolean(hasMoreByChannel[chId])}
                  realtimeSubscribed={realtimeSubscribed}
                  detailsOpen={detailsOpen}
                  isMultichat={isMultichat}
                  isActiveColumn={isFocused}
                  onFocusColumn={() => {
                    if (multichatRef.current.activeChannelId !== chId) {
                      setMultichat((prev) => ({
                        ...prev,
                        activeChannelId: chId,
                      }));
                      setSelectedIdentity(null);
                    }
                  }}
                  onCloseColumn={
                    isMultichat ? () => handleCloseColumn(chId) : undefined
                  }
                  draftText={draftsByChannel[chId] ?? ""}
                  onDraftTextChange={(nextText) =>
                    setDraftsByChannel((prev) =>
                      prev[chId] === nextText
                        ? prev
                        : { ...prev, [chId]: nextText }
                    )
                  }
                  onComposerFocusChange={(focused) =>
                    setKeyboardChannelId((prev) =>
                      focused ? chId : prev === chId ? null : prev
                    )
                  }
                  layoutSwitcher={!isMultichat ? layoutSwitcher : undefined}
                  onToggleDetails={() => {
                    setDetailsOpen((prev) => !prev);
                    setDrawerOpen((prev) => !prev);
                  }}
                  onBackToList={() => setMobilePane("list")}
                  onOpenMobileDetails={() => {
                    setMobilePane("details");
                    setDrawerOpen(true);
                  }}
                  onLoadOlder={() => loadOlderMessagesForChannel(chId)}
                  onSelectAuthor={(identity) => {
                    setMultichat((prev) => ({ ...prev, activeChannelId: chId }));
                    setSelectedIdentity(identity);
                    setDetailsOpen(true);
                    setDrawerOpen(true);
                  }}
                  onSendMessage={(content, replyToId, attachments) =>
                    handleSendMessage(chId, content, replyToId, attachments)
                  }
                  onRetryMessage={(failedMsg) =>
                    handleRetryMessage(chId, failedMsg)
                  }
                  onDeleteMessage={handleDeleteMessage}
                  className={cn(
                    isMultichat
                      ? cn(
                          "min-w-[320px] flex-1",
                          !isFocused && "hidden lg:flex"
                        )
                      : "flex-1"
                  )}
                />
              );
            })}
          </div>
        </div>

        {/* Coluna 3 (xl+): Painel de detalhes fixo 320px (recolhido por padrão ao entrar no Multichat, reabrível) */}
        {detailsOpen && (
          <DetailsPanel
            selectedChannel={selectedChannel}
            selectedCommunity={selectedCommunity}
            communityStats={selectedStats}
            selectedIdentity={selectedIdentity}
            onClearMember={() => setSelectedIdentity(null)}
            className="hidden xl:flex xl:w-[320px] xl:shrink-0"
          />
        )}

        {/* Drawer lateral (< xl) e 3ª camada no mobile */}
        {(drawerOpen || mobilePane === "details") && (
          <div className="fixed inset-0 z-40 flex justify-end xl:hidden">
            <div
              className="fixed inset-0 bg-overlay"
              onClick={() => {
                setDrawerOpen(false);
                if (mobilePane === "details") setMobilePane("chat");
              }}
              aria-hidden="true"
            />
            <DetailsPanel
              selectedChannel={selectedChannel}
              selectedCommunity={selectedCommunity}
              communityStats={selectedStats}
              selectedIdentity={selectedIdentity}
              onClearMember={() => setSelectedIdentity(null)}
              onCloseDrawer={() => {
                setDrawerOpen(false);
                if (mobilePane === "details") setMobilePane("chat");
              }}
              className="relative z-10 w-full max-w-[340px]"
            />
          </div>
        )}
      </div>
    </div>
  );
}
