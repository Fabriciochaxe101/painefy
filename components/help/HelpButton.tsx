"use client";

import { HelpCircle, PlayCircle, Compass } from "lucide-react";
import { cn } from "@/lib/utils";
import { useHelp } from "@/components/help/HelpContext";
import { getTutorialById } from "@/lib/tutorials/registry";

export interface HelpButtonProps {
  tutorialId: string;
  stepIndex?: number;
  mode?: "demo" | "interactive" | "guided";
  variant?: "icon" | "pill" | "inline";
  label?: string;
  className?: string;
}

/**
 * Botão discreto de ajuda contextual integrado ao estilo nativo do Painefy.
 */
export function HelpButton({
  tutorialId,
  stepIndex = 0,
  mode = "demo",
  variant = "pill",
  label,
  className,
}: HelpButtonProps) {
  const { openTutorial, startGuidedTour } = useHelp();
  const tutorial = getTutorialById(tutorialId);
  const title = tutorial?.title ?? "Ajuda interativa";

  function handleClick() {
    if (mode === "guided") {
      startGuidedTour(tutorialId, stepIndex);
      return;
    }
    openTutorial(tutorialId, { stepIndex, mode });
  }

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={handleClick}
        title={label ?? `Como funciona: ${title}`}
        aria-label={label ?? `Ajuda: ${title}`}
        className={cn(
          "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-default bg-surface text-text-secondary transition-colors hover:border-border-strong hover:text-accent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
          className
        )}
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
    );
  }

  if (variant === "inline") {
    return (
      <button
        type="button"
        onClick={handleClick}
        className={cn(
          "inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline cursor-pointer",
          className
        )}
      >
        {mode === "guided" ? (
          <Compass className="h-3.5 w-3.5" />
        ) : (
          <PlayCircle className="h-3.5 w-3.5" />
        )}
        <span>{label ?? "Como configurar?"}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title={title}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border-default bg-primary px-3 text-xs font-medium text-text-secondary transition-colors hover:border-border-strong hover:bg-surface hover:text-text-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        className
      )}
    >
      {mode === "guided" ? (
        <Compass className="h-3.5 w-3.5 text-accent" />
      ) : (
        <HelpCircle className="h-3.5 w-3.5 text-accent" />
      )}
      <span>
        {label ?? (mode === "guided" ? "Me guie nesta página" : "Como configurar?")}
      </span>
    </button>
  );
}
