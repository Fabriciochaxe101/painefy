"use client";

import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { getTutorialById } from "@/lib/tutorials/registry";
import type {
  TutorialPlaybackMode,
  TutorialProgressRecord,
} from "@/lib/tutorials/types";

const TutorialModal = lazy(() =>
  import("@/components/help/TutorialModal").then((m) => ({
    default: m.TutorialModal,
  }))
);
const GuidedTour = lazy(() =>
  import("@/components/help/GuidedTour").then((m) => ({
    default: m.GuidedTour,
  }))
);

const LOCAL_PROGRESS_KEY = "painefy_tutorial_progress_v1";
const ACTIVE_GUIDED_KEY = "painefy_active_guided_tour_v1";

interface ActiveTutorialState {
  tutorialId: string;
  stepIndex: number;
  mode: "demo" | "interactive";
}

interface ActiveGuidedState {
  tutorialId: string;
  stepIndex: number;
}

interface HelpContextValue {
  openTutorial: (
    tutorialId: string,
    opts?: { stepIndex?: number; mode?: "demo" | "interactive" }
  ) => void;
  closeTutorial: () => void;
  startGuidedTour: (tutorialId: string, stepIndex?: number) => void;
  stopGuidedTour: () => void;
  progressByTutorial: Record<string, TutorialProgressRecord>;
  saveProgress: (
    tutorialId: string,
    mode: TutorialPlaybackMode,
    currentStep: number,
    completed: boolean
  ) => void;
}

const HelpContext = createContext<HelpContextValue | null>(null);

export function HelpProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [activeTutorial, setActiveTutorial] =
    useState<ActiveTutorialState | null>(null);
  const [activeGuided, setActiveGuided] = useState<ActiveGuidedState | null>(
    null
  );
  const [progressByTutorial, setProgressByTutorial] = useState<
    Record<string, TutorialProgressRecord>
  >({});

  // Carrega histórico local e sincroniza com servidor sob demanda
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(LOCAL_PROGRESS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<
          string,
          TutorialProgressRecord
        >;
        if (parsed && typeof parsed === "object") {
          setProgressByTutorial(parsed);
        }
      }

      const rawGuided = window.sessionStorage.getItem(ACTIVE_GUIDED_KEY);
      if (rawGuided) {
        const g = JSON.parse(rawGuided) as ActiveGuidedState;
        if (g?.tutorialId && typeof g.stepIndex === "number") {
          setActiveGuided(g);
        }
      }
    } catch {
      // ignora storage indisponível
    }

    let cancelled = false;
    fetch("/api/tutorials/progress", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { progress?: TutorialProgressRecord[] } | null) => {
        if (cancelled || !data?.progress) return;
        setProgressByTutorial((prev) => {
          const next = { ...prev };
          for (const rec of data.progress ?? []) {
            next[rec.tutorialId] = rec;
          }
          try {
            window.localStorage.setItem(
              LOCAL_PROGRESS_KEY,
              JSON.stringify(next)
            );
          } catch {
            // ignora
          }
          return next;
        });
      })
      .catch(() => {
        // fallback local permanece
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const saveProgress = useCallback(
    (
      tutorialId: string,
      mode: TutorialPlaybackMode,
      currentStep: number,
      completed: boolean
    ) => {
      const record: TutorialProgressRecord = {
        tutorialId,
        mode,
        currentStep,
        completed,
        updatedAt: new Date().toISOString(),
      };
      setProgressByTutorial((prev) => {
        const next = { ...prev, [tutorialId]: record };
        try {
          window.localStorage.setItem(
            LOCAL_PROGRESS_KEY,
            JSON.stringify(next)
          );
        } catch {
          // ignora
        }
        return next;
      });

      void fetch("/api/tutorials/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tutorialId, mode, currentStep, completed }),
      }).catch(() => {
        // silencioso se offline
      });
    },
    []
  );

  const openTutorial = useCallback(
    (
      tutorialId: string,
      opts?: { stepIndex?: number; mode?: "demo" | "interactive" }
    ) => {
      const tut = getTutorialById(tutorialId);
      if (!tut) return;
      const saved = progressByTutorial[tutorialId];
      const fallbackStep =
        saved && !saved.completed && saved.currentStep < tut.steps.length
          ? saved.currentStep
          : 0;

      setActiveGuided(null);
      try {
        window.sessionStorage.removeItem(ACTIVE_GUIDED_KEY);
      } catch {
        // ignora
      }

      setActiveTutorial({
        tutorialId,
        stepIndex: opts?.stepIndex ?? fallbackStep,
        mode: opts?.mode ?? "demo",
      });
    },
    [progressByTutorial]
  );

  const closeTutorial = useCallback(() => {
    setActiveTutorial(null);
  }, []);

  const startGuidedTour = useCallback(
    (tutorialId: string, stepIndex = 0) => {
      const tut = getTutorialById(tutorialId);
      if (!tut) return;
      const guidedSteps = tut.steps.filter((s) => Boolean(s.guided));
      if (guidedSteps.length === 0) {
        openTutorial(tutorialId, { stepIndex: 0, mode: "demo" });
        return;
      }

      const safeIdx = Math.min(Math.max(0, stepIndex), guidedSteps.length - 1);
      const targetRoute = guidedSteps[safeIdx].guided!.route;
      const nextState: ActiveGuidedState = {
        tutorialId,
        stepIndex: safeIdx,
      };
      setActiveTutorial(null);
      setActiveGuided(nextState);
      try {
        window.sessionStorage.setItem(
          ACTIVE_GUIDED_KEY,
          JSON.stringify(nextState)
        );
      } catch {
        // ignora
      }
      if (pathname !== targetRoute) {
        router.push(targetRoute);
      }
    },
    [openTutorial, pathname, router]
  );

  const stopGuidedTour = useCallback(() => {
    setActiveGuided(null);
    try {
      window.sessionStorage.removeItem(ACTIVE_GUIDED_KEY);
    } catch {
      // ignora
    }
  }, []);

  const setGuidedStep = useCallback(
    (nextStepIndex: number) => {
      setActiveGuided((prev) => {
        if (!prev) return null;
        const next = { ...prev, stepIndex: nextStepIndex };
        try {
          window.sessionStorage.setItem(
            ACTIVE_GUIDED_KEY,
            JSON.stringify(next)
          );
        } catch {
          // ignora
        }
        return next;
      });
    },
    []
  );

  const value = useMemo<HelpContextValue>(
    () => ({
      openTutorial,
      closeTutorial,
      startGuidedTour,
      stopGuidedTour,
      progressByTutorial,
      saveProgress,
    }),
    [
      openTutorial,
      closeTutorial,
      startGuidedTour,
      stopGuidedTour,
      progressByTutorial,
      saveProgress,
    ]
  );

  return (
    <HelpContext.Provider value={value}>
      {children}

      {activeTutorial && (
        <Suspense fallback={null}>
          <TutorialModal
            tutorialId={activeTutorial.tutorialId}
            initialStep={activeTutorial.stepIndex}
            initialMode={activeTutorial.mode}
            onClose={closeTutorial}
            onStartGuided={(stepIdx) =>
              startGuidedTour(activeTutorial.tutorialId, stepIdx)
            }
          />
        </Suspense>
      )}

      {activeGuided && (
        <Suspense fallback={null}>
          <GuidedTour
            tutorialId={activeGuided.tutorialId}
            stepIndex={activeGuided.stepIndex}
            onStepChange={setGuidedStep}
            onClose={stopGuidedTour}
          />
        </Suspense>
      )}
    </HelpContext.Provider>
  );
}

export function useHelp() {
  const ctx = useContext(HelpContext);
  if (!ctx) {
    // Fallback seguro para páginas fora do DashboardShell (ex.: /docs público)
    return {
      openTutorial: () => {},
      closeTutorial: () => {},
      startGuidedTour: () => {},
      stopGuidedTour: () => {},
      progressByTutorial: {} as Record<string, TutorialProgressRecord>,
      saveProgress: () => {},
    };
  }
  return ctx;
}
