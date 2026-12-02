"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/Button";
import { getTutorialById } from "@/lib/tutorials/registry";
import { TutorialPlayer } from "@/components/help/TutorialPlayer";

export interface TutorialModalProps {
  tutorialId: string;
  initialStep?: number;
  initialMode?: "demo" | "interactive";
  onClose: () => void;
  onStartGuided?: (stepIndex: number) => void;
}

export function TutorialModal({
  tutorialId,
  initialStep = 0,
  initialMode = "demo",
  onClose,
  onStartGuided,
}: TutorialModalProps) {
  const tutorial = getTutorialById(tutorialId);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  if (!tutorial) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-modal-title"
    >
      <div
        className="fixed inset-0 bg-overlay backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 max-h-[94dvh] w-full max-w-5xl overflow-y-auto rounded-t-3xl border border-border-default bg-primary shadow-[var(--shadow-modal)] sm:rounded-3xl">
        <div className="flex items-start justify-between gap-4 border-b border-border-default px-6 py-5 sm:px-7">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
              Ajuda Interativa Painefy · Simulação segura
            </p>
            <h3
              id="tutorial-modal-title"
              className="mt-1 font-display text-xl font-normal tracking-[-0.02em] text-text-primary sm:text-2xl"
            >
              {tutorial.title}
            </h3>
            <p className="mt-1 text-xs text-text-secondary">
              {tutorial.description}
            </p>
          </div>

          <IconButton
            size="sm"
            variant="secondary"
            label="Fechar tutorial"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </IconButton>
        </div>

        <div className="px-6 py-5 sm:px-7">
          <TutorialPlayer
            tutorial={tutorial}
            initialStep={initialStep}
            initialMode={initialMode}
            onStartGuided={onStartGuided}
            onClose={onClose}
          />
        </div>
      </div>
    </div>
  );
}
