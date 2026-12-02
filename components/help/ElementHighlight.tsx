"use client";

import { cn } from "@/lib/utils";

export interface ElementHighlightProps {
  rect: { left: number; top: number; width: number; height: number } | null;
  variant?: "accent" | "error" | "success";
  label?: string;
}

export function ElementHighlight({
  rect,
  variant = "accent",
  label,
}: ElementHighlightProps) {
  if (!rect) return null;

  const ringClass =
    variant === "error"
      ? "border-error bg-error/10 shadow-[0_0_0_3px_rgba(207,32,47,0.18)]"
      : variant === "success"
        ? "border-success bg-success/10 shadow-[0_0_0_3px_rgba(5,177,105,0.18)]"
        : "border-accent bg-accent/10 shadow-[0_0_0_3px_rgba(0,82,255,0.22)]";

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute z-20 rounded-xl border-2 transition-all duration-200",
        ringClass
      )}
      style={{
        left: rect.left - 3,
        top: rect.top - 3,
        width: rect.width + 6,
        height: rect.height + 6,
      }}
    >
      {label && (
        <span className="absolute -top-6 left-0 whitespace-nowrap rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold text-white shadow-xs">
          {label}
        </span>
      )}
    </div>
  );
}
