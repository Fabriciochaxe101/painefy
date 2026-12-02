"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Hand,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { AnimatedCursor } from "@/components/help/AnimatedCursor";
import { ElementHighlight } from "@/components/help/ElementHighlight";
import { TutorialMockup } from "@/components/help/TutorialMockup";
import { TutorialProgress } from "@/components/help/TutorialProgress";
import { useHelp } from "@/components/help/HelpContext";
import type {
  DemoAction,
  InteractiveRequirement,
  TutorialDefinition,
} from "@/lib/tutorials/types";

export interface TutorialPlayerProps {
  tutorial: TutorialDefinition;
  initialStep?: number;
  initialMode?: "demo" | "interactive";
  onStartGuided?: (stepIndex: number) => void;
  onClose?: () => void;
}

export function TutorialPlayer({
  tutorial,
  initialStep = 0,
  initialMode = "demo",
  onStartGuided,
  onClose,
}: TutorialPlayerProps) {
  const { saveProgress } = useHelp();

  const [stepIndex, setStepIndex] = useState(() =>
    Math.min(Math.max(0, initialStep), Math.max(0, tutorial.steps.length - 1))
  );
  const [mode, setMode] = useState<"demo" | "interactive">(initialMode);
  const [playing, setPlaying] = useState(initialMode === "demo");
  const [speed, setSpeed] = useState<0.75 | 1 | 1.5>(1);
  const [reducedMotion, setReducedMotion] = useState(false);

  const [activeAction, setActiveAction] = useState<DemoAction | null>(null);
  const [typedValues, setTypedValues] = useState<Record<string, string>>({});
  const [simFields, setSimFields] = useState<Record<string, string | boolean>>(
    {}
  );
  const [simScreen, setSimScreen] = useState<string>("");

  const [cursorPos, setCursorPos] = useState({ x: 24, y: 24, visible: false, clicking: false });
  const [highlightRect, setHighlightRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [highlightVariant, setHighlightVariant] = useState<
    "accent" | "error" | "success"
  >("accent");
  const [interactiveFeedback, setInteractiveFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const cancelTokenRef = useRef(0);

  const step = tutorial.steps[stepIndex] ?? tutorial.steps[0];
  const hasGuided = tutorial.steps.some((s) => Boolean(s.guided));

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  // Reseta estado visual da simulação quando a etapa muda
  const resetStepVisuals = useCallback(() => {
    cancelTokenRef.current += 1;
    setActiveAction(null);
    setTypedValues({});
    setSimFields({ ...(step?.mockupState.fields ?? {}) });
    setSimScreen(step?.mockupState.screen ?? "");
    setCursorPos((p) => ({ ...p, visible: false, clicking: false }));
    setHighlightRect(null);
    setHighlightVariant("accent");
    setInteractiveFeedback(null);
  }, [step]);

  useEffect(() => {
    resetStepVisuals();
    const isLast = stepIndex >= tutorial.steps.length - 1;
    saveProgress(tutorial.id, mode, stepIndex, isLast && mode === "interactive");
  }, [mode, resetStepVisuals, saveProgress, stepIndex, tutorial.id, tutorial.steps.length]);

  const measureTarget = useCallback((targetId: string) => {
    const container = viewportRef.current;
    if (!container) return null;
    const target = container.querySelector<HTMLElement>(
      `[data-mockup-id="${targetId}"]`
    );
    if (!target) return null;
    const cRect = container.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    return {
      left: tRect.left - cRect.left,
      top: tRect.top - cRect.top,
      width: tRect.width,
      height: tRect.height,
      centerX: tRect.left - cRect.left + tRect.width / 2,
      centerY: tRect.top - cRect.top + tRect.height / 2,
      element: target,
    };
  }, []);

  // Aplica efeito visual de uma ação do mockup (para demo ou interação real)
  const applyMockupEffect = useCallback(
    (targetId: string, actionKind: string, value?: string) => {
      if (targetId === "dev-new-app-btn") {
        setSimScreen("create_modal");
      } else if (targetId === "dev-create-confirm-btn") {
        setSimScreen("general_info");
      } else if (targetId === "dev-nav-bot") {
        setSimScreen("bot_settings");
      } else if (targetId === "dev-intent-members") {
        setSimFields((prev) => ({ ...prev, membersIntent: !prev.membersIntent }));
      } else if (targetId === "dev-intent-content") {
        setSimFields((prev) => ({
          ...prev,
          messageContentIntent: !prev.messageContentIntent,
        }));
      } else if (targetId === "dev-reset-token-btn") {
        setSimFields((prev) => ({ ...prev, tokenVisible: true }));
      } else if (targetId === "dev-scope-bot") {
        setSimFields((prev) => ({ ...prev, scopeBot: !prev.scopeBot }));
      } else if (targetId === "dev-scope-commands") {
        setSimFields((prev) => ({ ...prev, scopeCommands: !prev.scopeCommands }));
      } else if (targetId === "dev-perm-manage-roles") {
        setSimFields((prev) => ({
          ...prev,
          permManageRoles: !prev.permManageRoles,
        }));
      } else if (targetId === "dev-perm-manage-msgs") {
        setSimFields((prev) => ({
          ...prev,
          permManageMessages: !prev.permManageMessages,
        }));
      } else if (targetId === "dev-guild-select" && value) {
        setSimFields((prev) => ({ ...prev, selectedGuild: value }));
      } else if (targetId === "ds-role-bot-move-up" || actionKind === "drag_up") {
        setSimFields((prev) => ({ ...prev, botAboveVip: true }));
      } else if (targetId === "ds-perm-manage-msgs") {
        setSimFields((prev) => ({
          ...prev,
          manageMessages: !prev.manageMessages,
        }));
      } else if (targetId === "ds-perm-manage-roles") {
        setSimFields((prev) => ({ ...prev, manageRoles: !prev.manageRoles }));
      } else if (targetId === "ds-ow-view-allow") {
        setSimFields((prev) => ({ ...prev, botViewChannel: "allow" }));
      } else if (targetId === "ds-ow-view-deny") {
        setSimFields((prev) => ({ ...prev, botViewChannel: "deny" }));
      } else if (targetId === "ds-ow-view-inherit") {
        setSimFields((prev) => ({ ...prev, botViewChannel: "inherit" }));
      } else if (targetId === "tg-bf-send") {
        setSimFields((prev) => ({
          ...prev,
          commandSent: "/newbot",
          botCreated: true,
        }));
      } else if (targetId === "tg-bf-disable-btn") {
        setSimFields((prev) => ({ ...prev, privacyDisabled: true }));
      }
    },
    []
  );

  // Motor determinístico e cancelável de animação automática ("Assistir demonstração")
  useEffect(() => {
    if (mode !== "demo" || !playing || !step) return;

    const token = ++cancelTokenRef.current;
    const actions = step.demoActions ?? [];
    const wait = (ms: number) =>
      new Promise<boolean>((resolve) => {
        const scaled = reducedMotion ? Math.min(180, ms) : Math.round(ms / speed);
        const timer = window.setTimeout(() => {
          resolve(cancelTokenRef.current === token);
        }, Math.max(80, scaled));
        const checkCancel = () => {
          if (cancelTokenRef.current !== token) {
            window.clearTimeout(timer);
            resolve(false);
          }
        };
        void checkCancel;
      });

    async function runSequence() {
      // Pequena espera para o layout Lazy montar
      const mounted = await wait(250);
      if (!mounted) return;

      for (const act of actions) {
        if (cancelTokenRef.current !== token) return;
        setActiveAction(act);

        const metrics = measureTarget(act.targetId);
        if (metrics) {
          if (act.kind === "scroll") {
            metrics.element.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
            await wait(260);
            if (cancelTokenRef.current !== token) return;
          }
          const updated = measureTarget(act.targetId) ?? metrics;
          setHighlightVariant("accent");
          setHighlightRect({
            left: updated.left,
            top: updated.top,
            width: updated.width,
            height: updated.height,
          });
          setCursorPos({
            x: updated.centerX,
            y: updated.centerY,
            visible: !reducedMotion,
            clicking: false,
          });
        }

        if (act.kind === "type" && act.value) {
          const full = act.value;
          const stepDelay = reducedMotion
            ? 25
            : Math.max(22, Math.round((act.durationMs ?? 700) / Math.max(1, full.length)));
          for (let i = 1; i <= full.length; i++) {
            if (cancelTokenRef.current !== token) return;
            setTypedValues((prev) => ({ ...prev, [act.targetId]: full.slice(0, i) }));
            const ok = await wait(stepDelay);
            if (!ok) return;
          }
        } else if (
          act.kind === "click" ||
          act.kind === "toggle" ||
          act.kind === "select" ||
          act.kind === "drag_up"
        ) {
          const ok1 = await wait(180);
          if (!ok1) return;
          setCursorPos((p) => ({ ...p, clicking: true }));
          applyMockupEffect(act.targetId, act.kind, act.value);
          const ok2 = await wait(260);
          if (!ok2) return;
          setCursorPos((p) => ({ ...p, clicking: false }));
          const ok3 = await wait(act.durationMs ?? 300);
          if (!ok3) return;
        } else {
          const ok = await wait(act.durationMs ?? 400);
          if (!ok) return;
        }
      }

      if (cancelTokenRef.current !== token) return;
      setActiveAction(null);
      const pauseDone = await wait(950);
      if (!pauseDone) return;

      if (stepIndex < tutorial.steps.length - 1) {
        setStepIndex((i) => i + 1);
      } else {
        setPlaying(false);
        saveProgress(tutorial.id, "demo", stepIndex, true);
      }
    }

    void runSequence();

    return () => {
      cancelTokenRef.current += 1;
    };
  }, [
    applyMockupEffect,
    measureTarget,
    mode,
    playing,
    reducedMotion,
    saveProgress,
    speed,
    step,
    stepIndex,
    tutorial.id,
    tutorial.steps.length,
  ]);

  // Validação de interações no modo "Aprender fazendo"
  function handleMockupInteract(
    targetId: string,
    action: InteractiveRequirement["action"],
    value?: string
  ) {
    applyMockupEffect(targetId, action, value);

    if (mode !== "interactive" || !step?.interactive) return;

    const req = step.interactive;
    const targetMatch = targetId === req.targetId;
    const actionMatch =
      req.action === action ||
      (req.action === "click" && (action === "toggle" || action === "drag_up"));

    if (targetMatch && actionMatch) {
      const m = measureTarget(targetId);
      if (m) {
        setHighlightVariant("success");
        setHighlightRect({
          left: m.left,
          top: m.top,
          width: m.width,
          height: m.height,
        });
      }
      setInteractiveFeedback({
        type: "success",
        message: "Correto! Avançando para a próxima etapa...",
      });

      window.setTimeout(() => {
        if (stepIndex < tutorial.steps.length - 1) {
          setStepIndex((i) => i + 1);
        } else {
          saveProgress(tutorial.id, "interactive", stepIndex, true);
          setInteractiveFeedback({
            type: "success",
            message: "Parabéns! Você concluiu todas as etapas práticas.",
          });
        }
      }, 650);
    } else {
      const expectedMetrics = measureTarget(req.targetId);
      if (expectedMetrics) {
        setHighlightVariant("error");
        setHighlightRect({
          left: expectedMetrics.left,
          top: expectedMetrics.top,
          width: expectedMetrics.width,
          height: expectedMetrics.height,
        });
      }
      setInteractiveFeedback({
        type: "error",
        message: req.wrongHint,
      });
    }
  }

  // Controles de teclado
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === " " && mode === "demo") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setStepIndex((i) => Math.min(tutorial.steps.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setStepIndex((i) => Math.max(0, i - 1));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, tutorial.steps.length]);

  const guidedTargetStepIdx = useMemo(() => {
    if (!step?.guided) return 0;
    const guidedSteps = tutorial.steps.filter((s) => Boolean(s.guided));
    const idx = guidedSteps.findIndex((s) => s.id === step.id);
    return idx >= 0 ? idx : 0;
  }, [step, tutorial.steps]);

  if (!step) return null;

  return (
    <div className="space-y-5">
      {/* Metadados + Modos */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={tutorial.platform === "discord" ? "discord" : tutorial.platform === "telegram" ? "telegram" : "neutral"}>
            {tutorial.platform === "discord"
              ? "Discord"
              : tutorial.platform === "telegram"
                ? "Telegram"
                : "Geral"}
          </Badge>
          <Badge variant="neutral">{tutorial.difficulty}</Badge>
          <span className="text-[11px] text-text-secondary">
            Ref.: {tutorial.interfaceVersion}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 rounded-full border border-border-default bg-surface p-1">
          <button
            type="button"
            onClick={() => {
              setMode("demo");
              setPlaying(true);
            }}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
              mode === "demo"
                ? "bg-primary text-text-primary shadow-xs"
                : "text-text-secondary hover:text-text-primary"
            )}
          >
            <Play className="h-3 w-3" />
            Assistir demonstração
          </button>

          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              setMode("interactive");
            }}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
              mode === "interactive"
                ? "bg-primary text-text-primary shadow-xs"
                : "text-text-secondary hover:text-text-primary"
            )}
          >
            <Hand className="h-3 w-3" />
            Aprender fazendo
          </button>

          {hasGuided && onStartGuided && (
            <button
              type="button"
              onClick={() => onStartGuided(guidedTargetStepIdx)}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-accent hover:bg-primary cursor-pointer"
            >
              <Compass className="h-3 w-3" />
              Me guie nesta página
            </button>
          )}
        </div>
      </div>

      <TutorialProgress
        currentStep={stepIndex}
        totalSteps={tutorial.steps.length}
      />

      <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
        {/* Lista lateral de etapas */}
        <div className="max-h-60 space-y-1 overflow-y-auto rounded-2xl border border-border-default bg-surface p-2.5 lg:max-h-[420px]">
          {tutorial.steps.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStepIndex(idx)}
              className={cn(
                "flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors cursor-pointer",
                idx === stepIndex
                  ? "bg-accent-soft font-semibold text-accent-soft-text"
                  : "text-text-secondary hover:bg-primary hover:text-text-primary"
              )}
            >
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-secondary text-[10px] font-bold text-text-primary">
                {idx < stepIndex ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                ) : (
                  idx + 1
                )}
              </span>
              <span className="line-clamp-2">{s.title.replace(/^\d+\.\s*/, "")}</span>
            </button>
          ))}
        </div>

        {/* Palco do mockup + explicação sincronizada */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-border-default bg-surface p-4">
            <h4 className="text-sm font-semibold text-text-primary">
              {step.title}
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-text-secondary">
              {step.explanation}
            </p>
            <p className="mt-1.5 text-[11px] font-medium text-success">
              Resultado esperado: {step.expectedResult}
            </p>
          </div>

          {mode === "interactive" && step.interactive && (
            <div
              className={cn(
                "rounded-2xl border px-3.5 py-2.5 text-xs",
                interactiveFeedback?.type === "error"
                  ? "border-error/40 bg-error-soft text-text-primary"
                  : interactiveFeedback?.type === "success"
                    ? "border-success/40 bg-success-soft text-text-primary"
                    : "border-accent/30 bg-accent-soft/40 text-text-primary"
              )}
            >
              <strong>Sua vez:</strong>{" "}
              {interactiveFeedback?.message ?? step.interactive.prompt}
            </div>
          )}

          {/* Área isolada do mockup com cursor animado e destaque */}
          <div
            ref={viewportRef}
            className="relative overflow-hidden rounded-2xl border border-border-default shadow-xs"
          >
            <TutorialMockup
              kind={step.mockupKind}
              screen={simScreen || step.mockupState.screen}
              fields={simFields}
              activeAction={activeAction}
              typedValues={typedValues}
              onInteract={handleMockupInteract}
            />

            <ElementHighlight
              rect={highlightRect}
              variant={highlightVariant}
            />
            <AnimatedCursor
              x={cursorPos.x}
              y={cursorPos.y}
              visible={mode === "demo" && cursorPos.visible}
              clicking={cursorPos.clicking}
              reducedMotion={reducedMotion}
            />
          </div>

          {/* Controles de reprodução */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1.5">
              {mode === "demo" && (
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  leftIcon={
                    playing ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )
                  }
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? "Pausar" : "Continuar"}
                </Button>
              )}

              <Button
                type="button"
                size="sm"
                variant="secondary"
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={() => {
                  setStepIndex(0);
                  resetStepVisuals();
                  if (mode === "demo") setPlaying(true);
                }}
              >
                Reiniciar
              </Button>

              {mode === "demo" && (
                <div className="ml-1 inline-flex rounded-full border border-border-default bg-surface p-0.5 text-[11px]">
                  {([0.75, 1, 1.5] as const).map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setSpeed(spd)}
                      className={cn(
                        "rounded-full px-2 py-0.5 font-medium cursor-pointer",
                        speed === spd
                          ? "bg-primary text-text-primary shadow-xs"
                          : "text-text-secondary"
                      )}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={stepIndex === 0}
                leftIcon={<ChevronLeft className="h-3.5 w-3.5" />}
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
              >
                Anterior
              </Button>
              {stepIndex < tutorial.steps.length - 1 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  rightIcon={<ChevronRight className="h-3.5 w-3.5" />}
                  onClick={() =>
                    setStepIndex((i) =>
                      Math.min(tutorial.steps.length - 1, i + 1)
                    )
                  }
                >
                  Próximo passo
                </Button>
              ) : (
                onClose && (
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={onClose}
                  >
                    Concluir
                  </Button>
                )
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
