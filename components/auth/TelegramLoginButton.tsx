"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { TelegramIcon } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";

interface TelegramAuthUser {
  id: number | string;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number | string;
  hash: string;
}

declare global {
  interface Window {
    Telegram?: {
      Login?: {
        auth: (
          options: {
            bot_id: string | number;
            request_access?: "write" | boolean;
            lang?: string;
          },
          callback: (user: TelegramAuthUser | false | null | undefined) => void
        ) => void;
      };
    };
  }
}

export interface TelegramLoginButtonProps {
  label?: string;
  className?: string;
}

let cachedBotId: string | null = null;
let widgetScriptPromise: Promise<void> | null = null;

function ensureTelegramWidgetScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.Telegram?.Login?.auth) return Promise.resolve();
  if (widgetScriptPromise) return widgetScriptPromise;

  widgetScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src^="https://telegram.org/js/telegram-widget.js"]'
    );
    if (existing) {
      if (window.Telegram?.Login?.auth) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Falha ao carregar script do Telegram.")),
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error("Não foi possível carregar o widget oficial do Telegram."));
    document.head.appendChild(script);
  });

  return widgetScriptPromise;
}

export function TelegramLoginButton({
  label = "Continuar com Telegram",
  className,
}: TelegramLoginButtonProps) {
  const { toast } = useToast();
  const botUsername = process.env.NEXT_PUBLIC_TELEGRAM_LOGIN_BOT_USERNAME;
  const [botId, setBotId] = useState<string | null>(cachedBotId);
  const [loading, setLoading] = useState(false);
  const [readyChecked, setReadyChecked] = useState(Boolean(cachedBotId));

  useEffect(() => {
    let active = true;

    void ensureTelegramWidgetScript().catch(() => undefined);

    if (cachedBotId) {
      setBotId(cachedBotId);
      setReadyChecked(true);
      return;
    }

    fetch("/api/auth/telegram/bot-info", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { botId?: string | null } | null) => {
        if (!active) return;
        const resolved = data?.botId ?? null;
        if (resolved) cachedBotId = resolved;
        setBotId(resolved);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setReadyChecked(true);
      });

    return () => {
      active = false;
    };
  }, []);

  function startAuth(resolvedBotId: string) {
    const loginAuth = window.Telegram?.Login?.auth;
    if (!loginAuth) {
      throw new Error(
        "Widget do Telegram ainda está carregando. Tente novamente em instantes."
      );
    }

    loginAuth(
      {
        bot_id: resolvedBotId,
        request_access: "write",
      },
      (user) => {
        if (!user || !user.hash) {
          setLoading(false);
          return;
        }

        const params = new URLSearchParams();
        params.set("id", String(user.id));
        params.set("first_name", user.first_name);
        if (user.last_name) params.set("last_name", user.last_name);
        if (user.username) params.set("username", user.username);
        if (user.photo_url) params.set("photo_url", user.photo_url);
        params.set("auth_date", String(user.auth_date));
        params.set("hash", user.hash);

        window.location.href = `${window.location.origin}/api/auth/telegram/callback?${params.toString()}`;
      }
    );
  }

  async function handleClick() {
    if (loading) return;

    const immediateBotId = botId ?? cachedBotId;
    if (immediateBotId && window.Telegram?.Login?.auth) {
      setLoading(true);
      try {
        startAuth(immediateBotId);
      } catch (err) {
        setLoading(false);
        toast({
          type: "error",
          title: "Erro ao conectar com Telegram",
          description: err instanceof Error ? err.message : undefined,
        });
      }
      return;
    }

    setLoading(true);
    try {
      let resolvedBotId = immediateBotId;
      if (!resolvedBotId) {
        const res = await fetch("/api/auth/telegram/bot-info", {
          cache: "no-store",
        });
        const data = (await res.json()) as { botId?: string | null };
        resolvedBotId = data?.botId ?? null;
        if (resolvedBotId) {
          cachedBotId = resolvedBotId;
          setBotId(resolvedBotId);
        }
      }

      if (!resolvedBotId) {
        setLoading(false);
        toast({
          type: "error",
          title: "Login com Telegram indisponível",
          description:
            "Configure TELEGRAM_LOGIN_BOT_TOKEN e NEXT_PUBLIC_TELEGRAM_LOGIN_BOT_USERNAME no ambiente.",
        });
        return;
      }

      await ensureTelegramWidgetScript();
      startAuth(resolvedBotId);
    } catch (err) {
      setLoading(false);
      toast({
        type: "error",
        title: "Erro ao conectar com Telegram",
        description:
          err instanceof Error
            ? err.message
            : "Verifique se pop-ups estão permitidos para este site.",
      });
    }
  }

  const unavailable = readyChecked && !botId && !botUsername;

  return (
    <Button
      type="button"
      variant="outline"
      fullWidth
      loading={loading}
      disabled={unavailable}
      onClick={handleClick}
      title={
        unavailable
          ? "Configure TELEGRAM_LOGIN_BOT_TOKEN para ativar o login oficial do Telegram"
          : undefined
      }
      leftIcon={<TelegramIcon className="h-[18px] w-[18px] text-telegram" />}
      className={cn("h-12 px-6 text-[15px] font-medium", className)}
    >
      {label}
    </Button>
  );
}
