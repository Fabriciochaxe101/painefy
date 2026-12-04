"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Ban,
  Download,
  Plus,
  Search,
  Tag,
  Trash2,
  UserX,
  Users as UsersIcon,
  VolumeX,
  X,
} from "lucide-react";
import type { Platform } from "@/lib/config";
import { ROUTES } from "@/lib/routes";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Textarea } from "@/components/ui/Input";
import { Badge, PlatformBadge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";

interface PersonIdentity {
  id: string;
  community_id: string;
  platform: Platform;
  external_user_id: string;
  username: string | null;
  avatar_url: string | null;
  status?: "active" | "banned" | "left" | "kicked";
  first_seen_at: string;
  last_seen_at: string;
  communities: {
    id: string;
    name: string;
    platform: Platform;
  } | null;
}

interface PersonRow {
  id: string;
  workspace_id: string;
  display_name: string;
  avatar_url: string | null;
  notes: string;
  tags: string[];
  created_at: string;
  identities: PersonIdentity[];
}

interface HistoryMessage {
  id: string;
  content: string;
  direction: "in" | "out";
  created_at: string;
  deleted_at: string | null;
  channels: { id: string; name: string } | null;
  communities: { id: string; name: string; platform: Platform } | null;
}

export function MembersClient({
  initialQuery = "",
}: {
  initialQuery?: string;
}) {
  const { toast } = useToast();

  const [people, setPeople] = useState<PersonRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(initialQuery);
  const [platform, setPlatform] = useState<"all" | Platform>("all");

  const [selectedPerson, setSelectedPerson] = useState<PersonRow | null>(null);
  const [history, setHistory] = useState<HistoryMessage[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [notesDraft, setNotesDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState<string[]>([]);
  const [newTag, setNewTag] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);

  const [modConfirm, setModConfirm] = useState<{
    action: "mute" | "kick" | "ban" | "unban";
    identity: PersonIdentity;
  } | null>(null);
  const [modReason, setModReason] = useState("");
  const [modDuration, setModDuration] = useState("10");
  const [modSending, setModSending] = useState(false);

  const [eraseOpen, setEraseOpen] = useState(false);
  const [erasing, setErasing] = useState(false);

  async function handleErasePersonData() {
    if (!selectedPerson) return;
    try {
      setErasing(true);
      const res = await fetch(`/api/people/${selectedPerson.id}/erase`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Solicitação no painel (LGPD)" }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao apagar dados.");

      toast({
        type: "success",
        title: "Dados do membro anonimizados",
        description: "Identidade anonimizada e mensagens/anexos removidos.",
      });
      setEraseOpen(false);
      setSelectedPerson(null);
      await loadPeople();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao apagar dados",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setErasing(false);
    }
  }

  const loadPeople = useCallback(async (swr = false) => {
    const cleanQ = search.trim();
    const cacheKey = `members:${platform}:${cleanQ.toLowerCase()}`;
    if (swr) {
      const hit = readPanelCache<PersonRow[]>(cacheKey, 45_000);
      if (hit) {
        setPeople(hit.data);
        setLoading(false);
        if (hit.isFresh) return;
      } else {
        setLoading(true);
      }
    }
    try {
      const params = new URLSearchParams();
      if (cleanQ) params.set("q", cleanQ);
      if (platform !== "all") params.set("platform", platform);

      const res = await fetch(`/api/people?${params.toString()}`, { cache: "no-store" });
      const data = (await res.json()) as {
        people?: PersonRow[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Erro ao buscar membros.");
      const list = data.people ?? [];
      setPeople(list);
      writePanelCache(cacheKey, list);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao carregar membros",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [search, platform, toast]);

  useEffect(() => {
    const cleanQ = search.trim();
    const hit = readPanelCache<PersonRow[]>(`members:${platform}:${cleanQ.toLowerCase()}`, 45_000);
    if (hit) {
      setPeople(hit.data);
      setLoading(false);
      if (hit.isFresh) return;
    }
    const timer = window.setTimeout(() => {
      void loadPeople(true);
    }, hit ? 0 : 200);
    return () => window.clearTimeout(timer);
  }, [loadPeople, platform, search]);

  async function openPersonDetail(person: PersonRow) {
    setSelectedPerson(person);
    setNotesDraft(person.notes ?? "");
    setTagsDraft(person.tags ?? []);
    setLoadingDetail(true);

    try {
      const res = await fetch(`/api/people/${person.id}`);
      const data = (await res.json()) as {
        person?: PersonRow;
        messages?: HistoryMessage[];
      };
      if (res.ok && data.person) {
        setSelectedPerson(data.person);
        setNotesDraft(data.person.notes ?? "");
        setTagsDraft(data.person.tags ?? []);
        setHistory(data.messages ?? []);
      }
    } catch {
      // Mantém dados básicos se falhar histórico
    } finally {
      setLoadingDetail(false);
    }
  }

  function addTag() {
    const clean = newTag.trim();
    if (!clean) return;
    if (!tagsDraft.includes(clean)) {
      setTagsDraft((prev) => [...prev, clean]);
    }
    setNewTag("");
  }

  async function savePersonDetails() {
    if (!selectedPerson) return;
    try {
      setSavingNotes(true);
      const res = await fetch(`/api/people/${selectedPerson.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          notes: notesDraft,
          tags: tagsDraft,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao salvar alterações.");

      toast({ type: "success", title: "Perfil atualizado" });
      setPeople((prev) =>
        prev.map((p) =>
          p.id === selectedPerson.id
            ? { ...p, notes: notesDraft, tags: tagsDraft }
            : p
        )
      );
    } catch (err) {
      toast({
        type: "error",
        title: "Não foi possível salvar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingNotes(false);
    }
  }

  async function confirmModeration() {
    if (!modConfirm) return;
    try {
      setModSending(true);
      const res = await fetch("/api/outbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: modConfirm.action,
          communityId: modConfirm.identity.community_id,
          identityId: modConfirm.identity.id,
          reason: modReason.trim() || undefined,
          ...(modConfirm.action === "mute"
            ? { durationMinutes: Number(modDuration) || 10 }
            : {}),
        }),
      });

      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Falha ao aplicar moderação.");

      toast({
        type: "success",
        title: "Ação enviada",
        description:
          modConfirm.identity.platform === "telegram"
            ? "Moderação aplicada no Telegram."
            : "Enfileirada para o worker do Discord.",
      });
      setModConfirm(null);
      setModReason("");
    } catch (err) {
      toast({
        type: "error",
        title: "Erro na moderação",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setModSending(false);
    }
  }

  const getLastSeen = useMemo(() => {
    return (p: PersonRow): string => {
      if (!p.identities || p.identities.length === 0) return p.created_at;
      return [...p.identities].sort(
        (a, b) =>
          new Date(b.last_seen_at).getTime() -
          new Date(a.last_seen_at).getTime()
      )[0].last_seen_at;
    };
  }, []);

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="heading-page text-text-primary">Membros</h1>
          <p className="mt-2 text-base text-text-secondary">
            Busque participantes, organize tags e aplique ações de moderação.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <HelpButton tutorialId="members-crm" label="Como gerenciar?" />
          {(["all", "discord", "telegram"] as const).map((plat) => (
            <button
              key={plat}
              type="button"
              onClick={() => setPlatform(plat)}
              className={`rounded-full px-5 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                platform === plat
                  ? "bg-accent text-text-on-dark"
                  : "border border-border-default bg-primary text-text-secondary hover:text-text-primary"
              }`}
            >
              {plat === "all" && "Todas"}
              {plat === "discord" && "Discord"}
              {plat === "telegram" && "Telegram"}
            </button>
          ))}
        </div>
      </div>

      <Card padding="sm" data-tour="members-search">
        <Input
          placeholder="Buscar por nome, @usuario ou tag..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          leftIcon={<Search className="h-4 w-4" />}
        />
      </Card>

      {loading ? (
        <Card padding="md" className="space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </Card>
      ) : people.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<UsersIcon className="h-7 w-7" />}
            title="Nenhum membro encontrado"
            description="Quando os participantes enviarem mensagens no Discord ou Telegram, os perfis aparecerão automaticamente aqui."
            action={
              <Link href={ROUTES.inbox}>
                <Button variant="secondary">Ir para a Inbox</Button>
              </Link>
            }
          />
        </Card>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="h-[52px] border-b border-border-default bg-surface text-xs font-medium uppercase tracking-wider text-text-secondary">
                  <th className="px-6">Membro</th>
                  <th className="px-6">Plataformas</th>
                  <th className="px-6">Tags</th>
                  <th className="px-6">Última atividade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {people.map((person) => {
                  const lastSeen = getLastSeen(person);
                  return (
                    <tr
                      key={person.id}
                      onClick={() => openPersonDetail(person)}
                      className="h-[60px] transition-colors hover:bg-surface cursor-pointer"
                    >
                      <td className="px-6 py-3">
                        <div className="flex items-center gap-3.5">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent-soft text-xs font-medium text-accent-soft-text">
                            {person.avatar_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={person.avatar_url}
                                alt={person.display_name}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              person.display_name.slice(0, 2).toUpperCase()
                            )}
                          </div>
                          <div>
                            <p className="text-base font-medium text-text-primary">
                              {person.display_name}
                            </p>
                            {person.identities[0]?.username && (
                              <p className="text-sm text-text-secondary">
                                @{person.identities[0].username}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-6 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {Array.from(
                            new Set(person.identities.map((i) => i.platform))
                          ).map((plat) => (
                            <PlatformBadge key={plat} platform={plat} />
                          ))}
                        </div>
                      </td>

                      <td className="px-6 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {(person.tags ?? []).length === 0 ? (
                            <span className="text-sm text-text-secondary">
                              —
                            </span>
                          ) : (
                            person.tags.map((t) => (
                              <Badge key={t} variant="neutral">
                                {t}
                              </Badge>
                            ))
                          )}
                        </div>
                      </td>

                      <td className="px-6 py-3 text-sm text-text-secondary">
                        {new Date(lastSeen).toLocaleString("pt-BR")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Modal de detalhe do membro */}
      <Modal
        open={Boolean(selectedPerson)}
        onClose={() => setSelectedPerson(null)}
        title={selectedPerson?.display_name ?? "Detalhes do membro"}
        description="Histórico de mensagens, anotações internas e moderação."
        size="lg"
      >
        {selectedPerson && (
          <div className="flex flex-col gap-6 max-h-[70vh] overflow-y-auto pr-1">
            {/* Identidades e botões de moderação por comunidade */}
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Contas conectadas e moderação
              </p>

              {selectedPerson.identities.map((id) => (
                <div
                  key={id.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-3.5"
                >
                  <div className="flex items-center gap-2.5">
                    <PlatformBadge platform={id.platform} />
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-[var(--text-primary)]">
                          {id.communities?.name ?? "Comunidade"}
                        </p>
                        {id.status === "banned" && (
                          <Badge variant="error">Banido</Badge>
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {id.username ? `@${id.username}` : id.external_user_id}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon={<VolumeX className="h-3.5 w-3.5" />}
                      onClick={() =>
                        setModConfirm({ action: "mute", identity: id })
                      }
                    >
                      Silenciar
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon={<UserX className="h-3.5 w-3.5" />}
                      onClick={() =>
                        setModConfirm({ action: "kick", identity: id })
                      }
                    >
                      Expulsar
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      leftIcon={<Ban className="h-3.5 w-3.5" />}
                      onClick={() =>
                        setModConfirm({ action: "ban", identity: id })
                      }
                    >
                      Banir
                    </Button>
                    {id.status === "banned" && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          setModConfirm({ action: "unban", identity: id })
                        }
                      >
                        Desbanir
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Tags e Notas */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <label className="text-sm font-medium text-[var(--text-primary)]">
                  Tags
                </label>
                <div className="flex gap-2">
                  <Input
                    placeholder="Ex.: VIP, Sub, Moderador"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTag();
                      }
                    }}
                    leftIcon={<Tag className="h-4 w-4" />}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={addTag}
                    aria-label="Adicionar tag"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {tagsDraft.map((tag) => (
                    <Badge key={tag} variant="primary" className="pr-1.5">
                      {tag}
                      <button
                        type="button"
                        onClick={() =>
                          setTagsDraft((prev) => prev.filter((t) => t !== tag))
                        }
                        className="rounded-full p-0.5 hover:bg-black/10 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <Textarea
                  label="Notas da equipe"
                  placeholder="Anotações internas sobre este membro..."
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-default pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => {
                    window.location.href = `/api/people/${selectedPerson.id}/export`;
                  }}
                >
                  Exportar dados (JSON)
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-error hover:bg-error-soft"
                  leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => setEraseOpen(true)}
                >
                  Apagar dados (LGPD)
                </Button>
              </div>

              <Button
                variant="primary"
                size="sm"
                loading={savingNotes}
                onClick={savePersonDetails}
              >
                Salvar notas e tags
              </Button>
            </div>

            {/* Histórico recente */}
            <div className="space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Mensagens recentes
              </p>

              {loadingDetail ? (
                <div className="space-y-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : history.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--border-default)] p-4 text-center text-xs text-[var(--text-secondary)]">
                  Nenhuma mensagem registrada no histórico deste membro.
                </p>
              ) : (
                <div className="space-y-2">
                  {history.map((msg) => (
                    <div
                      key={msg.id}
                      className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs"
                    >
                      <div className="mb-1 flex items-center justify-between gap-2 text-[var(--text-secondary)]">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {msg.communities?.name ?? "Comunidade"} · #
                          {msg.channels?.name ?? "canal"}
                        </span>
                        <span>
                          {new Date(msg.created_at).toLocaleString("pt-BR")}
                        </span>
                      </div>
                      <p className="text-sm text-[var(--text-primary)]">
                        {msg.deleted_at ? (
                          <em className="opacity-60">Mensagem apagada</em>
                        ) : (
                          msg.content
                        )}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Modal de confirmação de moderação */}
      <Modal
        open={Boolean(modConfirm)}
        onClose={() => setModConfirm(null)}
        title={
          modConfirm?.action === "ban"
            ? "Banir membro"
            : modConfirm?.action === "unban"
              ? "Desbanir membro"
              : modConfirm?.action === "kick"
                ? "Expulsar membro"
                : "Silenciar membro"
        }
        description={`Você está prestes a aplicar "${
          modConfirm?.action === "ban"
            ? "Banimento"
            : modConfirm?.action === "unban"
              ? "Desbanimento"
              : modConfirm?.action === "kick"
                ? "Expulsão"
                : "Silenciamento"
        }" em ${selectedPerson?.display_name ?? "membro"}.`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModConfirm(null)}>
              Cancelar
            </Button>
            <Button
              variant={modConfirm?.action === "ban" ? "danger" : "primary"}
              loading={modSending}
              onClick={confirmModeration}
            >
              Confirmar
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {modConfirm?.action === "mute" && (
            <Input
              label="Duração em minutos"
              type="number"
              min={1}
              max={40320}
              value={modDuration}
              onChange={(e) => setModDuration(e.target.value)}
            />
          )}
          <Input
            label="Motivo (opcional)"
            placeholder="Ex.: Quebra das regras do chat"
            value={modReason}
            onChange={(e) => setModReason(e.target.value)}
          />
        </div>
      </Modal>

      {/* Modal de confirmação de exclusão LGPD */}
      <Modal
        open={eraseOpen}
        onClose={() => setEraseOpen(false)}
        title="Apagar dados pessoais (LGPD)"
        description={`Anonimizar "${selectedPerson?.display_name ?? "membro"}" e excluir permanentemente suas mensagens e mídias?`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEraseOpen(false)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={erasing}
              onClick={handleErasePersonData}
            >
              Confirmar exclusão
            </Button>
          </>
        }
      >
        <p className="text-sm text-text-secondary">
          Esta ação remove todo o histórico de mensagens e anexos no Storage,
          anonimiza as identidades do titular e preserva apenas o registro
          mínimo em auditoria de que houve exclusão.
        </p>
      </Modal>
    </div>
  );
}
