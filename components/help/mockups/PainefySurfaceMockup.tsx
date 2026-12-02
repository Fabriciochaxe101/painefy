"use client";

import { Paperclip, RefreshCw, Send, ShieldCheck } from "lucide-react";
import { TypingAnimation } from "@/components/help/TypingAnimation";
import type { MockupRenderProps } from "@/components/help/mockups/DiscordDevPortalMockup";

export function PainefySurfaceMockup({
  screen,
  activeAction,
  typedValues,
  onInteract,
}: MockupRenderProps) {
  return (
    <div className="min-h-[300px] bg-surface p-4 text-xs text-text-primary select-none sm:p-5">
      <div className="mx-auto max-w-lg rounded-3xl border border-border-default bg-primary p-5 shadow-[var(--shadow-card)]">
        {screen === "connect_discord_custom" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Conectar Bot Próprio · Discord</p>
            <div>
              <label className="text-[11px] font-medium text-text-secondary">
                ID do Servidor Discord
              </label>
              <div
                data-mockup-id="pf-custom-guild-id"
                className="mt-1 flex h-9 items-center rounded-2xl border border-border-default bg-surface px-3 font-mono text-xs"
              >
                <TypingAnimation
                  text={typedValues["pf-custom-guild-id"] ?? ""}
                  active={activeAction?.targetId === "pf-custom-guild-id"}
                  placeholder="123456789012345678"
                />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-medium text-text-secondary">
                Token do Bot Próprio (AES-256-GCM)
              </label>
              <div
                data-mockup-id="pf-custom-token"
                className="mt-1 flex h-9 items-center rounded-2xl border border-border-default bg-surface px-3 font-mono text-xs"
              >
                <TypingAnimation
                  text={typedValues["pf-custom-token"] ?? ""}
                  active={activeAction?.targetId === "pf-custom-token"}
                  placeholder="••••••••"
                />
              </div>
            </div>
            <button
              type="button"
              data-mockup-id="pf-custom-submit"
              onClick={() => onInteract("pf-custom-submit", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark hover:bg-accent-hover cursor-pointer"
            >
              Conectar bot próprio
            </button>
          </div>
        )}

        {screen === "connect_discord_official" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Conectar Discord (Bot Oficial)</p>
            <p className="text-text-secondary">
              Autorize via OAuth2 mantendo as permissões recomendadas marcadas.
            </p>
            <button
              type="button"
              data-mockup-id="pf-invite-official-btn"
              onClick={() => onInteract("pf-invite-official-btn", "click")}
              className="w-full rounded-full bg-accent py-2.5 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Convidar bot para o Discord
            </button>
          </div>
        )}

        {(screen === "permissions_diagnose_ok" ||
          screen === "permissions_diagnose_issue" ||
          screen === "permissions_simulator") && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-accent" />
                <span className="text-sm font-semibold">
                  Permissões &amp; Segurança
                </span>
              </div>
              <button
                type="button"
                data-mockup-id="pf-recheck-btn"
                onClick={() => onInteract("pf-recheck-btn", "click")}
                className="inline-flex items-center gap-1 rounded-full border border-border-default bg-surface px-3 py-1 text-[11px] font-medium cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                Verificar novamente
              </button>
            </div>

            {screen === "permissions_diagnose_issue" ? (
              <div className="rounded-2xl border border-error/30 bg-error-soft p-3 space-y-2">
                <p className="font-semibold text-text-primary">
                  Cargo abaixo da hierarquia (VIP)
                </p>
                <p className="text-[11px] text-text-secondary">
                  Mova o cargo do bot acima de VIP no servidor.
                </p>
                <button
                  type="button"
                  data-mockup-id="pf-diag-fix-btn"
                  onClick={() => onInteract("pf-diag-fix-btn", "click")}
                  className="rounded-full bg-primary px-3 py-1 text-[11px] font-medium text-accent cursor-pointer"
                >
                  Como corrigir?
                </button>
              </div>
            ) : screen === "permissions_simulator" ? (
              <div className="space-y-2.5">
                <div className="rounded-2xl border border-border-default bg-surface p-3">
                  <p className="font-semibold">
                    Simulador efetivo: Painefy Bot em #vip-suporte
                  </p>
                  <p className="mt-1 text-[11px] text-success">
                    Ver Canal: Permitido · Enviar Mensagens: Permitido
                  </p>
                </div>
                <button
                  type="button"
                  data-mockup-id="pf-snapshot-btn"
                  onClick={() => onInteract("pf-snapshot-btn", "click")}
                  className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
                >
                  Criar snapshot agora
                </button>
              </div>
            ) : (
              <div className="rounded-2xl border border-success/30 bg-success-soft p-3 text-xs">
                Diagnóstico saudável — hierarquia, permissões e conexão verificadas.
              </div>
            )}
          </div>
        )}

        {screen === "connect_telegram" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Conectar Telegram</p>
            <div
              data-mockup-id="pf-tg-token-input"
              className="flex h-9 items-center rounded-2xl border border-border-default bg-surface px-3 font-mono text-xs"
            >
              <TypingAnimation
                text={typedValues["pf-tg-token-input"] ?? ""}
                active={activeAction?.targetId === "pf-tg-token-input"}
                placeholder="123456:ABC..."
              />
            </div>
            <button
              type="button"
              data-mockup-id="pf-tg-connect-btn"
              onClick={() => onInteract("pf-tg-connect-btn", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Conectar bot Telegram
            </button>
          </div>
        )}

        {screen === "commands" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Novo Comando</p>
            <div
              data-mockup-id="pf-cmd-trigger"
              className="flex h-9 items-center rounded-2xl border border-border-default bg-surface px-3 text-xs"
            >
              <TypingAnimation
                text={typedValues["pf-cmd-trigger"] ?? ""}
                active={activeAction?.targetId === "pf-cmd-trigger"}
                placeholder="regras"
              />
            </div>
            <div
              data-mockup-id="pf-cmd-response"
              className="flex h-12 items-center rounded-2xl border border-border-default bg-surface px-3 text-xs"
            >
              <TypingAnimation
                text={typedValues["pf-cmd-response"] ?? ""}
                active={activeAction?.targetId === "pf-cmd-response"}
                placeholder="Resposta..."
              />
            </div>
            <button
              type="button"
              data-mockup-id="pf-cmd-save"
              onClick={() => onInteract("pf-cmd-save", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Criar e sincronizar comando
            </button>
          </div>
        )}

        {screen === "automations" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Nova Automação</p>
            <select
              data-mockup-id="pf-auto-trigger"
              defaultValue="member_joined"
              onChange={(e) =>
                onInteract("pf-auto-trigger", "select", e.target.value)
              }
              className="h-9 w-full rounded-2xl border border-border-default bg-surface px-3 text-xs"
            >
              <option value="member_joined">Membro entrou na comunidade</option>
              <option value="message_received">Mensagem recebida</option>
            </select>
            <button
              type="button"
              data-mockup-id="pf-auto-save"
              onClick={() => onInteract("pf-auto-save", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Ativar automação
            </button>
          </div>
        )}

        {screen === "flows" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Editor de Fluxos</p>
            <div className="flex gap-2">
              <button
                type="button"
                data-mockup-id="pf-flow-simulate"
                onClick={() => onInteract("pf-flow-simulate", "click")}
                className="flex-1 rounded-full border border-border-default bg-surface py-2 text-xs font-medium cursor-pointer"
              >
                Testar no simulador
              </button>
              <button
                type="button"
                data-mockup-id="pf-flow-publish"
                onClick={() => onInteract("pf-flow-publish", "click")}
                className="flex-1 rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
              >
                Publicar e Ativar
              </button>
            </div>
          </div>
        )}

        {screen === "inbox" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Inbox · #suporte</p>
            <div className="flex items-center gap-2 rounded-2xl border border-border-default bg-surface px-3 py-2">
              <span
                data-mockup-id="pf-inbox-attach"
                className="flex h-7 w-7 items-center justify-center rounded-full bg-secondary text-text-secondary"
              >
                <Paperclip className="h-3.5 w-3.5" />
              </span>
              <div
                data-mockup-id="pf-inbox-input"
                className="flex-1 text-xs"
              >
                <TypingAnimation
                  text={typedValues["pf-inbox-input"] ?? ""}
                  active={activeAction?.targetId === "pf-inbox-input"}
                  placeholder="Responder em #suporte..."
                />
              </div>
              <button
                type="button"
                data-mockup-id="pf-inbox-send"
                onClick={() => onInteract("pf-inbox-send", "click")}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-text-on-dark cursor-pointer"
                aria-label="Enviar"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {screen === "members" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Ficha do Membro (CRM)</p>
            <div
              data-mockup-id="pf-member-tag-input"
              className="flex h-9 items-center rounded-2xl border border-border-default bg-surface px-3 text-xs"
            >
              <TypingAnimation
                text={typedValues["pf-member-tag-input"] ?? ""}
                active={activeAction?.targetId === "pf-member-tag-input"}
                placeholder="Adicionar tag (ex.: vip)..."
              />
            </div>
            <button
              type="button"
              data-mockup-id="pf-member-save"
              onClick={() => onInteract("pf-member-save", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Salvar ficha
            </button>
          </div>
        )}

        {screen === "tickets" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Ticket #104 · Aberto</p>
            <button
              type="button"
              data-mockup-id="pf-ticket-close-btn"
              onClick={() => onInteract("pf-ticket-close-btn", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Encerrar ticket
            </button>
          </div>
        )}

        {screen === "server_builder" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Montador IA · Plano de Estrutura</p>
            <div className="flex gap-2">
              <button
                type="button"
                data-mockup-id="pf-builder-simulate"
                onClick={() => onInteract("pf-builder-simulate", "click")}
                className="flex-1 rounded-full border border-border-default bg-surface py-2 text-xs font-medium cursor-pointer"
              >
                Simular alterações
              </button>
              <button
                type="button"
                data-mockup-id="pf-builder-approve"
                onClick={() => onInteract("pf-builder-approve", "click")}
                className="flex-1 rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
              >
                Aprovar e aplicar
              </button>
            </div>
          </div>
        )}

        {screen === "byok_ai" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Chave Própria de IA (BYOK)</p>
            <div
              data-mockup-id="pf-byok-key-input"
              className="flex h-9 items-center rounded-2xl border border-border-default bg-surface px-3 font-mono text-xs"
            >
              <TypingAnimation
                text={typedValues["pf-byok-key-input"] ?? ""}
                active={activeAction?.targetId === "pf-byok-key-input"}
                placeholder="sk-..."
              />
            </div>
            <button
              type="button"
              data-mockup-id="pf-byok-save"
              onClick={() => onInteract("pf-byok-save", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Salvar chave criptografada
            </button>
          </div>
        )}

        {screen === "webhooks" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Webhook de Saída (HMAC-SHA256)</p>
            <div
              data-mockup-id="pf-wh-url-input"
              className="flex h-9 items-center rounded-2xl border border-border-default bg-surface px-3 font-mono text-xs"
            >
              <TypingAnimation
                text={typedValues["pf-wh-url-input"] ?? ""}
                active={activeAction?.targetId === "pf-wh-url-input"}
                placeholder="https://api.exemplo.com/webhook"
              />
            </div>
            <button
              type="button"
              data-mockup-id="pf-wh-test-btn"
              onClick={() => onInteract("pf-wh-test-btn", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Criar e testar webhook
            </button>
          </div>
        )}

        {screen === "security_2fa" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Segurança da Conta (2FA / TOTP)</p>
            <button
              type="button"
              data-mockup-id="pf-2fa-enable-btn"
              onClick={() => onInteract("pf-2fa-enable-btn", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Ativar 2FA (TOTP)
            </button>
          </div>
        )}

        {screen === "bots_monitoring" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold">Saúde &amp; Monitoramento dos Bots</p>
              <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success">
                Online · 42 ms
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 rounded-2xl border border-border-default bg-surface p-2.5 text-[11px]">
              <div>
                <p className="text-text-secondary">Eventos</p>
                <p className="font-semibold">1.284</p>
              </div>
              <div>
                <p className="text-text-secondary">Enviadas</p>
                <p className="font-semibold">319</p>
              </div>
              <div>
                <p className="text-text-secondary">Falhas</p>
                <p className="font-semibold text-success">0</p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                data-mockup-id="pf-mon-audit-btn"
                onClick={() => onInteract("pf-mon-audit-btn", "click")}
                className="flex-1 rounded-full border border-border-default bg-surface py-2 text-xs font-medium cursor-pointer"
              >
                Auditar agora
              </button>
              <button
                type="button"
                data-mockup-id="pf-mon-test-btn"
                onClick={() => onInteract("pf-mon-test-btn", "click")}
                className="flex-1 rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
              >
                Testar configuração
              </button>
            </div>
          </div>
        )}

        {screen === "config_test" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Testar configuração (Simulação &amp; Real)</p>
            <div className="rounded-2xl border border-success/30 bg-success-soft p-2.5 text-[11px]">
              Simulação segura aprovada — 0 efeitos reais executados.
            </div>
            <button
              type="button"
              data-mockup-id="pf-test-dry-btn"
              onClick={() => onInteract("pf-test-dry-btn", "click")}
              className="w-full rounded-full border border-border-default bg-surface py-2 text-xs font-medium cursor-pointer"
            >
              Simular novamente (Sem efeitos reais)
            </button>
            <button
              type="button"
              data-mockup-id="pf-test-real-btn"
              onClick={() => onInteract("pf-test-real-btn", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Executar teste real controlado
            </button>
          </div>
        )}

        {screen === "bot_reconnect" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Reconexão e Sincronização de Bot</p>
            <p className="text-[11px] text-text-secondary">
              Revalida token (oficial ou próprio), ressincroniza canais e limpa avisos antigos.
            </p>
            <button
              type="button"
              data-mockup-id="pf-reconnect-btn"
              onClick={() => onInteract("pf-reconnect-btn", "click")}
              className="w-full rounded-full bg-accent py-2 text-xs font-medium text-text-on-dark cursor-pointer"
            >
              Verificar de novo / Reconectar bot
            </button>
          </div>
        )}

        {screen === "common_errors" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Diagnóstico Rápido de Erros</p>
            <div className="rounded-2xl border border-error/30 bg-error-soft p-3 space-y-2">
              <p className="font-semibold">
                Erro detectado: HTTP 401 / WS 4014 / 50013
              </p>
              <p className="text-[11px] text-text-secondary">
                Cada falha exibe a causa provável e um botão para abrir o tutorial na etapa exata.
              </p>
              <button
                type="button"
                data-mockup-id="pf-err-fix-btn"
                onClick={() => onInteract("pf-err-fix-btn", "click")}
                className="rounded-full bg-accent px-3 py-1.5 text-[11px] font-medium text-text-on-dark cursor-pointer"
              >
                Me ensine a corrigir
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
