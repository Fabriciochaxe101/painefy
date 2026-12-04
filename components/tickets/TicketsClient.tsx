"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  MessageSquare,
  Plus,
  Ticket,
} from "lucide-react";
import type { Platform } from "@/lib/config";
import { ROUTES } from "@/lib/routes";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Badge, PlatformBadge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";
import { ConfigTestButton } from "@/components/help/ConfigTestButton";

interface TicketRow {
  id: string;
  title: string;
  status: "open" | "closed";
  channel_id: string | null;
  transcript: string | null;
  created_at: string;
  closed_at: string | null;
  communities: { name: string; platform: Platform } | null;
  people: { display_name: string } | null;
  channels: { id: string; name: string } | null;
}

interface CommunityOption {
  id: string;
  name: string;
  platform: Platform;
}

export function TicketsClient() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [communities, setCommunities] = useState<CommunityOption[]>([]);
  const [filter, setFilter] = useState<"all" | "open" | "closed">("open");
  const [closingId, setClosingId] = useState<string | null>(null);
  const [transcriptTicket, setTranscriptTicket] = useState<TicketRow | null>(
    null
  );

  // Novo ticket manual
  const [createOpen, setCreateOpen] = useState(false);
  const [newCommunityId, setNewCommunityId] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);

  const loadTickets = useCallback(async (swr = false) => {
    const cacheKey = "tickets";
    if (swr) {
      const hit = readPanelCache<{
        tickets?: TicketRow[];
        communities?: CommunityOption[];
      }>(cacheKey, 30_000);
      if (hit) {
        setTickets(hit.data.tickets ?? []);
        setCommunities(hit.data.communities ?? []);
        setLoading(false);
        if (hit.isFresh) return;
      }
    }
    try {
      const res = await fetch("/api/tickets", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao carregar tickets.");
      setTickets(data.tickets ?? []);
      setCommunities(data.communities ?? []);
      writePanelCache(cacheKey, data);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao carregar tickets",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadTickets(true);
  }, [loadTickets]);

  const filtered = useMemo(() => {
    if (filter === "all") return tickets;
    return tickets.filter((t) => t.status === filter);
  }, [tickets, filter]);

  async function handleCloseTicket(id: string) {
    setClosingId(id);
    try {
      const res = await fetch(`/api/tickets/${id}/close`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao fechar ticket.");
      toast({
        type: "success",
        title: "Ticket fechado e transcript salvo!",
      });
      await loadTickets();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao fechar ticket",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setClosingId(null);
    }
  }

  async function handleCreateManual(e: FormEvent) {
    e.preventDefault();
    const cid = newCommunityId || communities[0]?.id;
    if (!cid) return;
    setCreating(true);
    try {
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ communityId: cid, title: newTitle }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao criar ticket.");
      toast({ type: "success", title: "Ticket criado!" });
      setCreateOpen(false);
      setNewTitle("");
      await loadTickets();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao criar ticket",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-64 rounded-2xl" />
        <Skeleton className="h-56 rounded-3xl" />
      </div>
    );
  }

  const openCount = tickets.filter((t) => t.status === "open").length;
  const closedCount = tickets.filter((t) => t.status === "closed").length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4" data-tour="tickets-header">
        <div>
          <h1 className="heading-page text-text-primary">Tickets</h1>
          <p className="mt-1 text-base text-text-secondary">
            Atendimentos abertos via botão “Abrir ticket” ou comando !ticket no Discord.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <HelpButton tutorialId="tickets-workflow" label="Como funciona?" />
          <ConfigTestButton targetType="ticket" />
          <div className="inline-flex rounded-full border border-border-default bg-surface p-1">
            <button
              type="button"
              onClick={() => setFilter("open")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                filter === "open"
                  ? "bg-accent text-text-on-dark"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Abertos ({openCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter("closed")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                filter === "closed"
                  ? "bg-accent text-text-on-dark"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Fechados ({closedCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                filter === "all"
                  ? "bg-accent text-text-on-dark"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Todos
            </button>
          </div>

          <Button
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => setCreateOpen(true)}
          >
            Novo ticket
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Ticket className="h-6 w-6" />}
          title="Nenhum ticket encontrado"
          description="Publique o botão Abrir ticket em Automações ou peça para membros digitarem !ticket no Discord."
          action={
            <Link href={ROUTES.automacoes}>
              <Button variant="secondary">Configurar botão de ticket</Button>
            </Link>
          }
        />
      ) : (
        <div className="grid gap-3">
          {filtered.map((t) => (
            <Card
              key={t.id}
              className="flex flex-wrap items-center justify-between gap-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-medium text-text-primary">
                    {t.title}
                  </span>
                  <Badge variant={t.status === "open" ? "success" : "neutral"}>
                    {t.status === "open" ? "Aberto" : "Fechado"}
                  </Badge>
                  {t.communities && (
                    <PlatformBadge platform={t.communities.platform} />
                  )}
                </div>
                <p className="text-xs text-text-secondary">
                  Membro:{" "}
                  <strong className="font-medium text-text-primary">
                    {t.people?.display_name ?? "Não identificado"}
                  </strong>{" "}
                  · Canal: {t.channels ? `#${t.channels.name}` : "—"} · Aberto em{" "}
                  {new Date(t.created_at).toLocaleString("pt-BR")}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {t.channel_id && (
                  <Link
                    href={`${ROUTES.inbox}?channelId=${encodeURIComponent(t.channel_id)}`}
                  >
                    <Button
                      size="sm"
                      variant="secondary"
                      leftIcon={<MessageSquare className="h-4 w-4" />}
                      rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
                    >
                      Responder no Inbox
                    </Button>
                  </Link>
                )}

                {t.status === "open" ? (
                  <Button
                    size="sm"
                    loading={closingId === t.id}
                    leftIcon={<CheckCircle2 className="h-4 w-4" />}
                    onClick={() => void handleCloseTicket(t.id)}
                  >
                    Fechar e salvar transcript
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={<FileText className="h-4 w-4" />}
                    onClick={() => setTranscriptTicket(t)}
                  >
                    Ver transcript
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Modal Transcript */}
      <Modal
        open={Boolean(transcriptTicket)}
        onClose={() => setTranscriptTicket(null)}
        title={transcriptTicket?.title ?? "Transcript do ticket"}
        size="lg"
      >
        <div className="space-y-3">
          <p className="text-xs text-text-secondary">
            Fechado em{" "}
            {transcriptTicket?.closed_at
              ? new Date(transcriptTicket.closed_at).toLocaleString("pt-BR")
              : "—"}
          </p>
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-2xl border border-border-default bg-surface p-4 text-xs text-text-primary">
            {transcriptTicket?.transcript?.trim() ||
              "Nenhuma mensagem registrada neste canal."}
          </pre>
        </div>
      </Modal>

      {/* Modal Novo Ticket */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Registrar novo ticket"
      >
        <form onSubmit={handleCreateManual} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Comunidade
            </label>
            <select
              value={newCommunityId || communities[0]?.id || ""}
              onChange={(e) => setNewCommunityId(e.target.value)}
              className="h-12 w-full rounded-2xl border border-border-default bg-primary px-4 text-sm text-text-primary outline-none focus:border-accent"
              required
            >
              {communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.platform})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-text-secondary">
              Assunto do atendimento
            </label>
            <Input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Ex.: Dúvida sobre assinatura VIP"
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" loading={creating}>
              Criar ticket
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
