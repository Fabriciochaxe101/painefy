import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-3xl border border-dashed border-border-default bg-surface px-6 py-14 text-center",
        className
      )}
    >
      {/* Ilustração SVG institucional Coinbase */}
      <div className="relative mb-6 flex h-24 w-24 items-center justify-center">
        <svg
          viewBox="0 0 96 96"
          fill="none"
          className="h-24 w-24"
          aria-hidden="true"
        >
          <circle
            cx="48"
            cy="48"
            r="44"
            className="fill-accent-soft stroke-border-default"
            strokeWidth="1.5"
          />
          <rect
            x="24"
            y="30"
            width="48"
            height="34"
            rx="10"
            className="fill-primary stroke-border-strong"
            strokeWidth="1.5"
          />
          <circle cx="36" cy="44" r="4" className="fill-discord" />
          <circle cx="48" cy="44" r="4" className="fill-accent" />
          <circle cx="60" cy="44" r="4" className="fill-telegram" />
          <rect
            x="34"
            y="53"
            width="28"
            height="4"
            rx="2"
            className="fill-secondary"
          />
        </svg>
        {icon && (
          <div className="absolute -bottom-1 -right-1 flex h-9 w-9 items-center justify-center rounded-full border border-border-default bg-primary text-accent">
            {icon}
          </div>
        )}
      </div>

      <h3 className="heading-section text-text-primary">{title}</h3>
      <p className="mt-2.5 max-w-md text-base text-text-secondary">
        {description}
      </p>
      {action && <div className="mt-7">{action}</div>}
    </div>
  );
}
