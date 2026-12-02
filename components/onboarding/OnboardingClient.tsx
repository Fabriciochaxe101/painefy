"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Sparkles } from "lucide-react";
import type { Community, Workspace } from "@/lib/types/database";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { PainefyLogo } from "@/components/ui/Logo";
import { ConnectDiscordCard } from "@/components/comunidades/ConnectDiscordCard";
import { ConnectTelegramCard } from "@/components/comunidades/ConnectTelegramCard";
import { useToast } from "@/components/ui/Toast";

interface OnboardingClientProps {
  initialWorkspace: Workspace | null;
  initialCommunities: Community[];
  urlFeedback?: { type: "success" | "error"; message: string } | null;
}

export function OnboardingClient({
  initialWorkspace,
  initialCommunities,
  urlFeedback,
}: OnboardingClientProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [workspace, setWorkspace] = useState<Workspace | null>(initialWorkspace);
  const [communities, setCommunities] =
    useState<Community[]>(initialCommunities);

  const [workspaceName, setWorkspaceName] = useState("");
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [skipping, setSkipping] = useState(false);

  useEffect(() => {
    if (urlFeedback) {
      toast({
        type: urlFeedback.type,
        title: urlFeedback.message,
      });
    }
  }, [urlFeedback, toast]);

  const hasWorkspace = Boolean(workspace);
  const hasDiscord = communities.some((c) => c.platform === "discord");
  const hasTelegram = communities.some((c) => c.platform === "telegram");
  const hasAnyCommunity = communities.length > 0;

  const activeStep = !hasWorkspace ? 1 : !hasAnyCommunity ? 2 : 3;

  const steps = [
    {
      number: 1,
      title: "Criar workspace",
      done: hasWorkspace,
      active: activeStep === 1,
    },
    {
      number: 2,
      title: "Conectar plataforma",
      done: hasAnyCommunity,
      active: activeStep === 2,
    },
    {
      number: 3,
      title: "Abrir o Inbox",
      done: false,
      active: activeStep === 3,
    },
  ];

  async function handleCreateWorkspace(e: FormEvent) {
    e.preventDefault();
    const clean = workspaceName.trim();
    if (clean.length < 2) {
      toast({
        type: "error",
        title: "Nome muito curto",
        description: "Informe pelo menos 2 caracteres para o workspace.",
      });
      return;
    }

    try {
      setCreatingWorkspace(true);
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean }),
      });
      const data = (await res.json()) as {
        workspace?: Workspace;
        error?: string;
      };
      if (!res.ok || !data.workspace) {
        throw new Error(data.error || "Erro ao criar workspace.");
      }

      setWorkspace(data.workspace);
      toast({
        type: "success",
        title: "Workspace criado",
        description: "Agora conecte seu servidor do Discord ou bot do Telegram.",
      });
      router.refresh();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao criar workspace",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreatingWorkspace(false);
    }
  }

  function handleCommunityConnected(community: Community) {
    setCommunities((prev) => {
      const filtered = prev.filter((c) => c.id !== community.id);
      return [...filtered, community];
    });
  }

  async function handleSkipOnboarding() {
    if (!workspace) {
      toast({
        type: "info",
        title: "Crie um workspace antes de continuar",
        description: "Dê um nome ao seu espaço de trabalho no Passo 1.",
      });
      return;
    }

    try {
      setSkipping(true);
      await fetch("/api/workspaces/onboarding", { method: "POST" });
      router.push(ROUTES.painel);
      router.refresh();
    } catch {
      router.push(ROUTES.painel);
    } finally {
      setSkipping(false);
    }
  }

  return (
    <div className="min-h-dvh bg-surface px-4 py-8 sm:px-6 lg:py-12">
      <div className="mx-auto flex max-w-5xl flex-col gap-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <PainefyLogo size="md" />
            <div>
              <h1 className="heading-page text-text-primary">
                Configure sua comunidade
              </h1>
              <p className="mt-1 text-base text-text-secondary">
                Três passos rápidos para começar a usar o Painefy.
              </p>
            </div>
          </div>

          {workspace && (
            <Button
              variant="ghost"
              size="sm"
              loading={skipping}
              onClick={handleSkipOnboarding}
            >
              Pular por agora →
            </Button>
          )}
        </div>

        {/* Stepper visual de 3 passos */}
        <Card padding="md">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            {steps.map((step, index) => (
              <div
                key={step.number}
                className="flex flex-1 items-center gap-3"
              >
                <div
                  className={cn(
                    "flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-medium transition-colors",
                    step.done
                      ? "bg-success text-text-on-dark"
                      : step.active
                        ? "bg-accent text-text-on-dark"
                        : "bg-secondary text-text-secondary"
                  )}
                >
                  {step.done ? <Check className="h-4 w-4" /> : step.number}
                </div>

                <div className="min-w-0">
                  <p className="text-xs text-text-secondary">
                    Passo {step.number}
                  </p>
                  <p
                    className={cn(
                      "truncate text-sm font-medium",
                      step.active || step.done
                        ? "text-text-primary"
                        : "text-text-secondary"
                    )}
                  >
                    {step.title}
                  </p>
                </div>

                {index < steps.length - 1 && (
                  <div
                    className={cn(
                      "hidden h-px flex-1 sm:block mx-2",
                      step.done ? "bg-success" : "bg-border-default"
                    )}
                  />
                )}
              </div>
            ))}
          </div>
        </Card>

        {/* Passo 1: Workspace */}
        <Card padding="lg">
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-accent">Passo 1</span>
              {workspace && (
                <Badge variant="success">
                  <Check className="h-3.5 w-3.5" />
                  {workspace.name}
                </Badge>
              )}
            </div>
            <CardTitle>Criar workspace</CardTitle>
            <CardDescription>
              Identificação principal do seu canal, live ou comunidade.
            </CardDescription>
          </CardHeader>

          {!workspace ? (
            <form
              onSubmit={handleCreateWorkspace}
              className="flex flex-col gap-4 sm:flex-row sm:items-end"
            >
              <Input
                label="Nome do workspace"
                placeholder="Ex.: Comunidade do Rafa"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                required
              />
              <Button
                type="submit"
                variant="primary"
                loading={creatingWorkspace}
                className="shrink-0"
              >
                Criar workspace
              </Button>
            </form>
          ) : (
            <p className="text-base text-text-secondary">
              Workspace ativo:{" "}
              <span className="font-medium text-text-primary">
                {workspace.name}
              </span>
              .
            </p>
          )}
        </Card>

        {/* Passo 2: Conectar Discord ou Telegram (mesmos componentes do painel) */}
        <div className="grid gap-6 md:grid-cols-2">
          <Card padding="lg">
            <ConnectDiscordCard
              workspaceId={workspace?.id ?? null}
              returnTo={ROUTES.onboarding}
              isConnected={hasDiscord}
              disabled={!workspace}
              onConnected={handleCommunityConnected}
            />
          </Card>

          <Card padding="lg">
            <ConnectTelegramCard
              workspaceId={workspace?.id ?? null}
              isConnected={hasTelegram}
              disabled={!workspace}
              onConnected={handleCommunityConnected}
            />
          </Card>
        </div>

        {/* Aviso LGPD de Controlador / Operador e texto pronto para #regras */}
        <Card padding="lg" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-text-primary">
                Transparência LGPD para sua comunidade
              </h3>
              <p className="mt-1 text-sm text-text-secondary">
                Como responsável pela comunidade, você é o <strong>Controlador</strong> dos dados dos membros e o Painefy atua como <strong>Operador</strong>. Avise os membros no canal de regras que o painel registra mensagens para atendimento e moderação.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(
                  "Aviso de Privacidade: esta comunidade utiliza o Painefy para organizar atendimento, comandos, moderação e acessos VIP. Mensagens e identificadores públicos podem ser processados para suporte, segurança anti-spam e controle de assinatura. Para exercer direitos previstos na LGPD, utilize o Portal do Titular."
                );
                toast({ type: "success", title: "Aviso copiado para #regras" });
              }}
            >
              Copiar texto para #regras
            </Button>
          </div>
        </Card>

        {/* Passo 3: Abrir Inbox */}
        {communities.length > 0 && (
          <Card
            featured
            padding="lg"
            className="bg-cta-dark text-text-on-dark border-transparent"
          >
            <div className="flex flex-wrap items-center justify-between gap-6">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm text-text-on-dark-muted">
                  <Sparkles className="h-4 w-4" />
                  <span>{communities.length} comunidade(s) pronta(s)</span>
                </div>
                <h2 className="heading-section text-text-on-dark">
                  Tudo pronto para responder sua comunidade
                </h2>
                <div className="flex flex-wrap gap-2 pt-1">
                  {communities.map((c) => (
                    <Badge key={c.id} variant={c.platform}>
                      {c.name}
                    </Badge>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {communities.find((c) => c.platform === "discord") && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      router.push(
                        ROUTES.comunidadePermissoes(
                          communities.find((c) => c.platform === "discord")!.id
                        )
                      )
                    }
                  >
                    Diagnosticar permissões
                  </Button>
                )}
                <Button
                  variant="white"
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                  onClick={() => router.push(ROUTES.inbox)}
                >
                  Abrir Inbox
                </Button>
              </div>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
