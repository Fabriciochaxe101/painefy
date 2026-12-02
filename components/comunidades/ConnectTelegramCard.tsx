"use client";

import { useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import type { Community } from "@/lib/types/database";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge, PlatformBadge, TelegramIcon } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";
import { ContextualErrorHelpBox } from "@/components/help/ContextualErrorHelpBox";

export interface ConnectTelegramCardProps {
  workspaceId: string | null;
  isConnected?: boolean;
  disabled?: boolean;
  compactHeader?: boolean;
  onConnected?: (community: Community) => void;
}

export function ConnectTelegramCard({
  workspaceId,
  isConnected = false,
  disabled = false,
  compactHeader = false,
  onConnected,
}: ConnectTelegramCardProps) {
  const { toast } = useToast();
  const [botToken, setBotToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [webhookConflictUrl, setWebhookConflictUrl] = useState<string | null>(null);
  const [replaceWebhook, setReplaceWebhook] = useState(false);

  async function handleConnect(e: FormEvent) {
    e.preventDefault();
    if (!workspaceId || disabled) return;

    try {
      setConnecting(true);
      setConnectError(null);
      const res = await fetch("/api/communities/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          botToken: botToken.trim(),
          replaceExistingWebhook: replaceWebhook,
        }),
      });

      const data = (await res.json()) as {
        community?: Community;
        warning?: string | null;
        error?: string;
        code?: string;
        existingWebhookUrl?: string;
      };

      if (res.status === 409 && data.code === "telegram_webhook_conflict") {
        setWebhookConflictUrl(data.existingWebhookUrl ?? "serviço externo");
        throw new Error(
          data.error ||
            "Este bot já possui um webhook ativo em outro serviço. Confirme abaixo para substituir."
        );
      }

      if (!res.ok || !data.community) {
        throw new Error(data.error || "Erro ao conectar bot do Telegram.");
      }

      setBotToken("");
      setWebhookConflictUrl(null);
      setReplaceWebhook(false);
      toast({
        type: data.warning ? "info" : "success",
        title: data.warning
          ? "Telegram conectado com aviso"
          : "Telegram conectado",
        description:
          data.warning ??
          "Webhook registrado automaticamente. Já pode enviar mensagens no grupo.",
      });
      onConnected?.(data.community);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Erro ao conectar Telegram";
      setConnectError(message);
      toast({
        type: "error",
        title: "Erro ao conectar Telegram",
        description: message,
      });
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className={disabled ? "pointer-events-none opacity-60" : undefined}>
      {!compactHeader && (
        <div className="mb-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-telegram-soft text-telegram">
              <TelegramIcon className="h-6 w-6" />
            </div>
            {isConnected ? (
              <Badge variant="success">Conectado</Badge>
            ) : (
              <PlatformBadge platform="telegram" />
            )}
          </div>
          <h3 className="text-lg font-medium text-text-primary">
            Conectar Telegram
          </h3>
          <p className="mt-1 text-sm text-text-secondary">
            Cole o token gerado no @BotFather. O webhook oficial é registrado
            automaticamente com segurança.
          </p>
        </div>
      )}

      <form onSubmit={handleConnect} className="flex flex-col gap-5">
        <Input
          label="Token do BotFather"
          type="password"
          placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz"
          value={botToken}
          onChange={(e) => setBotToken(e.target.value)}
          leftIcon={<KeyRound className="h-4 w-4" />}
          helperText="Criptografado com AES-256 apenas no servidor. Use /setprivacy → Disable no @BotFather para ler mensagens do grupo."
          required
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <HelpButton
            tutorialId="telegram-connect-bot"
            variant="inline"
            label="Como criar bot no @BotFather?"
          />
          <HelpButton
            tutorialId="telegram-connect-bot"
            variant="pill"
            mode="demo"
            label="Ver demonstração"
          />
        </div>

        {webhookConflictUrl && (
          <label className="flex cursor-pointer items-start gap-2 rounded-2xl border border-warning/35 bg-warning-soft p-3 text-xs text-text-primary">
            <input
              type="checkbox"
              checked={replaceWebhook}
              onChange={(e) => setReplaceWebhook(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <span>
              Substituir o webhook externo atual (
              <code className="break-all font-mono">{webhookConflictUrl}</code>)
              pelo Painefy.
            </span>
          </label>
        )}

        <Button
          type="submit"
          variant="primary"
          fullWidth
          loading={connecting}
          disabled={!botToken.trim() || !workspaceId}
          leftIcon={<TelegramIcon className="h-4 w-4" />}
        >
          Conectar bot Telegram
        </Button>

        {connectError && <ContextualErrorHelpBox error={connectError} />}
      </form>
    </div>
  );
}
