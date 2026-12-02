import { createElement, type ReactNode } from "react";

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);

  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `${diffMin} min`;

  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  );
  const startOfYesterday = new Date(startOfToday.getTime() - 86400000);

  if (date >= startOfToday) {
    return date.toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  if (date >= startOfYesterday) {
    return "ontem";
  }

  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

export function formatDateSeparator(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  );
  const startOfYesterday = new Date(startOfToday.getTime() - 86400000);

  if (date >= startOfToday) return "Hoje";
  if (date >= startOfYesterday) return "Ontem";

  return date.toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "short",
  });
}

export function getDayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

const AVATAR_TONES = [
  "bg-accent-soft text-accent-soft-text",
  "bg-discord-soft text-discord",
  "bg-telegram-soft text-telegram",
  "bg-success-soft text-success",
  "bg-warning-soft text-warning",
] as const;

export function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "M";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const TOKEN_REGEX = /(https?:\/\/[^\s<]+|@[A-Za-z0-9_.-]+)/g;

export function renderRichMessageText(
  text: string,
  isOutbound: boolean
): ReactNode[] {
  const segments = text.split(TOKEN_REGEX);
  return segments.map((part, idx) => {
    if (!part) return null;

    if (/^https?:\/\//i.test(part)) {
      let safeHref: string | null = null;
      try {
        const parsedUrl = new URL(part);
        if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") {
          safeHref = parsedUrl.toString();
        }
      } catch {
        safeHref = null;
      }

      if (safeHref) {
        return createElement(
          "a",
          {
            key: idx,
            href: safeHref,
            target: "_blank",
            rel: "noopener noreferrer",
            className: isOutbound
              ? "underline underline-offset-2 text-text-on-dark hover:opacity-85"
              : "underline underline-offset-2 text-accent hover:text-accent-hover",
          },
          part
        );
      }
    }

    if (part.startsWith("@") && part.length > 1) {
      return createElement(
        "span",
        {
          key: idx,
          className: isOutbound
            ? "rounded-md bg-primary/20 px-1 py-0.5 font-medium text-text-on-dark"
            : "rounded-md bg-accent-soft px-1 py-0.5 font-medium text-accent-soft-text",
        },
        part
      );
    }

    return part;
  });
}
