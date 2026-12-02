"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Ban,
  Check,
  MessageSquare,
  Plus,
  Radio,
  Tag,
  Trash2,
  UserX,
  Users,
  VolumeX,
  X,
} from "lucide-react";
import type { Channel, Community } from "@/lib/types/database";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, PlatformBadge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import type {
  CommunitySummaryStats,
  InboxIdentitySummary,
  ModerationActionHistoryItem,
} from "@/components/inbox/types";
import {
  formatRelativeTime,
  getAvatarTone,
  getInitials,
} from "@/components/inbox/utils";

type ModerationKind = "mute" | "kick" | "ban" | "unban" | "delete_recent";

interface MemberHistoryMessage {
  id: string;
  content: string;
  created_at: string;
  deleted_at: string | null;
  channels: { id: string; name: string } | null;
}

interface DetailsPanelProps {
  selectedChannel: Channel | null;
  selectedCommunity: Community | null;
  communityStats: CommunitySummaryStats | null;
  selectedIdentity: InboxIdentitySummary | null;
  onClearMember: () => void;
  onCloseDrawer?: () => void;
  className?: string;
}

const OUTBOX_KIND_LABEL: Record<string, string> = {
  mute: "Silenciamento",
  kick: "Expulsão",
  ban: "Banimento",
  unban: "Desbanimento",
  delete: "Apagar mensagem",
  role_add: "Cargo adicionado",
  role_remove: "Cargo removido",
  send: "Envio",
};

export function DetailsPanel({
  selectedChannel,
  selectedCommunity,
  communityStats,
  selectedIdentity,
  onClearMember,
  onCloseDrawer,
  className,
}: DetailsPanelProps) {
  const { toast } = useToast();
  const supabase = useMemo(() => createClient(), []);

  const [loadingDetail, setLoadingDetail] = useState(false);
  const [notesDraft, setNotesDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState<string[]>([]);
  const [newTag, setNewTag] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesSavedAt, setNotesSavedAt] = useState<string | null>(null);

  const [memberMessages, setMemberMessages] = useState<MemberHistoryMessage[]>(
    []
  );
  const [modHistory, setModHistory] = useState<ModerationActionHistoryItem[]>(
    []
  );

  const [modModal, setModModal] = useState<ModerationKind | null>(null);
  const [modReason, setModReason] = useState("");
  const [modDuration, setModDuration] = useState("10");
  const [modSubmitting, setModSubmitting] = useState(false);

  const loadMemberDetail = useCallback(
    async (identity: InboxIdentitySummary) => {
      setLoadingDetail(true);
      setNotesSavedAt(null);
      try {
        const [personRes, modRes] = await Promise.all([
          fetch(`/api/people/${identity.person_id}`),
          supabase
            .from("outbox")
            .select("id, kind, status, error, created_at, payload")
            .eq("community_id", selectedCommunity?.id ?? "")
            .in("kind", ["mute", "kick", "ban", "unban", "delete", "role_add", "role_remove"])
            .order("created_at", { ascending: false })
            .limit(20),
        ]);

        if (personRes.ok) {
          const data = (await personRes.json()) as {
            person?: { notes?: string; tags?: string[] };
            messages?: MemberHistoryMessage[];
          };
          setNotesDraft(data.person?.notes ?? identity.people?.notes ?? "");
          setTagsDraft(data.person?.tags ?? identity.people?.tags ?? []);
          setMemberMessages((data.messages ?? []).slice(0, 6));
        }

        if (modRes.data) {
          const filtered = (modRes.data as ModerationActionHistoryItem[]).filter(
            (row) => row.payload?.identity_id === identity.id
          );
          setModHistory(filtered.slice(0, 6));
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [selectedCommunity?.id, supabase]
  );

  useEffect(() => {
    if (!selectedIdentity) return;
    setNotesDraft(selectedIdentity.people?.notes ?? "");
    setTagsDraft(selectedIdentity.people?.tags ?? []);
    void loadMemberDetail(selectedIdentity);
  }, [selectedIdentity, loadMemberDetail]);

  async function savePersonPatch(nextNotes: string, nextTags: string[]) {
    if (!selectedIdentity?.person_id) return;
    try {
      setSavingNotes(true);
      const res = await fetch(`/api/people/${selectedIdentity.person_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: nextNotes, tags: nextTags }),
      });
      if (!res.ok) throw new Error("Falha ao salvar.");
      setNotesSavedAt(
        new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        })
      );
    } catch {
      toast({
        type: "error",
        title: "Erro ao salvar alterações do membro",
      });
    } finally {
      setSavingNotes(false);
    }
  }

  async function handleAddTag() {
    const clean = newTag.trim();
    if (!clean) return;
    if (tagsDraft.includes(clean)) {
      setNewTag("");
      return;
    }
    const updated = [...tagsDraft, clean];
    setTagsDraft(updated);
    setNewTag("");
    await savePersonPatch(notesDraft, updated);
  }

  async function handleRemoveTag(tagToRemove: string) {
    const updated = tagsDraft.filter((t) => t !== tagToRemove);
    setTagsDraft(updated);
    await savePersonPatch(notesDraft, updated);
  }

  async function handleConfirmModeration() {
    if (!modModal || !selectedIdentity || !selectedCommunity) return;

    try {
      setModSubmitting(true);

      if (modModal === "delete_recent") {
        const { data: recentMsgs } = await supabase
          .from("messages")
          .select("id, channel_id, external_message_id")
          .eq("identity_id", selectedIdentity.id)
          .is("deleted_at", null)
          .not("external_message_id", "is", null)
          .order("created_at", { ascending: false })
          .limit(5);

        const targets = recentMsgs ?? [];
        if (targets.length === 0) {
          toast({
            type: "info",
            title: "Nenhuma mensagem recente para apagar",
          });
          setModModal(null);
          return;
        }

        await Promise.all(
          targets.map((m) =>
            fetch("/api/outbox", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                kind: "delete",
                communityId: selectedCommunity.id,
                channelId: m.channel_id,
                messageId: m.id,
              }),
            })
          )
        );

        toast({
          type: "success",
          title: `Solicitada exclusão de ${targets.length} mensagem(ns)`,
        });
        setModModal(null);
        return;
      }

      const res = await fetch("/api/outbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: modModal,
          communityId: selectedCommunity.id,
          channelId: selectedChannel?.id ?? null,
          identityId: selectedIdentity.id,
          reason: modReason.trim() || undefined,
          ...(modModal === "mute"
            ? { durationMinutes: Number(modDuration) || 10 }
            : {}),
        }),
      });

      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao aplicar moderação.");

      toast({
        type: "success",
        title: "Ação de moderação registrada",
        description:
          selectedCommunity.platform === "telegram"
            ? "Executada no Telegram."
            : "Enfileirada para o worker do Discord.",
      });
      setModModal(null);
      setModReason("");
      await loadMemberDetail(selectedIdentity);
    } catch (err) {
      toast({
        type: "error",
        title: "Falha na moderação",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setModSubmitting(false);
    }
  }

  return (
    <aside
      aria-label="Detalhes do canal e membro"
      className={cn(
        "flex h-full min-h-0 flex-col border-l border-border-default bg-primary",
        className
      )}
    >
      {/* Topo */}
      <div className="flex shrink-0 items-center justify-between border-b border-border-default px-4 py-3.5">
        <span className="text-sm font-medium text-text-primary">
          {selectedIdentity ? "Detalhes do membro" : "Resumo do canal"}
        </span>
        <div className="flex items-center gap-1.5">
          {selectedIdentity && (
            <button
              type="button"
              onClick={onClearMember}
              className="rounded-full px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent-soft cursor-pointer"
            >
              Ver canal
            </button>
          )}
          {onCloseDrawer && (
            <IconButton
              size="sm"
              variant="secondary"
              label="Fechar painel de detalhes"
              onClick={onCloseDrawer}
            >
              <X className="h-4 w-4" />
            </IconButton>
          )}
        </div>
      </div>

      {/* Conteúdo rolável */}
      <div className="inbox-scroll flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
        {!selectedIdentity ? (
          selectedChannel && selectedCommunity ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-border-default bg-surface p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <PlatformBadge platform={selectedCommunity.platform} />
                  <Badge
                    variant={
                      selectedCommunity.bot_status === "online"
                        ? "success"
                        : selectedCommunity.bot_status === "error"
                          ? "error"
                          : "neutral"
                    }
                  >
                    {selectedCommunity.bot_status === "online"
                      ? "Bot online"
                      : selectedCommunity.bot_status === "error"
                        ? "Bot com erro"
                        : "Bot offline"}
                  </Badge>
                </div>

                <div>
                  <p className="text-base font-medium text-text-primary">
                    #{selectedChannel.name}
                  </p>
                  <p className="text-xs text-text-secondary">
                    {selectedCommunity.name}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-border-default bg-surface p-3.5">
                  <div className="flex items-center gap-1.5 text-xs text-text-secondary">
                    <Users className="h-3.5 w-3.5" />
                    <span>Membros</span>
                  </div>
                  <p className="mt-2 font-display text-2xl font-normal text-text-primary">
                    {(communityStats?.memberCount ?? 0).toLocaleString("pt-BR")}
                  </p>
                </div>

                <div className="rounded-2xl border border-border-default bg-surface p-3.5">
                  <div className="flex items-center gap-1.5 text-xs text-text-secondary">
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>Hoje</span>
                  </div>
                  <p className="mt-2 font-display text-2xl font-normal text-text-primary">
                    {(communityStats?.messagesToday ?? 0).toLocaleString("pt-BR")}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-dashed border-border-default p-4 text-xs text-text-secondary">
                Clique no avatar ou nome de qualquer participante no chat para
                editar tags, notas e aplicar moderação rápida.
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Radio className="mb-2 h-6 w-6 text-text-secondary" />
              <p className="text-sm font-medium text-text-primary">
                Selecione uma conversa
              </p>
              <p className="mt-1 text-xs text-text-secondary">
                Os detalhes do canal ou do membro aparecerão aqui.
              </p>
            </div>
          )
        ) : (
          <div className="space-y-5">
            {/* Cabeçalho do membro */}
            <div className="flex items-center gap-3.5">
              <div
                className={cn(
                  "flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full text-base font-medium",
                  getAvatarTone(selectedIdentity.external_user_id)
                )}
              >
                {selectedIdentity.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={selectedIdentity.avatar_url}
                    alt={selectedIdentity.people?.display_name ?? "Avatar"}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  getInitials(
                    selectedIdentity.people?.display_name ??
                      selectedIdentity.username ??
                      "Membro"
                  )
                )}
              </div>

              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-medium text-text-primary">
                  {selectedIdentity.people?.display_name ?? "Membro"}
                </p>
                <p className="truncate text-xs text-text-secondary">
                  {selectedIdentity.username
                    ? `@${selectedIdentity.username}`
                    : `ID ${selectedIdentity.external_user_id}`}
                </p>
                <div className="mt-1.5">
                  <PlatformBadge platform={selectedIdentity.platform} />
                </div>
              </div>
            </div>

            {/* Datas e contagem */}
            <div className="grid grid-cols-3 gap-2 rounded-2xl border border-border-default bg-surface p-3 text-xs">
              <div>
                <p className="text-text-secondary">Desde</p>
                <p className="mt-0.5 font-medium text-text-primary">
                  {new Date(selectedIdentity.first_seen_at).toLocaleDateString(
                    "pt-BR",
                    { day: "2-digit", month: "2-digit", year: "2-digit" }
                  )}
                </p>
              </div>
              <div>
                <p className="text-text-secondary">Atividade</p>
                <p className="mt-0.5 font-medium text-text-primary">
                  {formatRelativeTime(selectedIdentity.last_seen_at)}
                </p>
              </div>
              <div>
                <p className="text-text-secondary">Msgs</p>
                <p className="mt-0.5 font-medium text-text-primary">
                  {memberMessages.length}
                </p>
              </div>
            </div>

            {/* Tags editáveis */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-text-secondary">Tags</p>
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Tag className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-secondary" />
                  <input
                    type="text"
                    placeholder="Adicionar tag..."
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleAddTag();
                      }
                    }}
                    className="h-9 w-full rounded-xl border border-border-default bg-surface pl-8 pr-3 text-xs text-text-primary placeholder:text-text-secondary focus:border-accent focus:bg-primary focus:outline-none"
                  />
                </div>
                <IconButton
                  size="sm"
                  variant="secondary"
                  label="Adicionar tag"
                  onClick={() => void handleAddTag()}
                >
                  <Plus className="h-3.5 w-3.5" />
                </IconButton>
              </div>

              {tagsDraft.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {tagsDraft.map((tag) => (
                    <Badge key={tag} variant="primary" className="pr-1.5">
                      {tag}
                      <button
                        type="button"
                        onClick={() => void handleRemoveTag(tag)}
                        aria-label={`Remover tag ${tag}`}
                        className="rounded-full p-0.5 hover:bg-primary/20 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            {/* Notas (salva ao sair do campo) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-text-secondary">Notas</span>
                <span className="text-[11px] text-text-secondary">
                  {savingNotes ? (
                    "Salvando..."
                  ) : notesSavedAt ? (
                    <span className="inline-flex items-center gap-1 text-success">
                      <Check className="h-3 w-3" /> Salvo às {notesSavedAt}
                    </span>
                  ) : (
                    "Salva ao sair do campo"
                  )}
                </span>
              </div>
              <textarea
                rows={3}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                onBlur={() => void savePersonPatch(notesDraft, tagsDraft)}
                placeholder="Anotações da equipe sobre este membro..."
                className="w-full resize-none rounded-2xl border border-border-default bg-surface p-3 text-xs text-text-primary placeholder:text-text-secondary focus:border-accent focus:bg-primary focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </div>

            {/* Ações de moderação */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-text-secondary">
                Moderação
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<VolumeX className="h-3.5 w-3.5" />}
                  onClick={() => setModModal("mute")}
                  className="h-9 px-3 text-xs"
                >
                  Silenciar
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<UserX className="h-3.5 w-3.5" />}
                  onClick={() => setModModal("kick")}
                  className="h-9 px-3 text-xs"
                >
                  Expulsar
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  leftIcon={<Ban className="h-3.5 w-3.5" />}
                  onClick={() => setModModal("ban")}
                  className="h-9 px-3 text-xs"
                >
                  Banir
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => setModModal("delete_recent")}
                  className="h-9 px-3 text-xs"
                >
                  Limpar msgs
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Check className="h-3.5 w-3.5" />}
                  onClick={() => setModModal("unban")}
                  className="col-span-2 h-9 px-3 text-xs"
                >
                  Desbanir membro
                </Button>
              </div>
            </div>

            {/* Últimas mensagens dele */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-text-secondary">
                Últimas mensagens
              </p>
              {loadingDetail ? (
                <div className="space-y-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : memberMessages.length === 0 ? (
                <p className="text-xs text-text-secondary">
                  Nenhuma mensagem recente registrada.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {memberMessages.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-xl border border-border-default bg-surface px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between text-[11px] text-text-secondary">
                        <span>#{m.channels?.name ?? "canal"}</span>
                        <span>{formatRelativeTime(m.created_at)}</span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-text-primary">
                        {m.deleted_at ? (
                          <em className="text-text-secondary">
                            Mensagem apagada
                          </em>
                        ) : (
                          m.content
                        )}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Histórico de ações */}
            {modHistory.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-text-secondary">
                  Histórico de moderação
                </p>
                <div className="space-y-1.5">
                  {modHistory.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border-default px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-text-primary">
                          {OUTBOX_KIND_LABEL[item.kind] ?? item.kind}
                        </p>
                        {item.error && (
                          <p className="truncate text-[11px] text-error">
                            {item.error}
                          </p>
                        )}
                      </div>
                      <Badge
                        variant={
                          item.status === "sent"
                            ? "success"
                            : item.status === "failed"
                              ? "error"
                              : "warning"
                        }
                      >
                        {item.status === "sent"
                          ? "Aplicado"
                          : item.status === "failed"
                            ? "Falhou"
                            : "Na fila"}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal de confirmação de moderação */}
      <Modal
        open={Boolean(modModal)}
        onClose={() => setModModal(null)}
        title={
          modModal === "ban"
            ? "Confirmar banimento"
            : modModal === "unban"
              ? "Confirmar desbanimento"
              : modModal === "kick"
                ? "Confirmar expulsão"
                : modModal === "delete_recent"
                  ? "Apagar mensagens recentes"
                  : "Confirmar silenciamento"
        }
        description={`Ação aplicada em ${
          selectedIdentity?.people?.display_name ??
          selectedIdentity?.username ??
          "este membro"
        }.`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModModal(null)}>
              Cancelar
            </Button>
            <Button
              variant={
                modModal === "ban" || modModal === "delete_recent"
                  ? "danger"
                  : "primary"
              }
              loading={modSubmitting}
              onClick={() => void handleConfirmModeration()}
            >
              Confirmar
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {modModal === "delete_recent" ? (
            <p className="text-sm text-text-secondary">
              As últimas 5 mensagens enviadas por este membro serão apagadas na
              plataforma via fila de moderação.
            </p>
          ) : (
            <>
              {modModal === "mute" && (
                <Input
                  label="Duração (minutos)"
                  type="number"
                  min={1}
                  max={40320}
                  value={modDuration}
                  onChange={(e) => setModDuration(e.target.value)}
                />
              )}

              <Input
                label="Motivo (opcional)"
                placeholder="Ex.: Spam no chat durante a live"
                value={modReason}
                onChange={(e) => setModReason(e.target.value)}
              />
            </>
          )}
        </div>
      </Modal>
    </aside>
  );
}
