"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Compass,
  ExternalLink,
  History,
  MousePointerClick,
  Play,
  RotateCcw,
  Search,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge, PlatformBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useHelp } from "@/components/help/HelpContext";
import { searchTutorials, TUTORIAL_REGISTRY } from "@/lib/tutorials/registry";
import {
  TUTORIAL_CATEGORY_LABELS,
  type TutorialCategory,
  type TutorialDifficulty,
  type TutorialPlatform,
} from "@/lib/tutorials/types";

const DIFFICULTY_LABELS: Record<TutorialDifficulty, string> = {
  iniciante: "Iniciante",
  intermediario: "Intermediário",
  avancado: "Avançado",
};

const QUICK_SUGGESTIONS = [
  "Meu bot não consegue dar cargo",
  "bot próprio discord",
  "botfather telegram",
  "permissões canal",
  "webhooks hmac",
  "chave ia byok",
];

export function HelpCenterWidget() {
  const { openTutorial, startGuidedTour, progressByTutorial } = useHelp();

  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<TutorialPlatform | "all">("all");
  const [category, setCategory] = useState<TutorialCategory | "all">("all");
  const [difficulty, setDifficulty] = useState<TutorialDifficulty | "all">(
    "all"
  );

  const results = useMemo(
    () =>
      searchTutorials({
        query,
        platform,
        category,
        difficulty,
      }),
    [query, platform, category, difficulty]
  );

  const resumeItems = useMemo(() => {
    return Object.values(progressByTutorial)
      .map((prog) => {
        const tut = TUTORIAL_REGISTRY.find((t) => t.id === prog.tutorialId);
        if (!tut) return null;
        return { prog, tut };
      })
      .filter(
        (
          item
        ): item is {
          prog: (typeof progressByTutorial)[string];
          tut: (typeof TUTORIAL_REGISTRY)[number];
        } => item !== null
      )
      .sort(
        (a, b) =>
          new Date(b.prog.updatedAt).getTime() -
          new Date(a.prog.updatedAt).getTime()
      );
  }, [progressByTutorial]);

  const completedCount = resumeItems.filter((i) => i.prog.completed).length;

  return (
    <section
      aria-label="Central de Ajuda Interativa Painefy"
      className="space-y-6"
    >
      <Card padding="lg" className="space-y-5 rounded-3xl">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-5 w-5 text-accent" />
              <h2 className="heading-section text-text-primary">
                Tutoriais Interativos &amp; Demonstrações Animadas
              </h2>
              <Badge variant="primary">
                {TUTORIAL_REGISTRY.length} guias visuais
              </Badge>
              {completedCount > 0 && (
                <Badge variant="success">{completedCount} concluído(s)</Badge>
              )}
            </div>
            <p className="text-sm text-text-secondary">
              Busque sua dúvida (ex.: &ldquo;Meu bot não consegue dar cargo&rdquo;) ou filtre por módulo para assistir à simulação animada, praticar no mockup ou iniciar o tour guiado na página real.
            </p>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-[1fr_auto_auto_auto]">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='Buscar: "Meu bot não consegue dar cargo", "oauth2", "telegram"...'
            leftIcon={<Search className="h-4 w-4" />}
          />

          <select
            aria-label="Filtrar por plataforma"
            value={platform}
            onChange={(e) =>
              setPlatform(e.target.value as TutorialPlatform | "all")
            }
            className="h-11 rounded-full border border-border-default bg-primary px-4 text-sm text-text-primary focus:border-accent focus:outline-none"
          >
            <option value="all">Todas plataformas</option>
            <option value="discord">Discord</option>
            <option value="telegram">Telegram</option>
            <option value="geral">Painefy (Geral)</option>
          </select>

          <select
            aria-label="Filtrar por categoria"
            value={category}
            onChange={(e) =>
              setCategory(e.target.value as TutorialCategory | "all")
            }
            className="h-11 rounded-full border border-border-default bg-primary px-4 text-sm text-text-primary focus:border-accent focus:outline-none"
          >
            <option value="all">Todas categorias</option>
            {(
              Object.entries(TUTORIAL_CATEGORY_LABELS) as [
                TutorialCategory,
                string,
              ][]
            ).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por nível"
            value={difficulty}
            onChange={(e) =>
              setDifficulty(e.target.value as TutorialDifficulty | "all")
            }
            className="h-11 rounded-full border border-border-default bg-primary px-4 text-sm text-text-primary focus:border-accent focus:outline-none"
          >
            <option value="all">Todos níveis</option>
            <option value="iniciante">Iniciante</option>
            <option value="intermediario">Intermediário</option>
            <option value="avancado">Avançado</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-text-secondary">Sugestões rápidas:</span>
          {QUICK_SUGGESTIONS.map((sugg) => (
            <button
              key={sugg}
              type="button"
              onClick={() => setQuery(sugg)}
              className="rounded-full border border-border-default bg-surface px-2.5 py-1 text-text-secondary transition-colors hover:border-accent/40 hover:text-text-primary cursor-pointer"
            >
              {sugg}
            </button>
          ))}
          {(query || platform !== "all" || category !== "all" || difficulty !== "all") && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setPlatform("all");
                setCategory("all");
                setDifficulty("all");
              }}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-accent hover:underline cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Limpar filtros
            </button>
          )}
        </div>
      </Card>

      {resumeItems.length > 0 && !query && platform === "all" && category === "all" && difficulty === "all" && (
        <Card padding="lg" className="space-y-3 rounded-3xl">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-semibold text-text-primary">
              Continuar de onde você parou
            </h3>
          </div>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {resumeItems.slice(0, 3).map(({ prog, tut }) => (
              <div
                key={tut.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-border-default bg-surface p-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-text-secondary">
                      {TUTORIAL_CATEGORY_LABELS[tut.category]}
                    </span>
                    {prog.completed ? (
                      <Badge variant="success">Concluído</Badge>
                    ) : (
                      <Badge variant="primary">
                        Etapa {prog.currentStep + 1}/{tut.steps.length}
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm font-medium text-text-primary">
                    {tut.title}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<Play className="h-3.5 w-3.5" />}
                  onClick={() =>
                    openTutorial(tut.id, {
                      stepIndex: prog.completed ? 0 : prog.currentStep,
                      mode: prog.mode === "interactive" ? "interactive" : "demo",
                    })
                  }
                >
                  {prog.completed ? "Rever tutorial" : "Retomar agora"}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {results.length === 0 ? (
        <Card padding="lg" className="rounded-3xl text-center">
          <p className="text-sm font-medium text-text-primary">
            Nenhum tutorial encontrado para &ldquo;{query}&rdquo;.
          </p>
          <p className="mt-1 text-xs text-text-secondary">
            Tente termos mais curtos como &ldquo;cargo&rdquo;, &ldquo;bot&rdquo;, &ldquo;webhook&rdquo;, &ldquo;telegram&rdquo; ou limpe os filtros acima.
          </p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {results.map((tut) => {
            const prog = progressByTutorial[tut.id];
            const hasGuided = tut.steps.some((s) => Boolean(s.guided));
            return (
              <Card
                key={tut.id}
                padding="lg"
                className="flex flex-col justify-between gap-4 rounded-3xl"
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {tut.platform === "discord" ||
                      tut.platform === "telegram" ? (
                        <PlatformBadge platform={tut.platform} />
                      ) : (
                        <Badge variant="neutral">Painefy</Badge>
                      )}
                      <Badge variant="neutral">
                        {TUTORIAL_CATEGORY_LABELS[tut.category]}
                      </Badge>
                      <Badge variant="neutral">
                        {DIFFICULTY_LABELS[tut.difficulty]}
                      </Badge>
                    </div>

                    {prog?.completed ? (
                      <Badge variant="success">
                        <CheckCircle2 className="h-3 w-3" />
                        Concluído
                      </Badge>
                    ) : prog ? (
                      <Badge variant="primary">
                        Etapa {prog.currentStep + 1}/{tut.steps.length}
                      </Badge>
                    ) : (
                      <span className="text-[11px] text-text-secondary">
                        {tut.steps.length}{" "}
                        {tut.steps.length === 1 ? "etapa" : "etapas"}
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="text-base font-semibold text-text-primary">
                      {tut.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-text-secondary">
                      {tut.description}
                    </p>
                  </div>

                  <p className="text-[11px] text-text-secondary">
                    Referência: {tut.interfaceVersion}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-border-default pt-3">
                  <Button
                    size="sm"
                    variant="primary"
                    leftIcon={<Play className="h-3.5 w-3.5" />}
                    onClick={() => openTutorial(tut.id, { mode: "demo" })}
                  >
                    Assistir demonstração
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={<MousePointerClick className="h-3.5 w-3.5" />}
                    onClick={() =>
                      openTutorial(tut.id, { mode: "interactive" })
                    }
                  >
                    Aprender fazendo
                  </Button>
                  {hasGuided && (
                    <Button
                      size="sm"
                      variant="outline"
                      leftIcon={<Compass className="h-3.5 w-3.5" />}
                      onClick={() => startGuidedTour(tut.id, 0)}
                    >
                      Me guie
                    </Button>
                  )}
                  <Link
                    href={tut.relatedRoute}
                    className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                  >
                    Abrir tela
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
}
