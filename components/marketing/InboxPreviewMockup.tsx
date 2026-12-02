import { Hash, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { DiscordIcon, PlatformBadge, TelegramIcon } from "@/components/ui/Badge";

export function InboxPreviewMockup({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex w-full flex-col overflow-hidden rounded-3xl border border-border-default bg-primary text-text-primary shadow-[var(--shadow-modal)]",
        className
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-default bg-surface px-3 py-2 sm:px-4 sm:py-2.5">
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-error" />
          <span className="h-2.5 w-2.5 rounded-full bg-warning" />
          <span className="h-2.5 w-2.5 rounded-full bg-success" />
          <span className="ml-2 text-xs font-medium text-text-secondary">
            Inbox · Tempo real
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="hidden text-[10px] text-text-secondary/75 sm:inline">
            Dados ilustrativos
          </span>
          <PlatformBadge platform="discord" className="px-2 py-0.5 text-[10px] sm:px-3 sm:py-1 sm:text-xs" />
          <PlatformBadge platform="telegram" className="px-2 py-0.5 text-[10px] sm:px-3 sm:py-1 sm:text-xs" />
        </div>
      </div>

      {/* Canais resumidos no celular */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-border-default bg-primary px-3 py-2 sm:hidden">
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-medium text-accent-soft-text">
          <DiscordIcon className="h-3 w-3 text-discord" />
          #chat-geral
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-[11px] font-medium text-text-secondary">
          <TelegramIcon className="h-3 w-3 text-telegram" />
          Grupo VIP Subs
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-[11px] font-medium text-text-secondary">
          <DiscordIcon className="h-3 w-3 text-discord" />
          #suporte
        </span>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 sm:grid-cols-[175px_minmax(0,1fr)] md:grid-cols-[195px_minmax(0,1fr)]">
        <div className="hidden space-y-1 border-r border-border-default bg-primary p-2.5 sm:block">
          <div className="flex items-center gap-2 rounded-2xl bg-accent-soft px-2.5 py-2 text-accent-soft-text">
            <DiscordIcon className="h-3.5 w-3.5 text-discord" />
            <div className="min-w-0">
              <p className="flex items-center gap-1 truncate text-xs font-medium">
                <Hash className="h-3 w-3" />
                chat-geral
              </p>
              <p className="truncate text-[11px] opacity-80">
                Servidor da Live
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-2xl px-2.5 py-2 text-text-secondary">
            <TelegramIcon className="h-3.5 w-3.5 text-telegram" />
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-text-primary">
                Grupo VIP Subs
              </p>
              <p className="truncate text-[11px]">Telegram Oficial</p>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-2xl px-2.5 py-2 text-text-secondary">
            <DiscordIcon className="h-3.5 w-3.5 text-discord" />
            <div className="min-w-0">
              <p className="flex items-center gap-1 truncate text-xs font-medium text-text-primary">
                <Hash className="h-3 w-3" />
                suporte
              </p>
              <p className="truncate text-[11px]">Servidor da Live</p>
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-col justify-between bg-surface p-3 sm:p-3.5">
          <div className="space-y-2.5">
            <div className="max-w-[92%] rounded-2xl border border-border-default bg-primary px-3 py-2 sm:max-w-[85%]">
              <div className="flex items-center justify-between gap-2 text-[11px] text-text-secondary">
                <span className="font-medium text-text-primary">
                  @lucas_gamer
                </span>
                <span>19:42</span>
              </div>
              <p className="mt-0.5 text-xs text-text-primary">
                Salve! Que horas começa a live hoje? /live
              </p>
            </div>

            <div className="ml-auto max-w-[92%] rounded-2xl bg-accent px-3 py-2 text-text-on-dark sm:max-w-[85%]">
              <div className="flex items-center justify-between gap-2 text-[11px] text-text-on-dark-muted">
                <span>Você (Painel)</span>
                <span>19:42</span>
              </div>
              <p className="mt-0.5 text-xs">
                Começamos às 20h com torneio dos inscritos!
              </p>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2 rounded-full border border-border-default bg-primary px-3.5 py-1.5">
            <span className="flex-1 text-xs text-text-secondary">
              Responder em #chat-geral...
            </span>
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-accent text-text-on-dark">
              <Send className="h-3 w-3" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
