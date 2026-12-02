"use client";

import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  Hash,
  Search,
} from "lucide-react";
import type { Platform } from "@/lib/config";
import { ROUTES } from "@/lib/routes";
import type { Community } from "@/lib/types/database";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { DiscordIcon, TelegramIcon } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import type { InboxChannelListItem } from "@/components/inbox/types";
import { formatRelativeTime } from "@/components/inbox/utils";

export type ChannelFilterTab = "all" | "unread" | Platform;

interface ConversationListProps {
  communities: Community[];
  channels: InboxChannelListItem[];
  selectedChannelId: string | null;
  openChannelIds?: string[];
  filter: ChannelFilterTab;
  onFilterChange: (filter: ChannelFilterTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectChannel: (channelId: string) => void;
  onOpenSideBySide?: (channelId: string) => void;
  className?: string;
}

export function ConversationList({
  communities,
  channels,
  selectedChannelId,
  openChannelIds,
  filter,
  onFilterChange,
  searchQuery,
  onSearchChange,
  onSelectChannel,
  onOpenSideBySide,
  className,
}: ConversationListProps) {
  const openSet = useMemo(
    () => new Set(openChannelIds ?? (selectedChannelId ? [selectedChannelId] : [])),
    [openChannelIds, selectedChannelId]
  );
  const [collapsedCommunities, setCollapsedCommunities] = useState<
    Record<string, boolean>
  >({});
  const [collapsedCategories, setCollapsedCategories] = useState<
    Record<string, boolean>
  >({});
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const communityById = useMemo(() => {
    const map = new Map<string, Community>();
    communities.forEach((c) => map.set(c.id, c));
    return map;
  }, [communities]);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return [...channels]
      .filter((ch) => {
        const comm = communityById.get(ch.community_id);
        if (!comm) return false;
        if (filter === "discord" && comm.platform !== "discord") return false;
        if (filter === "telegram" && comm.platform !== "telegram") return false;
        if (filter === "unread" && ch.unreadCount === 0) return false;
        if (!q) return true;
        return (
          ch.name.toLowerCase().includes(q) ||
          comm.name.toLowerCase().includes(q) ||
          (ch.category_name?.toLowerCase().includes(q) ?? false) ||
          (ch.lastMessagePreview?.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => {
        const timeA = a.lastActivityAt
          ? new Date(a.lastActivityAt).getTime()
          : 0;
        const timeB = b.lastActivityAt
          ? new Date(b.lastActivityAt).getTime()
          : 0;
        if (timeB !== timeA) return timeB - timeA;
        const posA = a.position ?? Number.MAX_SAFE_INTEGER;
        const posB = b.position ?? Number.MAX_SAFE_INTEGER;
        if (posA !== posB) return posA - posB;
        return a.name.localeCompare(b.name, "pt-BR");
      });
  }, [channels, communityById, filter, searchQuery]);

  // Agrupa canais por comunidade e, dentro dela, por categoria (quando existir)
  const grouped = useMemo(() => {
    const groups = new Map<
      string,
      { community: Community; items: InboxChannelListItem[]; latestTs: number }
    >();

    for (const ch of filteredChannels) {
      const comm = communityById.get(ch.community_id);
      if (!comm) continue;
      const ts = ch.lastActivityAt ? new Date(ch.lastActivityAt).getTime() : 0;

      const existing = groups.get(comm.id);
      if (existing) {
        existing.items.push(ch);
        if (ts > existing.latestTs) existing.latestTs = ts;
      } else {
        groups.set(comm.id, { community: comm, items: [ch], latestTs: ts });
      }
    }

    return Array.from(groups.values())
      .sort((a, b) => b.latestTs - a.latestTs)
      .map((group) => {
        const hasCategories = group.items.some((ch) =>
          Boolean(ch.category_name?.trim())
        );

        if (!hasCategories) {
          return {
            ...group,
            categories: [
              {
                key: "__flat__",
                name: null as string | null,
                items: group.items,
                latestTs: group.latestTs,
                position: 0,
                unreadTotal: group.items.reduce(
                  (sum, ch) => sum + ch.unreadCount,
                  0
                ),
              },
            ],
          };
        }

        const catMap = new Map<
          string,
          {
            key: string;
            name: string | null;
            items: InboxChannelListItem[];
            latestTs: number;
            position: number;
            unreadTotal: number;
          }
        >();

        for (const ch of group.items) {
          const catName = ch.category_name?.trim() || null;
          const catKey = catName ?? "__uncategorized__";
          const ts = ch.lastActivityAt
            ? new Date(ch.lastActivityAt).getTime()
            : 0;
          const catPos = ch.categoryPosition ?? Number.MAX_SAFE_INTEGER;

          const existingCat = catMap.get(catKey);
          if (existingCat) {
            existingCat.items.push(ch);
            if (ts > existingCat.latestTs) existingCat.latestTs = ts;
            if (catPos < existingCat.position) existingCat.position = catPos;
            existingCat.unreadTotal += ch.unreadCount;
          } else {
            catMap.set(catKey, {
              key: catKey,
              name: catName,
              items: [ch],
              latestTs: ts,
              position: catName ? catPos : -1,
              unreadTotal: ch.unreadCount,
            });
          }
        }

        const categories = Array.from(catMap.values()).sort((a, b) => {
          if (b.latestTs !== a.latestTs) return b.latestTs - a.latestTs;
          if (a.name === null && b.name !== null) return -1;
          if (a.name !== null && b.name === null) return 1;
          if (a.position !== b.position) return a.position - b.position;
          return (a.name ?? "").localeCompare(b.name ?? "", "pt-BR");
        });

        return {
          ...group,
          categories,
        };
      });
  }, [filteredChannels, communityById]);

  const flatOrder = useMemo(
    () =>
      grouped.flatMap((g) => {
        if (collapsedCommunities[g.community.id]) return [];
        return g.categories.flatMap((cat) => {
          const collapseKey = `${g.community.id}::${cat.key}`;
          if (cat.name !== null && collapsedCategories[collapseKey]) {
            return [];
          }
          return cat.items.map((i) => i.id);
        });
      }),
    [grouped, collapsedCommunities, collapsedCategories]
  );

  function handleListKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (flatOrder.length === 0) return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;

    e.preventDefault();
    const activeEl = document.activeElement as HTMLElement | null;
    const currentId =
      activeEl?.getAttribute("data-channel-id") ?? selectedChannelId;
    const currentIdx = currentId ? flatOrder.indexOf(currentId) : -1;

    const nextIdx =
      e.key === "ArrowDown"
        ? Math.min(flatOrder.length - 1, currentIdx + 1)
        : Math.max(0, currentIdx <= 0 ? 0 : currentIdx - 1);

    const nextId = flatOrder[nextIdx];
    if (!nextId) return;
    itemRefs.current.get(nextId)?.focus();
    onSelectChannel(nextId);
  }

  function toggleCommunity(commId: string) {
    setCollapsedCommunities((prev) => ({
      ...prev,
      [commId]: !prev[commId],
    }));
  }

  function toggleCategory(categoryCollapseKey: string) {
    setCollapsedCategories((prev) => ({
      ...prev,
      [categoryCollapseKey]: !prev[categoryCollapseKey],
    }));
  }

  const totalUnread = useMemo(
    () => channels.reduce((sum, ch) => sum + ch.unreadCount, 0),
    [channels]
  );

  return (
    <aside
      aria-label="Lista de conversas"
      data-tour="inbox-list"
      className={cn(
        "flex h-full min-h-0 flex-col border-r border-border-default bg-primary",
        className
      )}
    >
      {/* Busca + chips de filtro */}
      <div className="shrink-0 space-y-3 border-b border-border-default p-4">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-text-secondary" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar canal, servidor ou mensagem..."
            aria-label="Buscar conversas"
            className="h-10 w-full rounded-full border border-border-default bg-surface pl-10 pr-4 text-sm text-text-primary placeholder:text-text-secondary transition-colors focus:border-accent focus:bg-primary focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: "Todas" },
              {
                id: "unread",
                label:
                  totalUnread > 0 ? `Não lidas (${totalUnread})` : "Não lidas",
              },
              { id: "discord", label: "Discord" },
              { id: "telegram", label: "Telegram" },
            ] as const
          ).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => onFilterChange(chip.id)}
              className={cn(
                "inbox-transition rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                filter === chip.id
                  ? "bg-accent text-text-on-dark"
                  : "bg-secondary text-text-secondary hover:bg-secondary-hover hover:text-text-primary"
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* Lista rolável agrupada por comunidade */}
      <div
        onKeyDown={handleListKeyDown}
        className="inbox-scroll flex-1 min-h-0 overflow-y-auto p-2.5"
      >
        {communities.length === 0 ? (
          <EmptyState
            title="Conecte uma comunidade"
            description="Adicione um servidor do Discord ou grupo do Telegram para conversar por aqui."
            className="border-none bg-transparent py-10"
            action={
              <Link href={ROUTES.comunidades}>
                <Button variant="primary" size="sm">
                  Ir para Comunidades
                </Button>
              </Link>
            }
          />
        ) : grouped.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-text-primary">
              Nenhuma conversa encontrada
            </p>
            {!searchQuery.trim() &&
            (filter === "all" || filter === "telegram") &&
            communities.some((c) => c.platform === "telegram") ? (
              <div className="mt-1.5 space-y-2 text-xs text-text-secondary">
                <p>
                  O Telegram não envia histórico anterior à conexão. Para abrir a
                  conversa de{" "}
                  <strong className="text-text-primary">
                    {communities
                      .filter((c) => c.platform === "telegram")
                      .map((c) => c.name)
                      .join(", ")}
                  </strong>
                  , envie uma nova mensagem no grupo, canal ou privado do bot.
                </p>
                <p>
                  Se for grupo, garanta que o bot está dentro do grupo e com
                  Privacy Mode desativado (`/setprivacy` → Disable no
                  @BotFather).{" "}
                  <Link
                    href={ROUTES.comunidades}
                    className="font-medium text-accent hover:underline"
                  >
                    Ver diagnóstico
                  </Link>
                </p>
              </div>
            ) : (
              <p className="mt-1 text-xs text-text-secondary">
                Ajuste os filtros ou aguarde novas mensagens nos seus canais.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {grouped.map(({ community, categories }) => {
              const isCollapsed = Boolean(collapsedCommunities[community.id]);
              const isOnline = community.bot_status === "online";

              return (
                <div key={community.id} className="space-y-1">
                  {/* Cabeçalho colapsável da comunidade */}
                  <button
                    type="button"
                    onClick={() => toggleCommunity(community.id)}
                    aria-expanded={!isCollapsed}
                    className="inbox-transition flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-surface cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-secondary" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-text-secondary" />
                      )}

                      <div className="relative flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary text-[10px] font-medium text-text-primary">
                        {community.icon_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={community.icon_url}
                            alt={community.name}
                            className="h-full w-full object-cover"
                          />
                        ) : community.platform === "discord" ? (
                          <DiscordIcon className="h-3.5 w-3.5 text-discord" />
                        ) : (
                          <TelegramIcon className="h-3.5 w-3.5 text-telegram" />
                        )}
                      </div>

                      <span className="truncate text-xs font-medium text-text-secondary">
                        {community.name}
                      </span>
                    </div>

                    <span
                      title={isOnline ? "Bot online" : "Bot offline"}
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        isOnline ? "bg-success" : "bg-text-secondary/50"
                      )}
                    />
                  </button>

                  {/* Canais do grupo (separados por categoria quando houver) */}
                  {!isCollapsed && (
                    <div className="space-y-1.5 pl-1">
                      {categories.map((cat) => {
                        const catCollapseKey = `${community.id}::${cat.key}`;
                        const isCatCollapsed =
                          cat.name !== null &&
                          Boolean(collapsedCategories[catCollapseKey]);

                        return (
                          <div key={cat.key} className="space-y-0.5">
                            {cat.name !== null && (
                              <button
                                type="button"
                                onClick={() => toggleCategory(catCollapseKey)}
                                aria-expanded={!isCatCollapsed}
                                className="inbox-transition flex w-full items-center justify-between gap-2 rounded-lg px-2.5 pt-1.5 pb-1 text-left transition-colors hover:bg-surface/70 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
                                  {isCatCollapsed ? (
                                    <ChevronRight className="h-3 w-3 shrink-0" />
                                  ) : (
                                    <ChevronDown className="h-3 w-3 shrink-0" />
                                  )}
                                  <span className="truncate">{cat.name}</span>
                                </span>

                                <span className="flex shrink-0 items-center gap-1.5">
                                  {isCatCollapsed && cat.unreadTotal > 0 ? (
                                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-medium text-text-on-dark">
                                      {cat.unreadTotal > 99
                                        ? "99+"
                                        : cat.unreadTotal}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-medium text-text-secondary/70">
                                      {cat.items.length}
                                    </span>
                                  )}
                                </span>
                              </button>
                            )}

                            {!isCatCollapsed &&
                              cat.items.map((ch) => {
                                const active = ch.id === selectedChannelId;
                                const isOpenInColumn = openSet.has(ch.id);
                                const isThreadOrTopic =
                                  ch.type === "thread" || ch.type === "topic";
                                const previewText = ch.lastMessagePreview
                                  ? ch.lastMessageAuthor
                                    ? `${ch.lastMessageAuthor}: ${ch.lastMessagePreview}`
                                    : ch.lastMessagePreview
                                  : "Sem mensagens recentes";

                                return (
                                  <div
                                    key={ch.id}
                                    className={cn(
                                      "group inbox-transition relative flex items-center rounded-2xl transition-colors",
                                      active
                                        ? "bg-accent-soft"
                                        : isOpenInColumn
                                          ? "bg-surface ring-1 ring-accent/25"
                                          : "hover:bg-surface"
                                    )}
                                  >
                                    <button
                                      ref={(el) => {
                                        if (el) itemRefs.current.set(ch.id, el);
                                        else itemRefs.current.delete(ch.id);
                                      }}
                                      type="button"
                                      data-channel-id={ch.id}
                                      onClick={() => onSelectChannel(ch.id)}
                                      className={cn(
                                        "flex min-w-0 flex-1 items-start gap-2.5 rounded-2xl px-3 py-2.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                                        isThreadOrTopic && "pl-6"
                                      )}
                                    >
                                      <span
                                        className={cn(
                                          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl",
                                          community.platform === "discord"
                                            ? "bg-discord-soft text-discord"
                                            : "bg-telegram-soft text-telegram"
                                        )}
                                      >
                                        {community.platform === "discord" ? (
                                          <Hash className="h-3.5 w-3.5" />
                                        ) : (
                                          <TelegramIcon className="h-3.5 w-3.5" />
                                        )}
                                      </span>

                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-2">
                                          <span
                                            className={cn(
                                              "truncate text-sm font-medium",
                                              active
                                                ? "text-accent-soft-text"
                                                : "text-text-primary"
                                            )}
                                          >
                                            {ch.name}
                                          </span>
                                          <span className="shrink-0 text-[11px] text-text-secondary">
                                            {formatRelativeTime(ch.lastActivityAt)}
                                          </span>
                                        </div>

                                        <div className="mt-0.5 flex items-center justify-between gap-2">
                                          <p className="truncate text-xs text-text-secondary">
                                            {previewText}
                                          </p>

                                          <div className="flex shrink-0 items-center gap-1">
                                            {isOpenInColumn && !active && (
                                              <span
                                                title="Aberta em coluna ao lado"
                                                className="h-1.5 w-1.5 rounded-full bg-accent"
                                              />
                                            )}
                                            {ch.unreadCount > 0 && (
                                              <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-medium text-text-on-dark">
                                                {ch.unreadCount > 99
                                                  ? "99+"
                                                  : ch.unreadCount}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    </button>

                                    {onOpenSideBySide && !isOpenInColumn && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onOpenSideBySide(ch.id);
                                        }}
                                        title="Abrir ao lado"
                                        aria-label={`Abrir ${ch.name} ao lado`}
                                        className="mr-2 hidden h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border-default bg-primary text-text-secondary opacity-0 shadow-[var(--shadow-card)] transition-opacity hover:border-accent/40 hover:text-accent group-hover:opacity-100 group-focus-within:opacity-100 lg:inline-flex cursor-pointer"
                                      >
                                        <Columns2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
