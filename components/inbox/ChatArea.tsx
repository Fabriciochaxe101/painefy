"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  CheckCheck,
  Clock,
  Copy,
  FileText,
  Hash,
  Keyboard,
  Languages,
  Loader2,
  MessageSquare,
  PanelRight,
  Paperclip,
  Reply,
  RotateCw,
  Search,
  Send,
  ShieldAlert,
  Smile,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  Channel,
  Community,
  MessageAttachment,
} from "@/lib/types/database";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, DiscordIcon, PlatformBadge, TelegramIcon } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import type {
  InboxIdentitySummary,
  InboxMessageRow,
} from "@/components/inbox/types";
import {
  formatDateSeparator,
  getAvatarTone,
  getDayKey,
  getInitials,
  renderRichMessageText,
} from "@/components/inbox/utils";
import { HelpButton } from "@/components/help/HelpButton";

const QUICK_EMOJIS = [
  "🔥",
  "👏",
  "❤️",
  "😂",
  "🚀",
  "💜",
  "🎉",
  "👍",
  "👀",
  "⚡",
  "🎮",
  "✅",
];

const GROUP_WINDOW_MS = 5 * 60 * 1000;

interface ChatAreaProps {
  selectedChannel: Channel | null;
  selectedCommunity: Community | null;
  messages: InboxMessageRow[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  realtimeSubscribed: boolean;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  onBackToList: () => void;
  onOpenMobileDetails: () => void;
  onLoadOlder: () => Promise<number>;
  onSelectAuthor: (identity: InboxIdentitySummary) => void;
  onSendMessage: (
    content: string,
    replyToId: string | null,
    attachments?: MessageAttachment[]
  ) => Promise<void>;
  onRetryMessage: (msg: InboxMessageRow) => Promise<void>;
  onDeleteMessage: (msg: InboxMessageRow) => Promise<void>;
  isMultichat?: boolean;
  isActiveColumn?: boolean;
  onFocusColumn?: () => void;
  onCloseColumn?: () => void;
  draftText?: string;
  onDraftTextChange?: (next: string) => void;
  onComposerFocusChange?: (focused: boolean) => void;
  layoutSwitcher?: ReactNode;
  className?: string;
}

function isImageAttachment(att: { url: string; contentType?: string }): boolean {
  if (att.contentType?.startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp)(\?|$)/i.test(att.url);
}

export function ChatArea({
  selectedChannel,
  selectedCommunity,
  messages,
  loading,
  loadingMore,
  hasMore,
  realtimeSubscribed,
  detailsOpen,
  onToggleDetails,
  onBackToList,
  onOpenMobileDetails,
  onLoadOlder,
  onSelectAuthor,
  onSendMessage,
  onRetryMessage,
  onDeleteMessage,
  isMultichat = false,
  isActiveColumn = true,
  onFocusColumn,
  onCloseColumn,
  draftText,
  onDraftTextChange,
  onComposerFocusChange,
  layoutSwitcher,
  className,
}: ChatAreaProps) {
  const { toast } = useToast();

  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearch, setInChatSearch] = useState("");
  const [internalComposerText, setInternalComposerText] = useState("");
  const composerText =
    draftText !== undefined ? draftText : internalComposerText;
  const setComposerText = (next: string | ((prev: string) => string)) => {
    const resolved =
      typeof next === "function" ? next(composerText) : next;
    if (onDraftTextChange) {
      onDraftTextChange(resolved);
    } else {
      setInternalComposerText(resolved);
    }
  };
  const [sending, setSending] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [replyTo, setReplyTo] = useState<InboxMessageRow | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [unseenNewCount, setUnseenNewCount] = useState(0);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<{
      localId: string;
      name: string;
      size: number;
      contentType: string;
      previewUrl: string | null;
      uploading: boolean;
      uploaded?: MessageAttachment;
    }>
  >([]);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wasNearBottomRef = useRef(true);
  const prevChannelIdRef = useRef<string | null>(null);
  const prevLengthRef = useRef(0);
  const loadingOlderRef = useRef(false);
  const submittingRef = useRef(false);

  const maxChars = selectedCommunity?.platform === "telegram" ? 4096 : 2000;
  const charWarnThreshold =
    selectedCommunity?.platform === "telegram" ? 3600 : 1700;

  // Reset de estado ao trocar de canal
  useEffect(() => {
    setReplyTo(null);
    setInChatSearch("");
    setInChatSearchOpen(false);
    setUnseenNewCount(0);
    setEmojiOpen(false);
    setSuggestions([]);
    wasNearBottomRef.current = true;
    prevLengthRef.current = 0;
  }, [selectedChannel?.id]);

  // Auto-resize do textarea (até 6 linhas ~144px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [composerText]);

  const visibleMessages = useMemo(() => {
    const q = inChatSearch.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        m.content.toLowerCase().includes(q) ||
        m.identities?.people?.display_name.toLowerCase().includes(q) ||
        m.identities?.username?.toLowerCase().includes(q)
    );
  }, [messages, inChatSearch]);

  const messageById = useMemo(() => {
    const map = new Map<string, InboxMessageRow>();
    messages.forEach((m) => map.set(m.id, m));
    return map;
  }, [messages]);

  function scrollToBottom(behavior: ScrollBehavior = "smooth") {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    wasNearBottomRef.current = true;
    setUnseenNewCount(0);
  }

  // Rolagem inteligente: abre sempre no fim e acompanha se o usuário já estava no fim
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || loading) return;

    const channelChanged = prevChannelIdRef.current !== selectedChannel?.id;
    const addedCount = messages.length - prevLengthRef.current;

    if (channelChanged) {
      prevChannelIdRef.current = selectedChannel?.id ?? null;
      prevLengthRef.current = messages.length;
      requestAnimationFrame(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop =
            scrollContainerRef.current.scrollHeight;
        }
      });
      return;
    }

    if (addedCount > 0 && !loadingOlderRef.current) {
      const latest = messages[messages.length - 1];
      if (wasNearBottomRef.current || latest?.direction === "out") {
        requestAnimationFrame(() => scrollToBottom("smooth"));
      } else {
        setUnseenNewCount((prev) => prev + addedCount);
      }
    }

    loadingOlderRef.current = false;
    prevLengthRef.current = messages.length;
  }, [messages, loading, selectedChannel?.id]);

  async function handleScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;

    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 80;
    wasNearBottomRef.current = nearBottom;
    if (nearBottom && unseenNewCount > 0) {
      setUnseenNewCount(0);
    }

    if (el.scrollTop < 48 && hasMore && !loadingMore && !loading) {
      const prevHeight = el.scrollHeight;
      loadingOlderRef.current = true;
      const loaded = await onLoadOlder();
      if (loaded > 0) {
        requestAnimationFrame(() => {
          if (scrollContainerRef.current) {
            const newHeight = scrollContainerRef.current.scrollHeight;
            scrollContainerRef.current.scrollTop = newHeight - prevHeight;
          }
        });
      } else {
        loadingOlderRef.current = false;
      }
    }
  }

  const readyAttachments = useMemo(
    () =>
      pendingAttachments
        .map((p) => p.uploaded)
        .filter((a): a is MessageAttachment => Boolean(a)),
    [pendingAttachments]
  );
  const hasUploadingAttachment = pendingAttachments.some((p) => p.uploading);

  useEffect(() => {
    setPendingAttachments((prev) => {
      prev.forEach((p) => {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
      });
      return [];
    });
  }, [selectedChannel?.id]);

  async function uploadSelectedFiles(fileList: File[]) {
    if (!selectedChannel || !selectedCommunity || fileList.length === 0) return;

    const currentCount = pendingAttachments.length;
    const remainingSlots = Math.max(0, 5 - currentCount);
    if (remainingSlots === 0) {
      toast({
        type: "error",
        title: "Limite de anexos atingido",
        description: "Envie no máximo 5 anexos por mensagem.",
      });
      return;
    }

    const files = fileList.slice(0, remainingSlots);
    for (const file of files) {
      if (file.size > 10 * 1024 * 1024) {
        toast({
          type: "error",
          title: "Arquivo grande demais",
          description: `"${file.name}" excede o limite de 10 MB por anexo.`,
        });
        continue;
      }

      const localId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const previewUrl = file.type.startsWith("image/")
        ? URL.createObjectURL(file)
        : null;

      setPendingAttachments((prev) => [
        ...prev,
        {
          localId,
          name: file.name || "anexo",
          size: file.size,
          contentType: file.type || "application/octet-stream",
          previewUrl,
          uploading: true,
        },
      ]);

      try {
        const formData = new FormData();
        formData.append("communityId", selectedCommunity.id);
        formData.append("channelId", selectedChannel.id);
        formData.append("file", file);

        const res = await fetch("/api/media/upload", {
          method: "POST",
          body: formData,
        });
        const data = (await res.json()) as {
          attachment?: MessageAttachment;
          error?: string;
        };

        if (!res.ok || !data.attachment) {
          throw new Error(data.error || "Falha ao enviar anexo.");
        }

        setPendingAttachments((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? { ...item, uploading: false, uploaded: data.attachment }
              : item
          )
        );
      } catch (err) {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPendingAttachments((prev) =>
          prev.filter((item) => item.localId !== localId)
        );
        toast({
          type: "error",
          title: "Erro ao anexar arquivo",
          description:
            err instanceof Error ? err.message : "Tente novamente.",
        });
      }
    }
  }

  function handleFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length > 0) {
      void uploadSelectedFiles(files);
    }
  }

  function handleTextareaPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length === 0) return;
    e.preventDefault();
    void uploadSelectedFiles(files);
  }

  function removePendingAttachment(localId: string) {
    setPendingAttachments((prev) => {
      const target = prev.find((p) => p.localId === localId);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.localId !== localId);
    });
  }

  async function submitComposer() {
    if (submittingRef.current) return;
    const text = composerText.trim();
    if (
      (!text && readyAttachments.length === 0) ||
      hasUploadingAttachment ||
      sending ||
      !selectedChannel
    ) {
      return;
    }
    if (text.length > maxChars) {
      toast({
        type: "error",
        title: "Mensagem longa demais",
        description: `O limite desta plataforma é de ${maxChars} caracteres.`,
      });
      return;
    }

    submittingRef.current = true;
    try {
      setSending(true);
      const replyId = replyTo?.id ?? null;
      const attachmentsToSend = readyAttachments;
      setComposerText("");
      setReplyTo(null);
      setEmojiOpen(false);
      setPendingAttachments((prev) => {
        prev.forEach((p) => {
          if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
        });
        return [];
      });
      await onSendMessage(text, replyId, attachmentsToSend);
    } finally {
      submittingRef.current = false;
      setSending(false);
      textareaRef.current?.focus();
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitComposer();
  }

  function handleTextareaKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitComposer();
    }
  }

  async function handleCopy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ type: "success", title: "Mensagem copiada" });
    } catch {
      toast({ type: "error", title: "Não foi possível copiar" });
    }
  }

  async function handleSuggestReply() {
    if (!selectedChannel || suggesting) return;
    setSuggesting(true);
    try {
      const res = await fetch("/api/ai/suggest-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId: selectedChannel.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao sugerir resposta.");
      setSuggestions(data.suggestions ?? []);
      if (!data.suggestions?.length) {
        toast({ type: "info", title: "Nenhuma sugestão disponível no momento." });
      }
    } catch (err) {
      toast({
        type: "error",
        title: "Erro na sugestão de IA",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSuggesting(false);
    }
  }

  async function handleTranslateMessage(msg: InboxMessageRow) {
    if (!msg.content.trim() || translatingId === msg.id) return;
    setTranslatingId(msg.id);
    try {
      const res = await fetch("/api/ai/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: msg.content }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao traduzir.");
      setTranslations((prev) => ({ ...prev, [msg.id]: data.translation }));
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao traduzir mensagem",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setTranslatingId(null);
    }
  }

  if (!selectedChannel || !selectedCommunity) {
    return (
      <section
        className={cn(
          "flex h-full min-h-0 flex-1 flex-col items-center justify-center bg-surface p-8 text-center",
          className
        )}
      >
        <MessageSquare className="mb-3 h-8 w-8 text-text-secondary" />
        <p className="text-base font-medium text-text-primary">
          Selecione uma conversa
        </p>
        <p className="mt-1 max-w-xs text-sm text-text-secondary">
          Escolha um canal na lista à esquerda para visualizar e responder em
          tempo real.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label={`Conversa #${selectedChannel.name}`}
      onMouseDown={onFocusColumn}
      onFocusCapture={onFocusColumn}
      className={cn(
        "relative flex h-full min-h-0 flex-1 flex-col bg-surface",
        isMultichat &&
          (isActiveColumn
            ? "ring-1 ring-inset ring-accent/35"
            : "opacity-[0.98]"),
        className
      )}
    >
      {/* Header da conversa */}
      <header
        className={cn(
          "shrink-0 border-b border-border-default bg-primary",
          isMultichat
            ? cn(
                "px-3 py-2.5",
                isActiveColumn && "border-t-2 border-t-accent"
              )
            : "px-4 py-3 sm:px-5"
        )}
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <IconButton
              size="sm"
              variant="secondary"
              label="Voltar para conversas"
              onClick={onBackToList}
              className="lg:hidden"
            >
              <ArrowLeft className="h-4 w-4" />
            </IconButton>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <h2
                  className={cn(
                    "flex items-center gap-1 truncate font-medium text-text-primary",
                    isMultichat ? "text-sm sm:text-base" : "text-lg"
                  )}
                >
                  <Hash className="h-4 w-4 shrink-0 text-text-secondary" />
                  <span className="truncate">{selectedChannel.name}</span>
                </h2>
                <PlatformBadge platform={selectedCommunity.platform} />
                {realtimeSubscribed && !isMultichat && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success">
                    <span className="h-1.5 w-1.5 rounded-full bg-success animate-pulse" />
                    Ao vivo
                  </span>
                )}
              </div>

              <p className="truncate text-xs text-text-secondary">
                {selectedCommunity.name}
                {selectedChannel.category_name
                  ? ` · ${selectedChannel.category_name}`
                  : ""}
                {" · Bot "}
                {selectedCommunity.bot_status === "online"
                  ? "online"
                  : selectedCommunity.bot_status === "error"
                    ? "com erro"
                    : "offline"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {!isMultichat && layoutSwitcher}
            {!isMultichat && (
              <HelpButton
                tutorialId="inbox-workflow"
                variant="icon"
                label="Como usar a Inbox"
              />
            )}
            <IconButton
              size="sm"
              variant={inChatSearchOpen ? "outline" : "secondary"}
              label="Buscar na conversa"
              onClick={() => {
                setInChatSearchOpen((prev) => !prev);
                if (inChatSearchOpen) setInChatSearch("");
              }}
            >
              <Search className="h-4 w-4" />
            </IconButton>

            {!isMultichat && (
              <IconButton
                size="sm"
                variant={detailsOpen ? "outline" : "secondary"}
                label={detailsOpen ? "Fechar detalhes" : "Abrir detalhes"}
                onClick={() => {
                  onToggleDetails();
                  onOpenMobileDetails();
                }}
              >
                <PanelRight className="h-4 w-4" />
              </IconButton>
            )}

            {isMultichat && onCloseColumn && (
              <IconButton
                size="sm"
                variant="ghost"
                label={`Fechar coluna ${selectedChannel.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseColumn();
                }}
              >
                <X className="h-4 w-4" />
              </IconButton>
            )}
          </div>
        </div>

        {inChatSearchOpen && (
          <div className="mt-2.5 flex items-center gap-2">
            <input
              type="search"
              autoFocus
              value={inChatSearch}
              onChange={(e) => setInChatSearch(e.target.value)}
              placeholder="Filtrar mensagens desta conversa..."
              className="h-9 flex-1 rounded-full border border-border-default bg-surface px-4 text-xs text-text-primary placeholder:text-text-secondary focus:border-accent focus:bg-primary focus:outline-none"
            />
            {inChatSearch && (
              <span className="text-xs text-text-secondary">
                {visibleMessages.length} resultado(s)
              </span>
            )}
          </div>
        )}

        {selectedCommunity.platform === "telegram" && (
          <p className="mt-2 text-[11px] text-text-secondary">
            Nota: o Telegram não envia notificação quando membros apagam mensagens no app.
          </p>
        )}
      </header>

      {/* Área de mensagens */}
      <div
        ref={scrollContainerRef}
        onScroll={() => void handleScroll()}
        aria-live="polite"
        className="inbox-scroll relative flex-1 min-h-0 overflow-y-auto px-4 py-4 sm:px-6"
      >
        {loading ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3">
              <Skeleton className="h-9 w-9 rounded-full shrink-0" />
              <div className="space-y-2 flex-1 max-w-md">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-14 w-full" />
              </div>
            </div>
            <Skeleton className="ml-auto h-14 w-64 rounded-3xl" />
            <div className="flex items-start gap-3">
              <Skeleton className="h-9 w-9 rounded-full shrink-0" />
              <div className="space-y-2 flex-1 max-w-sm">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-12 w-full" />
              </div>
            </div>
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-12 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-accent-soft text-accent">
              <MessageSquare className="h-6 w-6" />
            </div>
            <h3 className="text-lg font-medium text-text-primary">
              {inChatSearch ? "Nenhuma mensagem encontrada" : "Nenhuma mensagem ainda"}
            </h3>
            <p className="mt-1.5 max-w-sm text-sm text-text-secondary">
              {inChatSearch
                ? "Tente outro termo para buscar nesta conversa."
                : "Escreva algo neste canal no Discord e aparece aqui em tempo real."}
            </p>
            {!inChatSearch && (
              <Button
                variant="primary"
                size="sm"
                className="mt-5"
                onClick={() => textareaRef.current?.focus()}
              >
                Enviar a primeira mensagem
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-1">
            {loadingMore && (
              <div className="py-2 text-center text-xs text-text-secondary">
                Carregando mensagens anteriores...
              </div>
            )}

            {visibleMessages.map((msg, index) => {
              const prev = index > 0 ? visibleMessages[index - 1] : null;
              const showDateDivider =
                !prev || getDayKey(prev.created_at) !== getDayKey(msg.created_at);

              const isOut = msg.direction === "out";
              const isDeleted = Boolean(msg.deleted_at);
              const prevSameSide =
                prev &&
                !showDateDivider &&
                prev.direction === msg.direction &&
                (isOut || prev.identity_id === msg.identity_id) &&
                new Date(msg.created_at).getTime() -
                  new Date(prev.created_at).getTime() <
                  GROUP_WINDOW_MS;

              const authorName = isOut
                ? "Você (Painel)"
                : msg.identities?.people?.display_name ||
                  msg.identities?.username ||
                  "Membro";
              const authorSeed =
                msg.identities?.external_user_id || authorName || msg.id;

              const quotedMsg = msg.reply_to
                ? messageById.get(msg.reply_to) ?? null
                : null;

              const attachments = Array.isArray(msg.attachments)
                ? msg.attachments
                : [];
              const embeds = Array.isArray(msg.embeds) ? msg.embeds : [];

              return (
                <div key={msg.id} className="inbox-msg-enter">
                  {showDateDivider && (
                    <div className="my-4 flex items-center justify-center">
                      <span className="rounded-full border border-border-default bg-primary px-3 py-0.5 text-[11px] font-medium text-text-secondary">
                        {formatDateSeparator(msg.created_at)}
                      </span>
                    </div>
                  )}

                  <div
                    className={cn(
                      "group relative flex gap-2.5",
                      isOut ? "justify-end" : "justify-start",
                      prevSameSide ? "mt-0.5" : "mt-3"
                    )}
                  >
                    {/* Avatar à esquerda (apenas na primeira mensagem do grupo) */}
                    {!isOut && (
                      <div className="w-9 shrink-0">
                        {!prevSameSide && (
                          <button
                            type="button"
                            onClick={() => {
                              if (msg.identities) onSelectAuthor(msg.identities);
                            }}
                            title="Ver detalhes do membro"
                            className={cn(
                              "flex h-9 w-9 items-center justify-center overflow-hidden rounded-full text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                              getAvatarTone(authorSeed)
                            )}
                          >
                            {msg.identities?.avatar_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={msg.identities.avatar_url}
                                alt={authorName}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              getInitials(authorName)
                            )}
                          </button>
                        )}
                      </div>
                    )}

                    <div
                      className={cn(
                        "flex max-w-[78%] flex-col",
                        isOut ? "items-end" : "items-start"
                      )}
                    >
                      {!prevSameSide && (
                        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                          {isOut ? (
                            <>
                              <span className="font-semibold text-text-primary">
                                {authorName}
                              </span>
                              <Badge variant="primary" className="py-0 text-[10px]">
                                Painel
                              </Badge>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  if (msg.identities) onSelectAuthor(msg.identities);
                                }}
                                className="font-semibold text-text-primary hover:text-accent hover:underline cursor-pointer"
                              >
                                {authorName}
                              </button>
                              {msg.author_is_bot && (
                                <Badge
                                  variant="neutral"
                                  className="px-2 py-0 text-[10px]"
                                >
                                  Bot
                                </Badge>
                              )}
                            </>
                          )}

                          <span className="text-[11px] text-text-secondary">
                            {new Date(msg.created_at).toLocaleTimeString(
                              "pt-BR",
                              { hour: "2-digit", minute: "2-digit" }
                            )}
                            {msg.edited_at ? " · (editada)" : ""}
                          </span>
                        </div>
                      )}

                      <div className="relative flex items-center gap-1.5">
                        {/* Barra flutuante ao passar o mouse (à esquerda em mensagens out) */}
                        {isOut && !isDeleted && (
                          <MessageHoverActions
                            onReply={() => {
                              setReplyTo(msg);
                              textareaRef.current?.focus();
                            }}
                            onCopy={() => void handleCopy(msg.content)}
                            onDelete={
                              msg.external_message_id
                                ? () => void onDeleteMessage(msg)
                                : undefined
                            }
                          />
                        )}

                        <div
                          className={cn(
                            "rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
                            isOut
                              ? "bg-accent text-text-on-dark"
                              : "border border-border-default bg-primary text-text-primary",
                            isDeleted && "opacity-70"
                          )}
                        >
                          {quotedMsg && !isDeleted && (
                            <div
                              className={cn(
                                "mb-2 rounded-xl border-l-2 px-2.5 py-1.5 text-xs",
                                isOut
                                  ? "border-primary/60 bg-primary/15 text-text-on-dark"
                                  : "border-accent bg-surface text-text-secondary"
                              )}
                            >
                              <p className="font-medium">
                                {quotedMsg.direction === "out"
                                  ? "Você (Painel)"
                                  : quotedMsg.identities?.people?.display_name ??
                                    "Membro"}
                              </p>
                              <p className="line-clamp-1 opacity-90">
                                {quotedMsg.content}
                              </p>
                            </div>
                          )}

                          {isDeleted ? (
                            <p
                              className={cn(
                                "italic",
                                isOut
                                  ? "text-text-on-dark-muted"
                                  : "text-text-secondary"
                              )}
                            >
                              Mensagem apagada
                            </p>
                          ) : msg.content ? (
                            <p className="whitespace-pre-wrap break-words">
                              {renderRichMessageText(msg.content, isOut)}
                            </p>
                          ) : null}

                          {translations[msg.id] && !isDeleted && (
                            <div className="mt-2 rounded-xl border border-border-default bg-surface px-3 py-2 text-xs text-text-secondary">
                              <span className="font-medium text-accent">
                                Tradução PT-BR:{" "}
                              </span>
                              <span className="text-text-primary">
                                {translations[msg.id]}
                              </span>
                            </div>
                          )}

                          {!isDeleted && embeds.length > 0 && (
                            <div className="mt-2 space-y-2">
                              {embeds.map((emb, idx) => (
                                <div
                                  key={idx}
                                  className={cn(
                                    "rounded-xl border-l-2 p-2.5 text-xs",
                                    isOut
                                      ? "border-primary/70 bg-primary/15 text-text-on-dark"
                                      : "border-accent bg-surface text-text-primary"
                                  )}
                                >
                                  {emb.title && (
                                    <p className="font-semibold">
                                      {emb.url ? (
                                        <a
                                          href={emb.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="hover:underline"
                                        >
                                          {emb.title}
                                        </a>
                                      ) : (
                                        emb.title
                                      )}
                                    </p>
                                  )}
                                  {emb.description && (
                                    <p className="mt-1 whitespace-pre-wrap opacity-90">
                                      {emb.description}
                                    </p>
                                  )}
                                  {emb.fields && emb.fields.length > 0 && (
                                    <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                                      {emb.fields.map((f, fi) => (
                                        <div key={fi}>
                                          <p className="font-medium">{f.name}</p>
                                          <p className="opacity-85">{f.value}</p>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                  {emb.imageUrl && (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={emb.imageUrl}
                                      alt={emb.title || "Embed"}
                                      className="mt-2 max-h-48 w-auto rounded-lg object-cover"
                                    />
                                  )}
                                  {emb.footer && (
                                    <p className="mt-2 border-t border-border-default/50 pt-1.5 text-[11px] opacity-75">
                                      {emb.footer}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          {!isDeleted && attachments.length > 0 && (
                            <div
                              className={cn(
                                "space-y-2",
                                msg.content ? "mt-2" : ""
                              )}
                            >
                              {attachments.map((att, idx) => {
                                const hasValidUrl =
                                  att.url.startsWith("http") ||
                                  att.url.startsWith("/api/media/");
                                const isVideo =
                                  att.contentType?.startsWith("video/") ||
                                  /\.(mp4|webm|mov)(\?|$)/i.test(att.url);
                                const isAudio =
                                  att.contentType?.startsWith("audio/") ||
                                  /\.(mp3|ogg|wav|m4a)(\?|$)/i.test(att.url);

                                if (att.pendingMedia) {
                                  return (
                                    <div
                                      key={idx}
                                      className="inline-flex items-center gap-2 rounded-xl border border-dashed border-border-default bg-surface px-3 py-1.5 text-xs text-text-secondary"
                                    >
                                      <span>
                                        Baixando {att.name || "mídia"}...
                                      </span>
                                    </div>
                                  );
                                }

                                if (att.tooLarge) {
                                  return (
                                    <div
                                      key={idx}
                                      className="inline-flex items-center gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3 py-1.5 text-xs text-text-primary"
                                    >
                                      <FileText className="h-3.5 w-3.5 shrink-0" />
                                      <span>
                                        {att.name ||
                                          "Arquivo grande (> 20 MB): abra no Telegram"}
                                      </span>
                                    </div>
                                  );
                                }

                                if (isVideo && hasValidUrl) {
                                  return (
                                    <video
                                      key={idx}
                                      src={att.url}
                                      controls
                                      playsInline
                                      className="max-h-64 w-full max-w-sm rounded-2xl border border-border-default bg-black"
                                    />
                                  );
                                }

                                if (isAudio && hasValidUrl) {
                                  return (
                                    <div
                                      key={idx}
                                      className="rounded-2xl border border-border-default bg-surface p-2"
                                    >
                                      <audio
                                        src={att.url}
                                        controls
                                        className="h-9 w-full max-w-xs"
                                      />
                                    </div>
                                  );
                                }

                                if (isImageAttachment(att) && hasValidUrl) {
                                  return (
                                    <button
                                      key={idx}
                                      type="button"
                                      onClick={() => setPreviewImageUrl(att.url)}
                                      className="block overflow-hidden rounded-2xl border border-border-default cursor-pointer"
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={att.url}
                                        alt={att.name || "Imagem"}
                                        onError={(e) => {
                                          e.currentTarget.style.display = "none";
                                        }}
                                        className="max-h-56 w-auto object-cover"
                                      />
                                    </button>
                                  );
                                }

                                return (
                                  <a
                                    key={idx}
                                    href={hasValidUrl ? att.url : undefined}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={cn(
                                      "inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium",
                                      isOut
                                        ? "border-primary/25 bg-primary/15 text-text-on-dark"
                                        : "border-border-default bg-surface text-text-primary"
                                    )}
                                  >
                                    <FileText className="h-3.5 w-3.5 shrink-0" />
                                    <span className="truncate max-w-[200px]">
                                      {att.animated
                                        ? `Sticker animado (${att.name || "tgs"})`
                                        : att.name || "Arquivo"}
                                    </span>
                                  </a>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {!isOut && !isDeleted && (
                          <MessageHoverActions
                            onReply={() => {
                              setReplyTo(msg);
                              textareaRef.current?.focus();
                            }}
                            onCopy={() => void handleCopy(msg.content)}
                            onTranslate={
                              msg.content.trim()
                                ? () => void handleTranslateMessage(msg)
                                : undefined
                            }
                            onDelete={
                              msg.external_message_id
                                ? () => void onDeleteMessage(msg)
                                : undefined
                            }
                            onModerate={
                              msg.identities
                                ? () => {
                                    onSelectAuthor(msg.identities!);
                                    onOpenMobileDetails();
                                  }
                                : undefined
                            }
                          />
                        )}
                      </div>

                      {/* Status de entrega para mensagens enviadas pelo painel */}
                      {isOut && (msg.deliveryStatus || msg.external_message_id) && (
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-text-secondary">
                          {msg.deliveryStatus === "pending" ? (
                            <>
                              <Clock className="h-3 w-3 animate-pulse" />
                              <span>Enviando...</span>
                            </>
                          ) : msg.deliveryStatus === "failed" ? (
                            <>
                              <AlertCircle className="h-3 w-3 text-error" />
                              <span className="text-error">
                                {msg.deliveryError || "Falhou ao enviar"}
                              </span>
                              <button
                                type="button"
                                onClick={() => void onRetryMessage(msg)}
                                className="inline-flex items-center gap-1 font-medium text-accent hover:underline cursor-pointer"
                              >
                                <RotateCw className="h-3 w-3" />
                                Tentar de novo
                              </button>
                            </>
                          ) : (
                            <>
                              <CheckCheck className="h-3 w-3 text-success" />
                              <span>Enviado</span>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Botão flutuante para novas mensagens quando o usuário rolou para cima */}
      {unseenNewCount > 0 && (
        <div className="pointer-events-none absolute bottom-28 inset-x-0 z-10 flex justify-center">
          <button
            type="button"
            onClick={() => scrollToBottom("smooth")}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-xs font-medium text-text-on-dark shadow-[var(--shadow-modal)] hover:bg-accent-hover cursor-pointer"
          >
            <span>
              {unseenNewCount}{" "}
              {unseenNewCount === 1 ? "nova mensagem" : "novas mensagens"}
            </span>
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Campo de resposta */}
      <form
        onSubmit={handleFormSubmit}
        className="shrink-0 border-t border-border-default bg-primary px-4 py-3 sm:px-5"
      >
        {suggestions.length > 0 && (
          <div className="mb-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-text-secondary">
              <span className="inline-flex items-center gap-1 font-medium text-accent">
                <Sparkles className="h-3 w-3" />
                Sugestões da IA (clique para editar antes de enviar)
              </span>
              <button
                type="button"
                onClick={() => setSuggestions([])}
                className="hover:text-text-primary cursor-pointer"
              >
                Fechar
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((sug, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setComposerText(sug);
                    setSuggestions([]);
                    textareaRef.current?.focus();
                  }}
                  className="max-w-full rounded-2xl border border-border-default bg-surface px-3 py-1.5 text-left text-xs text-text-primary hover:border-accent hover:bg-accent-soft/40 cursor-pointer"
                >
                  {sug}
                </button>
              ))}
            </div>
          </div>
        )}

        {replyTo && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-2xl border border-border-default bg-surface px-3.5 py-2 text-xs">
            <div className="min-w-0">
              <span className="font-medium text-accent">
                Respondendo a{" "}
                {replyTo.direction === "out"
                  ? "Você (Painel)"
                  : replyTo.identities?.people?.display_name || "Membro"}
                :
              </span>{" "}
              <span className="truncate text-text-secondary">
                {replyTo.content || "📎 Anexo"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              aria-label="Cancelar resposta"
              className="rounded-full p-1 text-text-secondary hover:bg-secondary cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {pendingAttachments.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-2">
            {pendingAttachments.map((att) => (
              <div
                key={att.localId}
                className="flex items-center gap-2 rounded-2xl border border-border-default bg-surface px-2.5 py-1.5 text-xs"
              >
                {att.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    className="h-8 w-8 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <FileText className="h-4 w-4 shrink-0 text-text-secondary" />
                )}
                <div className="min-w-0 max-w-[160px]">
                  <p className="truncate font-medium text-text-primary">
                    {att.name}
                  </p>
                  <p className="text-[10px] text-text-secondary">
                    {att.uploading
                      ? "Enviando..."
                      : `${Math.max(1, Math.round(att.size / 1024))} KB`}
                  </p>
                </div>
                {att.uploading ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                ) : (
                  <button
                    type="button"
                    onClick={() => removePendingAttachment(att.localId)}
                    aria-label={`Remover anexo ${att.name}`}
                    className="rounded-full p-0.5 text-text-secondary hover:bg-secondary hover:text-text-primary cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {composerFocused && (
          <div
            role="status"
            aria-live="polite"
            className="mb-2 flex items-center justify-between gap-2 rounded-full border border-accent/40 bg-accent-soft px-3 py-1 text-[11px] font-medium text-accent-soft-text"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <Keyboard className="h-3.5 w-3.5 shrink-0 text-accent" />
              {selectedCommunity.platform === "discord" ? (
                <DiscordIcon className="h-3.5 w-3.5 shrink-0 text-discord" />
              ) : (
                <TelegramIcon className="h-3.5 w-3.5 shrink-0 text-telegram" />
              )}
              <span className="truncate">
                Teclado aqui · Enviando para{" "}
                <strong>#{selectedChannel.name}</strong> ({selectedCommunity.name})
              </span>
            </span>
            <span className="h-2 w-2 shrink-0 rounded-full bg-accent animate-pulse" />
          </div>
        )}

        <div className="relative rounded-2xl border border-border-default bg-surface px-3.5 py-2.5 focus-within:border-accent focus-within:bg-primary focus-within:ring-2 focus-within:ring-accent/20">
          {emojiOpen && (
            <div className="absolute bottom-full left-0 mb-2 flex flex-wrap gap-1 rounded-2xl border border-border-default bg-primary p-2 shadow-[var(--shadow-modal)]">
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    setComposerText((prev) => `${prev}${emoji}`);
                    setEmojiOpen(false);
                    textareaRef.current?.focus();
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-xl text-base hover:bg-secondary cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,video/*,audio/*,.pdf,.txt,.csv,.zip,.json,.doc,.docx,.xls,.xlsx"
            onChange={handleFileInputChange}
            className="hidden"
          />

          <div className="flex items-end gap-2">
            <div className="flex items-center gap-1 pb-1">
              <button
                type="button"
                onClick={() => setEmojiOpen((prev) => !prev)}
                aria-label="Inserir emoji"
                title="Inserir emoji"
                className="flex h-8 w-8 items-center justify-center rounded-full text-text-secondary hover:bg-secondary hover:text-text-primary cursor-pointer"
              >
                <Smile className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => void handleSuggestReply()}
                disabled={suggesting}
                title="Sugerir resposta com IA"
                aria-label="Sugerir resposta com IA"
                className="flex h-8 w-8 items-center justify-center rounded-full text-accent hover:bg-accent-soft disabled:opacity-50 cursor-pointer"
              >
                <Sparkles
                  className={cn("h-4 w-4", suggesting && "animate-pulse")}
                />
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={hasUploadingAttachment || pendingAttachments.length >= 5}
                title="Anexar arquivo ou imagem (até 10 MB)"
                aria-label="Anexar arquivo ou imagem"
                className="flex h-8 w-8 items-center justify-center rounded-full text-text-secondary hover:bg-secondary hover:text-text-primary disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {hasUploadingAttachment ? (
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                ) : (
                  <Paperclip className="h-4 w-4" />
                )}
              </button>
            </div>

            <textarea
              ref={textareaRef}
              rows={1}
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              onFocus={() => {
                setComposerFocused(true);
                onComposerFocusChange?.(true);
              }}
              onBlur={() => {
                setComposerFocused(false);
                onComposerFocusChange?.(false);
              }}
              onKeyDown={handleTextareaKeyDown}
              onPaste={handleTextareaPaste}
              placeholder={`Responder em #${selectedChannel.name}...`}
              className="inbox-scroll max-h-36 min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-sm text-text-primary placeholder:text-text-secondary focus:outline-none"
            />

            <button
              type="submit"
              disabled={
                (!composerText.trim() && readyAttachments.length === 0) ||
                hasUploadingAttachment ||
                sending
              }
              aria-label="Enviar mensagem"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-text-on-dark transition-colors hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 px-1 text-[11px] text-text-secondary">
          <span
            className={cn(
              "truncate",
              composerFocused && "font-medium text-accent-soft-text"
            )}
          >
            {composerFocused
              ? `Enter envia agora para #${selectedChannel.name} · Shift+Enter para nova linha`
              : "Enter para enviar · Shift+Enter para nova linha"}
          </span>
          {composerText.length >= charWarnThreshold && (
            <span
              className={
                composerText.length > maxChars ? "text-error font-medium" : ""
              }
            >
              {composerText.length}/{maxChars}
            </span>
          )}
        </div>
      </form>

      {/* Preview de imagem em modal */}
      <Modal
        open={Boolean(previewImageUrl)}
        onClose={() => setPreviewImageUrl(null)}
        title="Pré-visualização do anexo"
        size="lg"
      >
        {previewImageUrl && (
          <div className="flex justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewImageUrl}
              alt="Anexo ampliado"
              className="max-h-[70vh] w-auto rounded-2xl object-contain"
            />
          </div>
        )}
      </Modal>
    </section>
  );
}

function MessageHoverActions({
  onReply,
  onCopy,
  onTranslate,
  onDelete,
  onModerate,
}: {
  onReply: () => void;
  onCopy: () => void;
  onTranslate?: () => void;
  onDelete?: () => void;
  onModerate?: () => void;
}) {
  return (
    <div className="inbox-transition flex shrink-0 items-center gap-0.5 rounded-full border border-border-default bg-primary px-1 py-0.5 opacity-0 shadow-[var(--shadow-card)] transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
      <button
        type="button"
        onClick={onReply}
        title="Responder"
        aria-label="Responder mensagem"
        className="rounded-full p-1.5 text-text-secondary hover:bg-secondary hover:text-text-primary cursor-pointer"
      >
        <Reply className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onCopy}
        title="Copiar"
        aria-label="Copiar mensagem"
        className="rounded-full p-1.5 text-text-secondary hover:bg-secondary hover:text-text-primary cursor-pointer"
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
      {onTranslate && (
        <button
          type="button"
          onClick={onTranslate}
          title="Traduzir para PT-BR"
          aria-label="Traduzir mensagem"
          className="rounded-full p-1.5 text-text-secondary hover:bg-accent-soft hover:text-accent cursor-pointer"
        >
          <Languages className="h-3.5 w-3.5" />
        </button>
      )}
      {onModerate && (
        <button
          type="button"
          onClick={onModerate}
          title="Moderar autor"
          aria-label="Moderar autor"
          className="rounded-full p-1.5 text-text-secondary hover:bg-accent-soft hover:text-accent cursor-pointer"
        >
          <ShieldAlert className="h-3.5 w-3.5" />
        </button>
      )}
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          title="Apagar mensagem"
          aria-label="Apagar mensagem"
          className="rounded-full p-1.5 text-text-secondary hover:bg-error-soft hover:text-error cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
