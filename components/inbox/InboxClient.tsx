"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Channel,
  Community,
  MessageAttachment,
  OutboxItem,
} from "@/lib/types/database";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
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
import "@/components/inbox/inbox.css";

const PAGE_SIZE = 50;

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
  communities: Community[];
  initialChannels: InboxChannelListItem[];
  communityStats: CommunitySummaryStats[];
}

export function InboxClient({
  userId,
  communities: initialCommunities,
  initialChannels,
  communityStats,
}: InboxClientProps) {
  const { toast } = useToast();
  const supabase = useMemo(() => createClient(), []);

  const [communities, setCommunities] =
    useState<Community[]>(initialCommunities);
  const [channels, setChannels] =
    useState<InboxChannelListItem[]>(initialChannels);
  const [filter, setFilter] = useState<ChannelFilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(
    initialChannels[0]?.id ?? null
  );

  // Mobile em camadas: "list" -> "chat" -> "details"
  const [mobilePane, setMobilePane] = useState<"list" | "chat" | "details">(
    "list"
  );
  // Abaixo de xl, o painel direito vira drawer; no xl+, começa aberto
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [messages, setMessages] = useState<InboxMessageRow[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [realtimeSubscribed, setRealtimeSubscribed] = useState(false);

  const [selectedIdentity, setSelectedIdentity] =
    useState<InboxIdentitySummary | null>(null);

  const selectedChannelIdRef = useRef<string | null>(selectedChannelId);
  selectedChannelIdRef.current = selectedChannelId;
  const channelsRef = useRef<InboxChannelListItem[]>(channels);
  channelsRef.current = channels;
  const channelFetchSeqRef = useRef(0);
  const channelFetchAbortRef = useRef<AbortController | null>(null);
  const syncInFlightRef = useRef(false);
  const syncPendingRef = useRef(false);
  const syncAbortRef = useRef<AbortController | null>(null);
  const syncNowRef = useRef<(() => Promise<void>) | null>(null);
  const retryingIdsRef = useRef(new Set<string>());

  useEffect(() => {
    setCommunities(initialCommunities);
  }, [initialCommunities]);

  useEffect(() => {
    setChannels((prev) =>
      mergeInboxChannels(prev, initialChannels, selectedChannelIdRef.current)
    );
    setSelectedChannelId((cur) => cur ?? initialChannels[0]?.id ?? null);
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

  const statsMap = useMemo(() => {
    const map = new Map<string, CommunitySummaryStats>();
    communityStats.forEach((s) => map.set(s.communityId, s));
    return map;
  }, [communityStats]);

  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) ?? null,
    [channels, selectedChannelId]
  );

  const selectedCommunity = selectedChannel
    ? communityMap.get(selectedChannel.community_id) ?? null
    : null;

  const selectedStats = selectedCommunity
    ? statsMap.get(selectedCommunity.id) ?? null
    : null;

  const markChannelAsRead = useCallback(
    async (channelId: string) => {
      setChannels((prev) =>
        prev.map((ch) =>
          ch.id === channelId ? { ...ch, unreadCount: 0 } : ch
        )
      );

      try {
        await supabase.from("channel_reads").upsert(
          {
            user_id: userId,
            channel_id: channelId,
            last_read_at: new Date().toISOString(),
          },
          { onConflict: "user_id,channel_id" }
        );
      } catch {
        // Fallback silencioso caso a migration 0005 ainda não tenha sido aplicada
      }
    },
    [supabase, userId]
  );

  const fetchInitialMessages = useCallback(
    async (channelId: string) => {
      channelFetchAbortRef.current?.abort();
      const controller = new AbortController();
      channelFetchAbortRef.current = controller;
      const seq = ++channelFetchSeqRef.current;

      setLoadingMessages(true);
      setSelectedIdentity(null);
      try {
        const res = await fetch(
          `/api/inbox/messages?channelId=${encodeURIComponent(channelId)}&limit=${PAGE_SIZE}&syncSidebar=1`,
          { cache: "no-store", signal: controller.signal }
        );
        const data = (await res.json()) as {
          messages?: InboxMessageRow[];
          hasMore?: boolean;
          channels?: InboxChannelListItem[];
          channelDeleted?: boolean;
          error?: string;
        };

        if (!res.ok) throw new Error(data.error || "Falha ao carregar");
        if (
          controller.signal.aborted ||
          channelFetchSeqRef.current !== seq ||
          selectedChannelIdRef.current !== channelId
        ) {
          return;
        }

        if (Array.isArray(data.channels)) {
          setChannels((prev) =>
            mergeInboxChannels(prev, data.channels!, selectedChannelIdRef.current)
          );
        }

        if (data.channelDeleted) {
          setMessages([]);
          setHasMore(false);
          setSelectedChannelId(data.channels?.[0]?.id ?? null);
          return;
        }

        setMessages((prev) =>
          reconcileMessageBatch(prev, data.messages ?? [], {
            activeChannelId: channelId,
            replaceSnapshot: true,
          })
        );
        setHasMore(Boolean(data.hasMore));
        void markChannelAsRead(channelId);
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        toast({
          type: "error",
          title: "Erro ao carregar mensagens",
          description: "Verifique sua conexão e tente novamente.",
        });
      } finally {
        if (channelFetchSeqRef.current === seq) {
          setLoadingMessages(false);
        }
      }
    },
    [markChannelAsRead, toast]
  );

  const loadOlderMessages = useCallback(async (): Promise<number> => {
    if (!selectedChannelId || messages.length === 0 || loadingMore) return 0;
    const targetChannelId = selectedChannelId;
    const oldest = messages.find(
      (m) => !m.id.startsWith("optimistic-") && !m.id.startsWith("outbox-")
    );
    if (!oldest) return 0;

    setLoadingMore(true);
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
      if (selectedChannelIdRef.current !== targetChannelId) return 0;

      const olderAsc = data.messages ?? [];
      setHasMore(Boolean(data.hasMore));

      if (olderAsc.length > 0) {
        setMessages((prev) =>
          reconcileMessageBatch(prev, olderAsc, {
            activeChannelId: targetChannelId,
            maxMessages: null,
          })
        );
      }

      return olderAsc.length;
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, messages, selectedChannelId]);

  useEffect(() => {
    if (!selectedChannelId) {
      channelFetchAbortRef.current?.abort();
      setMessages([]);
      setHasMore(false);
      return;
    }
    void fetchInitialMessages(selectedChannelId);
    return () => {
      channelFetchAbortRef.current?.abort();
    };
  }, [selectedChannelId, fetchInitialMessages]);

  // Realtime do canal aberto (messages + outbox)
  useEffect(() => {
    if (!selectedChannelId) {
      setRealtimeSubscribed(false);
      return;
    }

    let cancelled = false;
    setRealtimeSubscribed(false);

    const sub = supabase
      .channel(`inbox-active-${selectedChannelId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "messages",
          filter: `channel_id=eq.${selectedChannelId}`,
        },
        async (payload) => {
          if (cancelled || selectedChannelIdRef.current !== selectedChannelId) {
            return;
          }

          if (payload.eventType === "DELETE") {
            const deletedId = (payload.old as { id?: string } | null)?.id;
            if (!deletedId) return;
            setMessages((prev) => prev.filter((m) => m.id !== deletedId));
            return;
          }

          const raw = payload.new as Partial<InboxMessageRow> & { id?: string };
          if (!raw?.id) return;

          let hydrated: InboxMessageRow;
          if (raw.identity_id) {
            const { data: fullRow } = await supabase
              .from("messages")
              .select(MESSAGE_SELECT)
              .eq("id", raw.id)
              .maybeSingle();

            if (cancelled || selectedChannelIdRef.current !== selectedChannelId) {
              return;
            }
            if (fullRow) {
              hydrated = fullRow as unknown as InboxMessageRow;
            } else {
              hydrated = {
                ...(raw as InboxMessageRow),
                attachments: Array.isArray(raw.attachments)
                  ? raw.attachments
                  : [],
                identities: null,
              };
            }
          } else {
            hydrated = {
              ...(raw as InboxMessageRow),
              attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
              identities: null,
            };
          }

          setMessages((prev) =>
            reconcileSingleMessage(
              prev,
              {
                ...hydrated,
                deliveryStatus:
                  hydrated.direction === "out" ? "sent" : undefined,
              },
              { activeChannelId: selectedChannelId }
            )
          );

          if (hydrated.direction === "in") {
            void markChannelAsRead(selectedChannelId);
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "outbox",
          filter: `channel_id=eq.${selectedChannelId}`,
        },
        (payload) => {
          if (cancelled || selectedChannelIdRef.current !== selectedChannelId) {
            return;
          }
          const item = payload.new as OutboxItem;
          if (item.kind !== "send") return;

          const pl = (item.payload ?? {}) as Record<string, unknown>;
          const clientMessageId =
            typeof pl.client_message_id === "string"
              ? pl.client_message_id
              : undefined;
          const savedMessageId =
            typeof pl.saved_message_id === "string"
              ? pl.saved_message_id
              : undefined;

          setMessages((prev) =>
            attachOutboxMetadataToMessage(prev, {
              outboxId: item.id,
              clientMessageId,
              savedMessageId,
              deliveryStatus: item.status,
              deliveryError: item.error,
            })
          );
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
  }, [markChannelAsRead, selectedChannelId, supabase]);

  // Realtime leve para atualizar prévias, contadores de não lidas, canais e status dos bots na lista
  useEffect(() => {
    const commIds = commIdsKey ? commIdsKey.split(",") : [];
    if (commIds.length === 0) return;

    const listSub = supabase
      .channel(`inbox-list-updates-${commIdsKey.slice(0, 24)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        async (payload) => {
          const row = payload.new as {
            channel_id: string;
            community_id: string;
            content: string;
            attachments?: Array<{ name?: string }> | null;
            direction: "in" | "out";
            created_at: string;
            identity_id: string | null;
          };

          if (!commIds.includes(row.community_id)) return;

          if (!channelsRef.current.some((ch) => ch.id === row.channel_id)) {
            void syncNowRef.current?.();
            return;
          }

          let authorLabel = row.direction === "out" ? "Você" : "Membro";
          if (row.direction === "in" && row.identity_id) {
            const { data: idRow } = await supabase
              .from("identities")
              .select("username, people(display_name)")
              .eq("id", row.identity_id)
              .maybeSingle();

            const peopleObj = idRow?.people as
              | { display_name?: string }
              | Array<{ display_name?: string }>
              | null
              | undefined;
            const pName = Array.isArray(peopleObj)
              ? peopleObj[0]?.display_name
              : peopleObj?.display_name;
            authorLabel = pName || idRow?.username || "Membro";
          }

          const preview =
            row.content ||
            (Array.isArray(row.attachments) && row.attachments.length > 0
              ? `📎 ${row.attachments[0]?.name || "Anexo"}`
              : "");

          setChannels((prev) =>
            sortInboxChannels(
              prev.map((ch) => {
                if (ch.id !== row.channel_id) return ch;
                const isOpen = ch.id === selectedChannelIdRef.current;
                return {
                  ...ch,
                  lastMessageAuthor: authorLabel,
                  lastMessagePreview: preview,
                  lastActivityAt: row.created_at,
                  unreadCount:
                    !isOpen && row.direction === "in"
                      ? ch.unreadCount + 1
                      : ch.unreadCount,
                };
              })
            )
          );
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages" },
        (payload) => {
          const row = payload.new as { community_id?: string };
          if (row?.community_id && commIds.includes(row.community_id)) {
            void syncNowRef.current?.();
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "messages" },
        () => {
          void syncNowRef.current?.();
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "communities" },
        (payload) => {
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
          setSelectedChannelId((cur) => cur ?? inserted.id);
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "channels" },
        (payload) => {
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
          const deletedId = (payload.old as { id?: string } | null)?.id;
          if (!deletedId) return;
          setChannels((prev) => prev.filter((ch) => ch.id !== deletedId));
          setSelectedChannelId((cur) => (cur === deletedId ? null : cur));
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(listSub);
    };
  }, [commIdsKey, supabase]);

  // Sincronização unificada e adaptativa (sidebar + canal aberto + reconciliação)
  const syncNow = useCallback(
    async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      if (syncInFlightRef.current) {
        syncPendingRef.current = true;
        return;
      }

      syncInFlightRef.current = true;
      const targetChannelId = selectedChannelIdRef.current;
      const controller = new AbortController();
      syncAbortRef.current = controller;

      try {
        const qs = new URLSearchParams({ syncSidebar: "1" });
        if (targetChannelId) {
          qs.set("channelId", targetChannelId);
          qs.set("limit", String(PAGE_SIZE));
        }

        const res = await fetch(`/api/inbox/messages?${qs.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok || controller.signal.aborted) {
          return;
        }

        const data = (await res.json()) as {
          messages?: InboxMessageRow[];
          channels?: InboxChannelListItem[];
          channelDeleted?: boolean;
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
            mergeInboxChannels(prev, serverChannels, selectedChannelIdRef.current)
          );
          if (!selectedChannelIdRef.current && serverChannels.length > 0) {
            setSelectedChannelId(serverChannels[0].id);
          }
        } else if (data.channelSummaries && data.channelSummaries.length > 0) {
          const summaryById = new Map(
            data.channelSummaries.map((s) => [s.id, s])
          );
          setChannels((prev) =>
            sortInboxChannels(
              prev.map((ch) => {
                const s = summaryById.get(ch.id);
                if (!s) return ch;
                if (
                  ch.lastActivityAt === s.lastActivityAt &&
                  ch.lastMessagePreview === s.lastMessagePreview &&
                  ch.unreadCount === s.unreadCount
                ) {
                  return ch;
                }
                return {
                  ...ch,
                  lastMessageAuthor: s.lastMessageAuthor ?? ch.lastMessageAuthor,
                  lastMessagePreview:
                    s.lastMessagePreview ?? ch.lastMessagePreview,
                  lastActivityAt: s.lastActivityAt ?? ch.lastActivityAt,
                  unreadCount:
                    ch.id === selectedChannelIdRef.current ? 0 : s.unreadCount,
                };
              })
            )
          );
        }

        if (data.channelDeleted && selectedChannelIdRef.current === targetChannelId) {
          setMessages([]);
          setHasMore(false);
          setSelectedChannelId(data.channels?.[0]?.id ?? null);
          return;
        }

        if (
          targetChannelId &&
          selectedChannelIdRef.current === targetChannelId &&
          Array.isArray(data.messages)
        ) {
          const incoming = data.messages;
          let gotNewInbound = false;

          setMessages((prev) => {
            const prevIds = new Set(prev.map((m) => m.id));
            for (const m of incoming) {
              if (!prevIds.has(m.id) && m.direction === "in") {
                gotNewInbound = true;
              }
            }
            return reconcileMessageBatch(prev, incoming, {
              activeChannelId: targetChannelId,
              replaceSnapshot: false,
              pruneOrphanOutbox: true,
            });
          });

          if (gotNewInbound) {
            void markChannelAsRead(targetChannelId);
          }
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
    },
    [markChannelAsRead]
  );

  syncNowRef.current = syncNow;

  // Ciclo adaptativo + retomada automática ao voltar para a aba, foco ou reconexão de rede
  useEffect(() => {
    const intervalMs = realtimeSubscribed ? 12_000 : 3_500;

    if (!selectedChannelIdRef.current) {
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
  }, [realtimeSubscribed, syncNow]);

  async function handleSendMessage(
    content: string,
    replyToId: string | null,
    attachments: MessageAttachment[] = []
  ) {
    if (!selectedChannel || !selectedCommunity) return;

    const targetChannelId = selectedChannel.id;
    const targetCommunityId = selectedCommunity.id;
    const clientMessageId = createClientMessageId();
    const tempId = `optimistic-${clientMessageId}`;

    const optimisticMsg: InboxMessageRow = {
      id: tempId,
      clientMessageId,
      community_id: targetCommunityId,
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

    setMessages((prev) =>
      reconcileSingleMessage(prev, optimisticMsg, {
        activeChannelId: selectedChannelIdRef.current,
      })
    );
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
          communityId: targetCommunityId,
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
        setMessages((prev) =>
          markMessageDeliveryFailed(prev, {
            id: tempId,
            clientMessageId,
            outboxId: data.outbox?.id,
            errorMessage: data.error || "Não foi possível enviar a mensagem.",
          })
        );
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
        setMessages((prev) =>
          reconcileSingleMessage(prev, reconciledRow, {
            activeChannelId: selectedChannelIdRef.current,
          })
        );
        return;
      }

      if (outbox?.id) {
        setMessages((prev) =>
          attachOutboxMetadataToMessage(prev, {
            clientMessageId,
            outboxId: outbox.id,
            deliveryStatus: outbox.status,
            deliveryError: outbox.error,
          })
        );
      }
    } catch (err) {
      setMessages((prev) =>
        markMessageDeliveryFailed(prev, {
          id: tempId,
          clientMessageId,
          errorMessage:
            err instanceof Error
              ? err.message
              : "Falha de rede ao enviar.",
        })
      );
    }
  }

  async function handleRetryMessage(failedMsg: InboxMessageRow) {
    if (retryingIdsRef.current.has(failedMsg.id)) return;
    retryingIdsRef.current.add(failedMsg.id);
    try {
      setMessages((prev) => prev.filter((m) => m.id !== failedMsg.id));
      await handleSendMessage(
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
    setSelectedChannelId(channelId);
    setMobilePane("chat");
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Card principal ocupando 100% da largura e altura restante */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden rounded-3xl border border-border-default bg-primary">
        {/* Coluna 1: Lista de conversas (340px no desktop) */}
        <ConversationList
          communities={communities}
          channels={channels}
          selectedChannelId={selectedChannelId}
          filter={filter}
          onFilterChange={setFilter}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSelectChannel={handleSelectChannel}
          className={cn(
            "w-full lg:w-[340px] lg:shrink-0",
            mobilePane !== "list" && "hidden lg:flex"
          )}
        />

        {/* Coluna 2: Área do chat flexível */}
        <ChatArea
          selectedChannel={selectedChannel}
          selectedCommunity={selectedCommunity}
          messages={messages}
          loading={loadingMessages}
          loadingMore={loadingMore}
          hasMore={hasMore}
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
          onLoadOlder={loadOlderMessages}
          onSelectAuthor={(identity) => {
            setSelectedIdentity(identity);
            setDetailsOpen(true);
            setDrawerOpen(true);
          }}
          onSendMessage={handleSendMessage}
          onRetryMessage={handleRetryMessage}
          onDeleteMessage={handleDeleteMessage}
          className={cn(mobilePane !== "chat" && "hidden lg:flex")}
        />

        {/* Coluna 3 (xl+): Painel de detalhes fixo 320px */}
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
