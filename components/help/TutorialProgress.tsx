"use client";

import { cn } from "@/lib/utils";

export interface TutorialProgressProps {
  currentStep: number;
  totalSteps: number;
  className?: string;
}

export function TutorialProgress({
  currentStep,
  totalSteps,
  className,
}: TutorialProgressProps) {
  const safeTotal = Math.max(1, totalSteps);
  const pct = Math.min(100, Math.round(((currentStep + 1) / safeTotal) * 100));

  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-center justify-between text-[11px] font-medium text-text-secondary">
        <span>
          Etapa {currentStep + 1} de {safeTotal}
        </span>
        <span>{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuenow={currentStep + 1}
        aria-valuemin={1}
        aria-valuemax={safeTotal}
        className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
      >
        <div
          className="h-full rounded-full bg-accent transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
