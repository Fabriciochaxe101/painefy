"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ExternalLink, KeyRound } from "lucide-react";
import type { Community } from "@/lib/types/database";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge, DiscordIcon, PlatformBadge } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";
import { ContextualErrorHelpBox } from "@/components/help/ContextualErrorHelpBox";

export interface ConnectDiscordCardProps {
  workspaceId: string | null;
  returnTo: string;
  isConnected?: boolean;
  disabled?: boolean;
  compactHeader?: boolean;
  onConnected?: (community: Community) => void;
}

export function ConnectDiscordCard({
  workspaceId,
  returnTo,
  isConnected = false,
  disabled = false,
  compactHeader = false,
  onConnected,
}: ConnectDiscordCardProps) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"official" | "custom">("official");
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [loadingInvite, setLoadingInvite] = useState(false);
  const [guildId, setGuildId] = useState("");
  const [customBotToken, setCustomBotToken] = useState("");
  const [linking, setLinking] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId) {
      setInviteUrl(null);
      return;
    }

    let cancelled = false;
    setLoadingInvite(true);
    const params = new URLSearchParams({
      workspaceId,
      returnTo,
    });

    fetch(`/api/communities/discord?${params.toString()}`, {
      cache: "no-store",
    })
      .then((res) => res.json())
      .then((data: { inviteUrl?: string | null }) => {
        if (!cancelled) {
          setInviteUrl(data.inviteUrl ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) setInviteUrl(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingInvite(false);
      });

    return () => {
      cancelled = true;
    };
  }, [workspaceId, returnTo]);

  async function handleLinkByGuildId(e: FormEvent) {
    e.preventDefault();
    if (!workspaceId || disabled) return;
    setConnectError(null);

    try {
      setLinking(true);
      const res = await fetch("/api/communities/discord", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          guildId: guildId.trim(),
          ...(mode === "custom" ? { customBotToken: customBotToken.trim() } : {}),
        }),
      });

      const data = (await res.json()) as {
        community?: Community;
        error?: string;
      };

      if (!res.ok || !data.community) {
        throw new Error(data.error || "Não foi possível vincular o servidor.");
      }

      setGuildId("");
      setCustomBotToken("");
      toast({
        type: "success",
        title:
          mode === "custom"
            ? "Bot próprio Discord conectado"
            : "Servidor Discord conectado",
        description: `"${data.community.name}" vinculado com sucesso.`,
      });
      onConnected?.(data.community);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao conectar Discord.";
      setConnectError(msg);
      toast({
        type: "error",
        title: "Erro ao conectar Discord",
        description: msg,
      });
    } finally {
      setLinking(false);
    }
  }

  return (
    <div className={disabled ? "pointer-events-none opacity-60" : undefined}>
      {!compactHeader && (
        <div className="mb-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-discord-soft text-discord">
              <DiscordIcon className="h-6 w-6" />
            </div>
            {isConnected ? (
              <Badge variant="success">Conectado</Badge>
            ) : (
              <PlatformBadge platform="discord" />
            )}
          </div>
          <h3 className="text-lg font-medium text-text-primary">
            Conectar Discord
          </h3>
          <p className="mt-1 text-sm text-text-secondary">
            Conecte usando o bot oficial ou um bot próprio do seu Discord Developer Portal.
          </p>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-full border border-border-default bg-surface p-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode("official");
              setConnectError(null);
            }}
            className={cn(
              "rounded-full px-3 py-1 font-medium transition-colors cursor-pointer",
              mode === "official"
                ? "bg-primary text-text-primary shadow-xs"
                : "text-text-secondary hover:text-text-primary"
            )}
          >
            Bot oficial
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("custom");
              setConnectError(null);
            }}
            className={cn(
              "rounded-full px-3 py-1 font-medium transition-colors cursor-pointer",
              mode === "custom"
                ? "bg-primary text-text-primary shadow-xs"
                : "text-text-secondary hover:text-text-primary"
            )}
          >
            Bot próprio
          </button>
        </div>

        <HelpButton
          tutorialId={
            mode === "custom"
              ? "discord-connect-custom-bot"
              : "discord-connect-official"
          }
          variant="inline"
          label={mode === "custom" ? "Como criar bot próprio?" : "Como conectar?"}
        />
      </div>

      {connectError && (
        <ContextualErrorHelpBox
          error={connectError}
          severity="warning"
          className="mb-4"
        />
      )}

      {mode === "official" ? (
        <div className="flex flex-col gap-5">
          {inviteUrl ? (
            <a href={inviteUrl} target="_self">
              <Button
                type="button"
                variant="primary"
                fullWidth
                leftIcon={<DiscordIcon className="h-4 w-4" />}
                rightIcon={<ExternalLink className="h-4 w-4" />}
              >
                Convidar bot para o Discord
              </Button>
            </a>
          ) : (
            <div className="rounded-2xl border border-border-default bg-surface p-4 text-sm text-text-secondary">
              {loadingInvite
                ? "Gerando link oficial de convite..."
                : "Configure DISCORD_CLIENT_ID e DISCORD_BOT_TOKEN no servidor para gerar o link de convite."}
            </div>
          )}

          <form
            onSubmit={handleLinkByGuildId}
            className="flex flex-col gap-3 border-t border-border-default pt-5"
          >
            <Input
              label="Ou vincular pelo ID do servidor"
              placeholder="Ex.: 123456789012345678"
              value={guildId}
              onChange={(e) => setGuildId(e.target.value)}
              helperText="Use quando o bot oficial já estiver dentro do servidor."
            />
            <Button
              type="submit"
              variant="secondary"
              loading={linking}
              disabled={!guildId.trim() || !workspaceId}
            >
              Vincular servidor
            </Button>
          </form>
        </div>
      ) : (
        <form onSubmit={handleLinkByGuildId} className="flex flex-col gap-4">
          <Input
            label="ID do servidor Discord"
            placeholder="Ex.: 123456789012345678"
            value={guildId}
            onChange={(e) => setGuildId(e.target.value)}
            helperText="Ative o Modo Desenvolvedor no Discord → botão direito no servidor → Copiar ID."
            required
          />
          <Input
            label="Token do Bot Próprio"
            type="password"
            placeholder="Token gerado na aba Bot do Developer Portal"
            value={customBotToken}
            onChange={(e) => setCustomBotToken(e.target.value)}
            leftIcon={<KeyRound className="h-4 w-4" />}
            helperText="Criptografado com AES-256-GCM no servidor. Nunca use token de conta pessoal."
            required
          />
          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={linking}
            disabled={!guildId.trim() || !customBotToken.trim() || !workspaceId}
            leftIcon={<DiscordIcon className="h-4 w-4" />}
          >
            Conectar bot próprio
          </Button>
        </form>
      )}
    </div>
  );
}
