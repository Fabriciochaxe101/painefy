"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  MessageSquare,
  Search,
  Terminal,
  Users,
  X,
} from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

interface PaletteResult {
  people: Array<{ id: string; display_name: string; tags?: string[] }>;
  commands: Array<{ id: string; trigger: string; response_text: string }>;
  messages: Array<{
    id: string;
    content: string;
    created_at: string;
    channel_id: string;
    channels?: { name?: string } | Array<{ name?: string }> | null;
  }>;
}

const QUICK_PAGES = [
  { label: "Início do painel", href: ROUTES.painel },
  { label: "Inbox unificado", href: ROUTES.inbox },
  { label: "Membros (CRM)", href: ROUTES.membros },
  { label: "Comandos", href: ROUTES.comandos },
  { label: "Automações", href: ROUTES.automacoes },
  { label: "Fluxos de conversa", href: ROUTES.fluxos },
  { label: "Tickets", href: ROUTES.tickets },
  { label: "Montador de Servidor", href: ROUTES.servidor },
  { label: "Aprovações IA", href: ROUTES.aprovacoes },
  { label: "Comunidades", href: ROUTES.comunidades },
  { label: "Equipe e permissões", href: ROUTES.configuracoesEquipe },
  { label: "Logs de auditoria", href: ROUTES.configuracoesAuditoria },
  { label: "Privacidade e LGPD", href: ROUTES.configuracoesPrivacidade },
  { label: "Plano e faturas", href: ROUTES.configuracoesPlano },
  { label: "Segurança e 2FA", href: ROUTES.configuracoesSeguranca },
  { label: "Configurações de fluxos", href: ROUTES.configuracoesFluxos },
];

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<PaletteResult>({
    people: [],
    commands: [],
    messages: [],
  });
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
      return;
    }

    const q = query.trim();
    if (!q) {
      setResults({ people: [], commands: [], messages: [] });
      return;
    }

    const timer = setTimeout(() => {
      setLoading(true);
      fetch(`/api/search?mode=palette&q=${encodeURIComponent(q)}`)
        .then((r) => r.json())
        .then((data: PaletteResult) => {
          setResults({
            people: data.people ?? [],
            commands: data.commands ?? [],
            messages: data.messages ?? [],
          });
          setActiveIndex(0);
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 200);

    return () => clearTimeout(timer);
  }, [open, query]);

  if (!open) return null;

  const filteredPages = QUICK_PAGES.filter(
    (p) => !query.trim() || p.label.toLowerCase().includes(query.toLowerCase())
  ).slice(0, 6);

  const flatActions: Array<{
    key: string;
    label: string;
    sublabel?: string;
    kind: "page" | "member" | "command" | "message";
    href: string;
  }> = [
    ...results.people.map((p) => ({
      key: `person-${p.id}`,
      label: p.display_name,
      sublabel: "Membro",
      kind: "member" as const,
      href: `${ROUTES.membros}?q=${encodeURIComponent(p.display_name)}`,
    })),
    ...results.messages.map((m) => {
      const ch = Array.isArray(m.channels) ? m.channels[0] : m.channels;
      return {
        key: `msg-${m.id}`,
        label: m.content.slice(0, 80) || "(Anexo)",
        sublabel: `Mensagem em #${ch?.name ?? "canal"}`,
        kind: "message" as const,
        href: `${ROUTES.inbox}?channel=${encodeURIComponent(m.channel_id)}`,
      };
    }),
    ...results.commands.map((c) => ({
      key: `cmd-${c.id}`,
      label: c.trigger,
      sublabel: "Comando automático",
      kind: "command" as const,
      href: ROUTES.comandos,
    })),
    ...filteredPages.map((p) => ({
      key: `page-${p.href}`,
      label: p.label,
      sublabel: "Página do painel",
      kind: "page" as const,
      href: p.href,
    })),
  ];

  function go(href: string) {
    onClose();
    router.push(href);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-20 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-3xl border border-border-default bg-primary shadow-[var(--shadow-modal)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onClose();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiveIndex((i) =>
              flatActions.length ? (i + 1) % flatActions.length : 0
            );
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiveIndex((i) =>
              flatActions.length
                ? (i - 1 + flatActions.length) % flatActions.length
                : 0
            );
          } else if (e.key === "Enter" && flatActions[activeIndex]) {
            e.preventDefault();
            go(flatActions[activeIndex].href);
          }
        }}
      >
        <div className="flex items-center gap-3 border-b border-border-default px-5 py-3.5">
          <Search className="h-4 w-4 text-text-secondary" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar membros, mensagens, comandos ou ir para página..."
            className="flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-secondary focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 text-text-secondary hover:bg-secondary hover:text-text-primary cursor-pointer"
            aria-label="Fechar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {loading && (
            <p className="px-3 py-2 text-xs text-text-secondary">Buscando...</p>
          )}

          {flatActions.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-text-secondary">
              Nenhum resultado encontrado.
            </p>
          ) : (
            <div className="space-y-1">
              {flatActions.map((item, idx) => {
                const Icon =
                  item.kind === "member"
                    ? Users
                    : item.kind === "message"
                      ? MessageSquare
                      : item.kind === "command"
                        ? Terminal
                        : ArrowRight;

                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => go(item.href)}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-left text-sm transition-colors cursor-pointer",
                      idx === activeIndex
                        ? "bg-accent-soft text-text-primary"
                        : "text-text-primary hover:bg-secondary"
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Icon className="h-4 w-4 shrink-0 text-text-secondary" />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{item.label}</p>
                        {item.sublabel && (
                          <p className="text-[11px] text-text-secondary">
                            {item.sublabel}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 text-xs text-text-secondary">
                      ↵
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border-default bg-surface px-5 py-2 text-[11px] text-text-secondary">
          <span>↑↓ navegar • Enter abrir • Esc fechar</span>
          <span>Ctrl / Cmd + K</span>
        </div>
      </div>
    </div>
  );
}
