"use client";

import { cn } from "@/lib/utils";

export interface AnimatedCursorProps {
  x: number;
  y: number;
  visible: boolean;
  clicking: boolean;
  reducedMotion?: boolean;
}

export function AnimatedCursor({
  x,
  y,
  visible,
  clicking,
  reducedMotion = false,
}: AnimatedCursorProps) {
  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute left-0 top-0 z-30 will-change-transform",
        !reducedMotion && "transition-transform duration-300 ease-out"
      )}
      style={{
        transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`,
      }}
    >
      {clicking && (
        <span className="absolute -left-2.5 -top-2.5 h-6 w-6 rounded-full border-2 border-accent bg-accent/25 animate-ping" />
      )}
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        className={cn(
          "drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] transition-transform duration-150",
          clicking ? "scale-90" : "scale-100"
        )}
      >
        <path
          d="M4 2.5L20 10.8L12.7 13.1L9.6 20.5L4 2.5Z"
          fill="#FFFFFF"
          stroke="#0A0B0D"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
