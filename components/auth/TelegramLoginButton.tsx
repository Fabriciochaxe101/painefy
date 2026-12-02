"use client";

import { useEffect, useRef } from "react";
import { TelegramIcon } from "@/components/ui/Badge";
import { cn } from "@/lib/utils";

export interface TelegramLoginButtonProps {
  label?: string;
  className?: string;
}

export function TelegramLoginButton({
  label = "Continuar com Telegram",
  className,
}: TelegramLoginButtonProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const botUsername = process.env.NEXT_PUBLIC_TELEGRAM_LOGIN_BOT_USERNAME;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !botUsername) return;

    container.innerHTML = "";
    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.setAttribute("data-telegram-login", botUsername);
    script.setAttribute("data-size", "large");
    script.setAttribute("data-radius", "24");
    script.setAttribute("data-request-access", "write");
    script.setAttribute(
      "data-auth-url",
      `${window.location.origin}/api/auth/telegram/callback`
    );

    container.appendChild(script);

    return () => {
      container.innerHTML = "";
    };
  }, [botUsername]);

  if (!botUsername) {
    return (
      <button
        type="button"
        disabled
        title="Configure NEXT_PUBLIC_TELEGRAM_LOGIN_BOT_USERNAME para ativar o login oficial do Telegram"
        className={cn(
          "inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-full border border-border-default bg-primary px-6 text-[15px] font-medium text-text-primary opacity-75 cursor-not-allowed",
          className
        )}
      >
        <TelegramIcon className="h-[18px] w-[18px] text-telegram" />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <div
      className={cn(
        "flex h-12 w-full items-center justify-center overflow-hidden rounded-full border border-border-default bg-primary px-6 text-[15px] font-medium text-text-primary transition-colors hover:bg-surface",
        className
      )}
    >
      <div ref={containerRef} className="flex items-center justify-center" />
    </div>
  );
}
