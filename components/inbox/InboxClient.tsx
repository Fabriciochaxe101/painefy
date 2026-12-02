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
  direction,
  reply_to,
  created_at,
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
      setLoadingMessages(true);
      setSelectedIdentity(null);
      try {
        const res = await fetch(
          `/api/inbox/messages?channelId=${encodeURIComponent(channelId)}&limit=${PAGE_SIZE}`,
          { cache: "no-store" }
        );
        const data = (await res.json()) as {
          messages?: InboxMessageRow[];
          hasMore?: boolean;
          error?: string;
        };

        if (!res.ok) throw new Error(data.error || "Falha ao carregar");

        setMessages(data.messages ?? []);
        setHasMore(Boolean(data.hasMore));
        void markChannelAsRead(channelId);
      } catch {
        toast({
          type: "error",
          title: "Erro ao carregar mensagens",
          description: "Verifique sua conexão e tente novamente.",
        });
      } finally {
        setLoadingMessages(false);
      }
    },
    [markChannelAsRead, toast]
  );

  const loadOlderMessages = useCallback(async (): Promise<number> => {
    if (!selectedChannelId || messages.length === 0 || loadingMore) return 0;
    const oldest = messages.find(
      (m) => !m.id.startsWith("optimistic-") && !m.id.startsWith("outbox-")
    );
    if (!oldest) return 0;

    setLoadingMore(true);
    try {
      const res = await fetch(
        `/api/inbox/messages?channelId=${encodeURIComponent(selectedChannelId)}&before=${encodeURIComponent(oldest.created_at)}&limit=${PAGE_SIZE}`,
        { cache: "no-store" }
      );
      const data = (await res.json()) as {
        messages?: InboxMessageRow[];
        hasMore?: boolean;
      };
      if (!res.ok) throw new Error("Falha ao carregar mensagens anteriores");

      const olderAsc = data.messages ?? [];
      setHasMore(Boolean(data.hasMore));

      if (olderAsc.length > 0) {
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const uniqueOlder = olderAsc.filter((m) => !existingIds.has(m.id));
          return [...uniqueOlder, ...prev];
        });
      }

      return olderAsc.length;
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, messages, selectedChannelId]);

  useEffect(() => {
    if (!selectedChannelId) {
      setMessages([]);
      setHasMore(false);
      return;
    }
    void fetchInitialMessages(selectedChannelId);
  }, [selectedChannelId, fetchInitialMessages]);

  // Realtime do canal aberto (messages + outbox)
  useEffect(() => {
    if (!selectedChannelId) {
      setRealtimeSubscribed(false);
      return;
    }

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
          if (payload.eventType === "DELETE") return;
          const rowId = (payload.new as { id?: string }).id;
          if (!rowId) return;

          const { data: fullRow } = await supabase
            .from("messages")
            .select(MESSAGE_SELECT)
            .eq("id", rowId)
            .maybeSingle();

          if (!fullRow) return;
          const hydrated = fullRow as unknown as InboxMessageRow;

          setMessages((prev) => {
            const existingIdx = prev.findIndex((m) => m.id === hydrated.id);
            if (existingIdx >= 0) {
              const copy = [...prev];
              copy[existingIdx] = {
                ...hydrated,
                deliveryStatus:
                  hydrated.direction === "out" ? "sent" : undefined,
              };
              return copy;
            }

            // Reconcilia item otimista correspondente em mensagens 'out'
            if (hydrated.direction === "out") {
              const optIdx = prev.findIndex((m) => {
                if (!m.id.startsWith("optimistic-")) return false;
                if (m.content.trim() !== hydrated.content.trim()) return false;
                if (m.content.trim().length > 0) return true;
                return (
                  (m.attachments?.length ?? 0) ===
                  (hydrated.attachments?.length ?? 0)
                );
              });
              if (optIdx >= 0) {
                const copy = [...prev];
                copy[optIdx] = { ...hydrated, deliveryStatus: "sent" };
                return copy;
              }
            }

            return [
              ...prev,
              {
                ...hydrated,
                deliveryStatus:
                  hydrated.direction === "out" ? "sent" : undefined,
              },
            ];
          });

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
          const item = payload.new as OutboxItem;
          if (item.kind !== "send") return;

          setMessages((prev) =>
            prev.map((m) =>
              m.outboxId === item.id
                ? {
                    ...m,
                    deliveryStatus: item.status,
                    deliveryError: item.error,
                  }
                : m
            )
          );
        }
      )
      .subscribe((status) => {
        setRealtimeSubscribed(status === "SUBSCRIBED");
      });

    return () => {
      setRealtimeSubscribed(false);
      void supabase.removeChannel(sub);
    };
  }, [markChannelAsRead, selectedChannelId, supabase]);

  // Realtime leve para atualizar prévias, contadores de não lidas e status dos bots na lista
  useEffect(() => {
    const commIds = commIdsKey ? commIdsKey.split(",") : [];
    if (commIds.length === 0) return;

    const listSub = supabase
      .channel("inbox-list-updates")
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
          );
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
            return [
              {
                ...inserted,
                lastMessageAuthor: null,
                lastMessagePreview: null,
                lastActivityAt: new Date().toISOString(),
                unreadCount: 0,
              },
              ...prev,
            ];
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
            prev.map((ch) =>
              ch.id === updated.id ? { ...ch, ...updated } : ch
            )
          );
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(listSub);
    };
  }, [commIdsKey, supabase]);

  // Quando ainda não existe nenhuma conversa carregada (ex.: bot Telegram recém-conectado),
  // verifica periodicamente a chegada do primeiro canal/mensagem mesmo sem Realtime ativo.
  useEffect(() => {
    if (channels.length > 0) return;
    const commIds = commIdsKey ? commIdsKey.split(",") : [];
    if (commIds.length === 0) return;

    let active = true;
    const pollFirstChannels = async () => {
      if (!active || document.visibilityState === "hidden") return;
      const { data: freshChannels } = await supabase
        .from("channels")
        .select("*")
        .in("community_id", commIds)
        .order("name", { ascending: true });

      if (!active || !freshChannels || freshChannels.length === 0) return;
      const mapped: InboxChannelListItem[] = (freshChannels as Channel[]).map(
        (ch) => ({
          ...ch,
          lastMessageAuthor: null,
          lastMessagePreview: null,
          lastActivityAt: new Date().toISOString(),
          unreadCount: 0,
        })
      );
      setChannels((prev) => (prev.length === 0 ? mapped : prev));
      setSelectedChannelId((cur) => cur ?? mapped[0]?.id ?? null);
    };

    const timer = setInterval(() => {
      void pollFirstChannels();
    }, 4_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [channels.length, commIdsKey, supabase]);

  // Fallback automático de sincronização via API caso o WebSocket Realtime não esteja ativo ou perca eventos
  useEffect(() => {
    if (!selectedChannelId) return;

    const intervalMs = realtimeSubscribed ? 12_000 : 3_000;
    let active = true;

    const syncNow = async () => {
      if (!active || document.visibilityState === "hidden") return;
      const targetChannelId = selectedChannelIdRef.current;
      if (!targetChannelId) return;

      try {
        const res = await fetch(
          `/api/inbox/messages?channelId=${encodeURIComponent(targetChannelId)}&limit=${PAGE_SIZE}&syncSidebar=1`,
          { cache: "no-store" }
        );
        if (!res.ok || !active || selectedChannelIdRef.current !== targetChannelId) {
          return;
        }
        const data = (await res.json()) as {
          messages?: InboxMessageRow[];
          channelSummaries?: Array<{
            id: string;
            lastMessageAuthor: string | null;
            lastMessagePreview: string | null;
            lastActivityAt: string | null;
            unreadCount: number;
          }>;
        };

        const incoming = data.messages ?? [];
        let gotNewInbound = false;

        setMessages((prev) => {
          const incomingById = new Map(incoming.map((m) => [m.id, m]));
          const prevIds = new Set(prev.map((m) => m.id));

          for (const m of incoming) {
            if (!prevIds.has(m.id) && m.direction === "in") {
              gotNewInbound = true;
            }
          }

          // Atualiza existentes, mantém histórico mais antigo e itens otimistas locais não reconciliados
          const reconciledIds = new Set<string>();
          const updatedPrev = prev
            .map((m) => {
              const fresh = incomingById.get(m.id);
              if (fresh) {
                return {
                  ...fresh,
                  deliveryStatus:
                    fresh.deliveryStatus ??
                    (fresh.direction === "out" ? ("sent" as const) : undefined),
                };
              }
              if (m.id.startsWith("optimistic-")) {
                const match = incoming.find(
                  (f) =>
                    f.direction === "out" &&
                    f.content.trim() === m.content.trim() &&
                    Math.abs(
                      new Date(f.created_at).getTime() -
                        new Date(m.created_at).getTime()
                    ) < 30_000
                );
                if (match && !prevIds.has(match.id)) {
                  reconciledIds.add(match.id);
                  return { ...match, deliveryStatus: "sent" as const };
                }
              }
              return m;
            })
            .filter((m) => {
              if (!m.id.startsWith("outbox-")) return true;
              return incomingById.has(m.id);
            });

          const existingAfterMap = new Set(updatedPrev.map((m) => m.id));
          const optimisticOutboxIds = new Set(
            updatedPrev
              .filter((m) => m.id.startsWith("optimistic-") && m.outboxId)
              .map((m) => m.outboxId as string)
          );
          const brandNew = incoming.filter((m) => {
            if (existingAfterMap.has(m.id) || reconciledIds.has(m.id)) {
              return false;
            }
            if (m.id.startsWith("outbox-")) {
              if (m.outboxId && optimisticOutboxIds.has(m.outboxId)) {
                return false;
              }
              const hasMatchingOptimistic = updatedPrev.some(
                (opt) =>
                  opt.id.startsWith("optimistic-") &&
                  opt.content.trim() === m.content.trim() &&
                  Math.abs(
                    new Date(opt.created_at).getTime() -
                      new Date(m.created_at).getTime()
                  ) < 15_000
              );
              if (hasMatchingOptimistic) return false;
            }
            return true;
          });

          if (brandNew.length === 0 && updatedPrev.length === prev.length) {
            const changed = updatedPrev.some((m, i) => m !== prev[i]);
            if (!changed) return prev;
          }

          return [...updatedPrev, ...brandNew].sort(
            (a, b) =>
              new Date(a.created_at).getTime() -
              new Date(b.created_at).getTime()
          );
        });

        if (gotNewInbound) {
          void markChannelAsRead(targetChannelId);
        }

        if (data.channelSummaries && data.channelSummaries.length > 0) {
          const summaryById = new Map(
            data.channelSummaries.map((s) => [s.id, s])
          );
          setChannels((prev) =>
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
                unreadCount: s.unreadCount,
              };
            })
          );
        }
      } catch {
        // Silencioso em erro transitório de polling
      }
    };

    const timer = window.setInterval(() => {
      void syncNow();
    }, intervalMs);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [markChannelAsRead, realtimeSubscribed, selectedChannelId]);

  async function handleSendMessage(
    content: string,
    replyToId: string | null,
    attachments: MessageAttachment[] = []
  ) {
    if (!selectedChannel || !selectedCommunity) return;

    const tempId = `optimistic-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    const optimisticMsg: InboxMessageRow = {
      id: tempId,
      community_id: selectedCommunity.id,
      channel_id: selectedChannel.id,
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

    setMessages((prev) => [...prev, optimisticMsg]);
    setChannels((prev) =>
      prev.map((ch) =>
        ch.id === selectedChannel.id
          ? {
              ...ch,
              lastMessageAuthor: "Você",
              lastMessagePreview: previewLabel,
              lastActivityAt: optimisticMsg.created_at,
            }
          : ch
      )
    );

    try {
      const res = await fetch("/api/outbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "send",
          communityId: selectedCommunity.id,
          channelId: selectedChannel.id,
          content,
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
          prev.map((m) =>
            m.id === tempId
              ? {
                  ...m,
                  outboxId: data.outbox?.id,
                  deliveryStatus: "failed",
                  deliveryError:
                    data.error || "Não foi possível enviar a mensagem.",
                }
              : m
          )
        );
        return;
      }

      const outbox = data.outbox;
      const savedMsg = data.message;
      setMessages((prev) => {
        if (savedMsg) {
          const alreadyFromRealtime = prev.some((m) => m.id === savedMsg.id);
          if (alreadyFromRealtime) {
            return prev.filter((m) => m.id !== tempId);
          }
          return prev.map((m) =>
            m.id === tempId
              ? {
                  ...savedMsg,
                  outboxId: outbox?.id,
                  deliveryStatus: "sent",
                  deliveryError: null,
                }
              : m
          );
        }

        return prev.map((m) =>
          m.id === tempId
            ? {
                ...m,
                outboxId: outbox?.id,
                deliveryStatus: outbox?.status ?? "sent",
                deliveryError: outbox?.error ?? null,
              }
            : m
        );
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId
            ? {
                ...m,
                deliveryStatus: "failed",
                deliveryError:
                  err instanceof Error
                    ? err.message
                    : "Falha de rede ao enviar.",
              }
            : m
        )
      );
    }
  }

  async function handleRetryMessage(failedMsg: InboxMessageRow) {
    setMessages((prev) => prev.filter((m) => m.id !== failedMsg.id));
    await handleSendMessage(
      failedMsg.content,
      failedMsg.reply_to,
      failedMsg.attachments ?? []
    );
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
