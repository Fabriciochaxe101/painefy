"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  FolderLock,
  HelpCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";
import { hasPermBit } from "@/lib/discord/permissions";
import type { Community } from "@/lib/types/database";
import type { FullDiscordPermissionsState } from "@/lib/discord/permissions-api";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";
import { ContextualErrorHelpBox } from "@/components/help/ContextualErrorHelpBox";
import { ConfigTestButton } from "@/components/help/ConfigTestButton";
import { useHelp } from "@/components/help/HelpContext";
import { DiscordRolesTab } from "@/components/comunidades/permissions/DiscordRolesTab";
import { DiscordChannelsTab } from "@/components/comunidades/permissions/DiscordChannelsTab";
import { DiscordSnapshotsTab } from "@/components/comunidades/permissions/DiscordSnapshotsTab";
import { DiscordVisualGuide } from "@/components/comunidades/permissions/DiscordVisualGuide";

type PermTab = "diagnostico" | "cargos" | "canais" | "backups";

export function DiscordPermissionsClient({
  community,
}: {
  community: Community;
}) {
  const { toast } = useToast();
  const { openTutorial } = useHelp();

  const [tab, setTab] = useState<PermTab>("diagnostico");
  const [state, setState] = useState<FullDiscordPermissionsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [rechecking, setRechecking] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchDiagnosis = useCallback(async (swr = false) => {
    const cacheKey = `discord_perms:${community.id}`;
    try {
      if (swr) {
        const hit = readPanelCache<FullDiscordPermissionsState>(cacheKey, 45_000);
        if (hit) {
          setState(hit.data);
          setLoading(false);
          if (hit.isFresh) return;
        } else {
          setLoading(true);
        }
      } else {
        setLoading(true);
      }
      setLoadError(null);
      const res = await fetch(
        `/api/communities/${community.id}/permissions/diagnose`,
        { cache: "no-store" }
      );
      const data = (await res.json()) as {
        state?: FullDiscordPermissionsState;
        error?: string;
      };
      if (!res.ok || !data.state) {
        throw new Error(data.error || "Não foi possível diagnosticar o servidor.");
      }
      setState(data.state);
      writePanelCache(cacheKey, data.state);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Falha ao carregar permissões."
      );
    } finally {
      setLoading(false);
    }
  }, [community.id]);

  useEffect(() => {
    void fetchDiagnosis(true);
  }, [fetchDiagnosis]);

  async function handleRecheck() {
    try {
      setRechecking(true);
      setLoadError(null);
      const res = await fetch(
        `/api/communities/${community.id}/permissions/diagnose`,
        { method: "POST" }
      );
      const data = (await res.json()) as {
        state?: FullDiscordPermissionsState;
        error?: string;
      };
      if (!res.ok || !data.state) {
        throw new Error(data.error || "Falha na verificação.");
      }
      setState(data.state);
      toast({ type: "success", title: "Diagnóstico atualizado" });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Erro ao verificar novamente.";
      setLoadError(msg);
      toast({ type: "error", title: "Erro ao verificar", description: msg });
    } finally {
      setRechecking(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <Link
            href={ROUTES.comunidades}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para Comunidades
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="heading-page text-text-primary">
              Permissões &amp; Segurança · {community.name}
            </h1>
            <Badge variant="neutral">
              {community.discord_bot_mode === "custom"
                ? "Bot próprio"
                : "Bot oficial"}
            </Badge>
          </div>
          <p className="text-sm text-text-secondary">
            Diagnóstico automático, editor de cargos, permissões de canais, simulador efetivo e backups.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <HelpButton tutorialId="discord-permissions-diagnose" />
          <ConfigTestButton
            targetType="permissions"
            communityId={community.id}
            getPayload={() => ({
              permissions: {
                botHighestPosition: state?.botHighestPosition ?? 0,
                hasManageRoles: state
                  ? hasPermBit(state.botEffectiveGuildPerms, BigInt(1) << BigInt(28))
                  : false,
                targetRoleName: "Cargo de teste",
                targetRolePosition: 0,
              },
            })}
          />
          <Link href={ROUTES.comunidadesMonitoramento}>
            <Button variant="outline" size="sm">
              Monitoramento
            </Button>
          </Link>
          <Button
            variant="secondary"
            size="sm"
            loading={rechecking}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void handleRecheck()}
          >
            Verificar novamente
          </Button>
        </div>
      </div>

      {/* Navegação por abas no padrão em pílula */}
      <div className="flex flex-wrap gap-1.5 rounded-full border border-border-default bg-primary p-1.5 w-fit">
        {(
          [
            { id: "diagnostico", label: "Diagnóstico", icon: ShieldCheck },
            { id: "cargos", label: "Cargos", icon: Users },
            { id: "canais", label: "Canais & Simulador", icon: FolderLock },
            { id: "backups", label: "Backups & Restauração", icon: Archive },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition-colors cursor-pointer",
                tab === item.id
                  ? "bg-accent text-text-on-dark"
                  : "text-text-secondary hover:bg-surface hover:text-text-primary"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loadError && (
        <div className="space-y-2">
          <Card padding="md" className="border-error/30 bg-error-soft">
            <p className="text-sm font-medium text-text-primary">{loadError}</p>
          </Card>
          <ContextualErrorHelpBox error={loadError} severity="critical" />
        </div>
      )}

      {loading && !state ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-3xl" />
          <Skeleton className="h-44 w-full rounded-3xl" />
        </div>
      ) : !state ? null : tab === "diagnostico" ? (
        <div className="space-y-5">
          {/* Resumo de Bot, Intents e Audit Log */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card padding="sm">
              <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                Bot conectado
              </p>
              <p className="mt-1 text-base font-semibold text-text-primary">
                @{state.botUsername}
              </p>
              <p className="mt-0.5 text-xs text-text-secondary">
                Posição na hierarquia: {state.botIsOwner ? "Dono" : state.botHighestPosition}
              </p>
            </Card>

            <Card padding="sm">
              <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                Message Content Intent
              </p>
              <div className="mt-1.5">
                <Badge
                  variant={
                    state.intents.messageContent === "enabled"
                      ? "success"
                      : state.intents.messageContent === "disabled"
                        ? "error"
                        : "neutral"
                  }
                >
                  {state.intents.messageContent === "enabled"
                    ? "Ativado"
                    : state.intents.messageContent === "disabled"
                      ? "Desativado"
                      : "Não foi possível verificar"}
                </Badge>
              </div>
            </Card>

            <Card padding="sm">
              <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                Server Members Intent
              </p>
              <div className="mt-1.5">
                <Badge
                  variant={
                    state.intents.guildMembers === "enabled"
                      ? "success"
                      : state.intents.guildMembers === "disabled"
                        ? "warning"
                        : "neutral"
                  }
                >
                  {state.intents.guildMembers === "enabled"
                    ? "Ativado"
                    : state.intents.guildMembers === "disabled"
                      ? "Desativado"
                      : "Não foi possível verificar"}
                </Badge>
              </div>
            </Card>

            <Card padding="sm">
              <p className="text-[11px] uppercase tracking-wider text-text-secondary">
                Acesso ao Audit Log
              </p>
              <div className="mt-1.5">
                <Badge
                  variant={
                    state.auditLogAccess === "yes"
                      ? "success"
                      : state.auditLogAccess === "no"
                        ? "warning"
                        : "neutral"
                  }
                >
                  {state.auditLogAccess === "yes"
                    ? "Autorizado"
                    : state.auditLogAccess === "no"
                      ? "Negado"
                      : "Não foi possível verificar"}
                </Badge>
              </div>
            </Card>
          </div>

          {/* Achados detalhados */}
          <div className="space-y-3">
            {state.diagnostics.map((d, idx) => (
              <Card
                key={`${d.code}-${idx}`}
                padding="md"
                className={cn(
                  d.status === "issue" && d.severity === "critical"
                    ? "border-error/40"
                    : d.status === "issue" && d.severity === "warning"
                      ? "border-warning/40"
                      : undefined
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {d.status === "ok" ? (
                        <CheckCircle2 className="h-4 w-4 text-success" />
                      ) : d.status === "unverifiable" ? (
                        <HelpCircle className="h-4 w-4 text-text-secondary" />
                      ) : d.severity === "critical" ? (
                        <ShieldAlert className="h-4 w-4 text-error" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-warning" />
                      )}

                      <h3 className="text-sm font-semibold text-text-primary">
                        {d.title}
                      </h3>

                      <Badge
                        variant={
                          d.status === "ok"
                            ? "success"
                            : d.status === "unverifiable"
                              ? "neutral"
                              : d.severity === "critical"
                                ? "error"
                                : "warning"
                        }
                      >
                        {d.status === "ok"
                          ? "OK"
                          : d.status === "unverifiable"
                            ? "Não foi possível verificar"
                            : d.severity === "critical"
                              ? "Crítico"
                              : d.severity === "warning"
                                ? "Atenção"
                                : "Informativo"}
                      </Badge>
                    </div>

                    <p className="text-xs leading-relaxed text-text-secondary">
                      {d.description}
                    </p>

                    {d.affectedFeatures.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-medium text-text-secondary">
                          Afeta:
                        </span>
                        {d.affectedFeatures.map((feat) => (
                          <Badge key={feat} variant="neutral">
                            {feat}
                          </Badge>
                        ))}
                      </div>
                    )}

                    <p className="text-xs text-text-primary">
                      <strong>Solução recomendada:</strong> {d.recommendedFix}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {d.tutorialId && (
                      <Button
                        variant="outline"
                        size="sm"
                        leftIcon={<HelpCircle className="h-3.5 w-3.5" />}
                        onClick={() =>
                          openTutorial(d.tutorialId!, {
                            stepIndex: d.stepIndex ?? 0,
                            mode: "demo",
                          })
                        }
                      >
                        Como corrigir?
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={rechecking}
                      onClick={() => void handleRecheck()}
                    >
                      Verificar novamente
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>

          <DiscordVisualGuide
            guildName={state.guildName}
            botUsername={state.botUsername}
            botEffectiveGuildPerms={state.botEffectiveGuildPerms}
            botHighestPosition={state.botHighestPosition}
            botIsOwner={state.botIsOwner}
            auditLogAccess={state.auditLogAccess}
            roles={state.roles}
            onRecheck={() => void handleRecheck()}
            rechecking={rechecking}
          />
        </div>
      ) : tab === "cargos" ? (
        <DiscordRolesTab
          communityId={community.id}
          guildId={state.guildId}
          roles={state.roles}
          botHighestPosition={state.botHighestPosition}
          botIsOwner={state.botIsOwner}
          onRefresh={fetchDiagnosis}
        />
      ) : tab === "canais" ? (
        <DiscordChannelsTab
          communityId={community.id}
          guildId={state.guildId}
          roles={state.roles}
          channels={state.channels}
          onRefresh={fetchDiagnosis}
        />
      ) : (
        <DiscordSnapshotsTab
          communityId={community.id}
          onRestored={fetchDiagnosis}
        />
      )}
    </div>
  );
}
