import { Suspense } from "react";
import Link from "next/link";
import { ShieldCheck, MessageSquare, Zap } from "lucide-react";
import { APP_CONFIG } from "@/lib/config";
import { ROUTES } from "@/lib/routes";
import { Card } from "@/components/ui/Card";
import { DiscordIcon, TelegramIcon } from "@/components/ui/Badge";
import { PainefyLogo } from "@/components/ui/Logo";
import { LoginForm } from "@/components/auth/LoginForm";
import { Skeleton } from "@/components/ui/Skeleton";
import { InboxPreviewMockup } from "@/components/marketing/InboxPreviewMockup";

export default function LoginPage() {
  return (
    <main className="min-h-dvh grid grid-cols-1 lg:h-dvh lg:grid-cols-2 lg:overflow-hidden bg-primary">
      {/* Coluna esquerda: compacta para caber em 100dvh sem scroll no desktop */}
      <div className="flex h-full flex-col justify-between px-6 py-6 sm:px-12 lg:py-8 lg:px-12">
        <Link href={ROUTES.home} className="flex w-fit items-center gap-3">
          <PainefyLogo size="md" />
          <span className="text-[20px] font-semibold tracking-[-0.02em] text-text-primary">
            {APP_CONFIG.name}
          </span>
        </Link>

        <div className="mx-auto my-auto w-full max-w-[440px] py-4 lg:py-0">
          <div className="mb-5">
            <h1 className="font-display text-[36px] font-medium leading-[1.08] tracking-[-0.02em] text-text-primary">
              Entre na sua conta
            </h1>
            <p className="mt-2 text-[15px] text-text-secondary">
              Gerencie mensagens, membros e comandos do Discord e Telegram em um
              só lugar.
            </p>
          </div>

          <Card padding="none" className="p-6">
            <Suspense
              fallback={
                <div className="flex flex-col gap-3">
                  <Skeleton className="h-12 w-full rounded-full" />
                  <Skeleton className="h-12 w-full rounded-full" />
                  <Skeleton className="h-12 w-full rounded-2xl" />
                  <Skeleton className="h-12 w-full rounded-2xl" />
                  <Skeleton className="h-12 w-full rounded-full" />
                </div>
              }
            >
              <LoginForm />
            </Suspense>
          </Card>
        </div>

        <p className="text-xs text-text-secondary">
          © {new Date().getFullYear()} {APP_CONFIG.name}. Feito para criadores e
          streamers brasileiros.
        </p>
      </div>

      {/* Coluna direita: Card azul ocupando a altura da viewport com tudo visível */}
      <div className="hidden lg:flex h-full p-6">
        <div className="flex h-full w-full flex-col justify-between overflow-hidden rounded-[40px] bg-gradient-to-br from-[var(--hero-gradient-from)] to-[var(--hero-gradient-to)] p-10 text-text-on-dark">
          <div>
            <div className="mb-4 flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3.5 py-1 text-xs font-medium text-text-on-dark">
                <DiscordIcon />
                Discord
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3.5 py-1 text-xs font-medium text-text-on-dark">
                <TelegramIcon />
                Telegram
              </span>
            </div>

            <h2 className="font-display text-[clamp(32px,3.2vw,52px)] font-medium leading-[1.08] tracking-[-0.02em] text-text-on-dark">
              Sua comunidade unificada, sem trocar de aba.
            </h2>
            <p className="mt-3 max-w-lg text-[15px] text-text-on-dark-muted">
              {APP_CONFIG.tagline}
            </p>
          </div>

          <InboxPreviewMockup className="my-auto max-w-[620px] max-h-[45%]" />

          <div className="login-mini-features grid grid-cols-3 gap-4 border-t border-primary/15 pt-5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-text-on-dark">
                <MessageSquare className="h-4 w-4" />
              </div>
              <span className="text-xs font-medium leading-tight text-text-on-dark">
                Inbox em tempo real
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-text-on-dark">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <span className="text-xs font-medium leading-tight text-text-on-dark">
                Moderação centralizada
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-text-on-dark">
                <Zap className="h-4 w-4" />
              </div>
              <span className="text-xs font-medium leading-tight text-text-on-dark">
                Comandos automáticos
              </span>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
