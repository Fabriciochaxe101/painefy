"use client";

import { AlertTriangle, HelpCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { matchContextualErrorHelp } from "@/lib/tutorials/error-map";
import { useHelp } from "@/components/help/HelpContext";

export interface ContextualErrorHelpBoxProps {
  error: string | null | undefined;
  severity?: "warning" | "critical";
  className?: string;
}

/**
 * Exibe orientação contextual e botão "Como corrigir?" quando o erro corresponde
 * a um diagnóstico conhecido (Missing Permissions, Missing Access, Hierarquia, Token, etc.).
 */
export function ContextualErrorHelpBox({
  error,
  severity = "warning",
  className,
}: ContextualErrorHelpBoxProps) {
  const { openTutorial } = useHelp();
  const help = matchContextualErrorHelp(error);

  if (!help) return null;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs",
        severity === "critical"
          ? "border-error/30 bg-error-soft text-text-primary"
          : "border-warning/30 bg-warning-soft text-text-primary",
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <AlertTriangle
          className={cn(
            "mt-0.5 h-3.5 w-3.5 shrink-0",
            severity === "critical" ? "text-error" : "text-warning"
          )}
        />
        <div className="min-w-0">
          <p className="font-semibold">{help.title}</p>
          <p className="text-[11px] text-text-secondary">{help.explanation}</p>
        </div>
      </div>

      <button
        type="button"
        onClick={() =>
          openTutorial(help.tutorialId, {
            stepIndex: help.stepIndex,
            mode: "demo",
          })
        }
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-default bg-primary px-3 py-1 text-[11px] font-medium text-accent hover:border-border-strong hover:bg-surface cursor-pointer"
      >
        <HelpCircle className="h-3 w-3" />
        {help.actionLabel}
      </button>
    </div>
  );
}
