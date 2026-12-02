"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowRight, Compass, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { getTutorialById } from "@/lib/tutorials/registry";
import { useHelp } from "@/components/help/HelpContext";

export interface GuidedTourProps {
  tutorialId: string;
  stepIndex: number;
  onStepChange: (nextStep: number) => void;
  onClose: () => void;
}

export function GuidedTour({
  tutorialId,
  stepIndex,
  onStepChange,
  onClose,
}: GuidedTourProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { saveProgress } = useHelp();

  const tutorial = getTutorialById(tutorialId);
  const guidedSteps = useMemo(
    () => (tutorial?.steps ?? []).filter((s) => Boolean(s.guided)),
    [tutorial]
  );

  const safeIdx = Math.min(Math.max(0, stepIndex), Math.max(0, guidedSteps.length - 1));
  const currentStep = guidedSteps[safeIdx];
  const guided = currentStep?.guided;

  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!guided) return;
    if (pathname !== guided.route) {
      router.push(guided.route);
      return;
    }

    let cancelled = false;
    const findAndMeasure = () => {
      if (cancelled) return;
      const el = document.querySelector<HTMLElement>(
        `[data-tour="${guided.tourId}"]`
      );
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        setTargetRect(el.getBoundingClientRect());
      } else {
        setTargetRect(null);
      }
    };

    findAndMeasure();
    const timer = window.setInterval(findAndMeasure, 400);
    window.addEventListener("resize", findAndMeasure);
    window.addEventListener("scroll", findAndMeasure, true);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("resize", findAndMeasure);
      window.removeEventListener("scroll", findAndMeasure, true);
    };
  }, [guided, pathname, router]);

  useEffect(() => {
    if (!guided?.advanceOnClick || pathname !== guided.route) return;
    const el = document.querySelector<HTMLElement>(
      `[data-tour="${guided.tourId}"]`
    );
    if (!el) return;

    const handleTargetClick = () => {
      if (safeIdx < guidedSteps.length - 1) {
        onStepChange(safeIdx + 1);
      } else {
        saveProgress(tutorialId, "guided", safeIdx, true);
        onClose();
      }
    };

    el.addEventListener("click", handleTargetClick, { once: true });
    return () => {
      el.removeEventListener("click", handleTargetClick);
    };
  }, [
    guided,
    guidedSteps.length,
    onClose,
    onStepChange,
    pathname,
    safeIdx,
    saveProgress,
    tutorialId,
  ]);

  if (!tutorial || !guided) return null;

  const popoverTop = targetRect
    ? Math.min(
        window.innerHeight - 210,
        Math.max(16, targetRect.bottom + 14)
      )
    : 88;
  const popoverLeft = targetRect
    ? Math.min(
        window.innerWidth - 360,
        Math.max(16, targetRect.left)
      )
    : 24;

  return (
    <div className="pointer-events-none fixed inset-0 z-50">
      {/* Spotlight ao redor do elemento real */}
      {targetRect && (
        <div
          aria-hidden="true"
          className="fixed rounded-2xl border-2 border-accent shadow-[0_0_0_9999px_rgba(10,11,13,0.48)] transition-all duration-200"
          style={{
            left: targetRect.left - 6,
            top: targetRect.top - 6,
            width: targetRect.width + 12,
            height: targetRect.height + 12,
          }}
        />
      )}

      {/* Cartão explicativo seguindo os tokens do Painefy */}
      <div
        role="dialog"
        aria-label="Guia interativo na página"
        className="pointer-events-auto fixed w-[calc(100vw-2rem)] max-w-sm rounded-3xl border border-border-default bg-primary p-5 shadow-[var(--shadow-modal)]"
        style={{ top: popoverTop, left: popoverLeft }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-accent">
            <Compass className="h-4 w-4" />
            <span>
              Me guie nesta página · {safeIdx + 1}/{guidedSteps.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Encerrar guia"
            className="rounded-full p-1 text-text-secondary hover:bg-secondary cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h4 className="mt-2 text-base font-semibold text-text-primary">
          {guided.title}
        </h4>
        <p className="mt-1 text-xs leading-relaxed text-text-secondary">
          {guided.description}
        </p>

        {!targetRect && pathname === guided.route && (
          <p className="mt-2 text-[11px] text-warning">
            Elemento não visível nesta visualização — role a página ou avance para a próxima etapa.
          </p>
        )}

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-text-secondary hover:text-text-primary cursor-pointer"
          >
            Sair do guia
          </button>

          <Button
            type="button"
            size="sm"
            variant="primary"
            rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
            onClick={() => {
              if (safeIdx < guidedSteps.length - 1) {
                onStepChange(safeIdx + 1);
              } else {
                saveProgress(tutorialId, "guided", safeIdx, true);
                onClose();
              }
            }}
          >
            {safeIdx < guidedSteps.length - 1 ? "Próximo" : "Concluir guia"}
          </Button>
        </div>
      </div>
    </div>
  );
}
