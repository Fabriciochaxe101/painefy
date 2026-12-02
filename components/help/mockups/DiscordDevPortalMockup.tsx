"use client";

import { useState } from "react";
import { Check, Copy, KeyRound, Lock, Plus, Shield } from "lucide-react";
import { cn } from "@/lib/utils";
import { TypingAnimation } from "@/components/help/TypingAnimation";
import type { DemoAction, InteractiveRequirement } from "@/lib/tutorials/types";

export interface MockupRenderProps {
  screen: string;
  fields: Record<string, string | boolean>;
  activeAction: DemoAction | null;
  typedValues: Record<string, string>;
  onInteract: (
    targetId: string,
    action: InteractiveRequirement["action"],
    value?: string
  ) => void;
}

export function DiscordDevPortalMockup({
  screen,
  fields,
  activeAction,
  typedValues,
  onInteract,
}: MockupRenderProps) {
  const [localInput, setLocalInput] = useState("");
  const appName =
    typedValues["dev-app-name-input"] ??
    localInput ??
    String(fields.appName ?? "");
  const membersIntent = Boolean(fields.membersIntent);
  const contentIntent = Boolean(fields.messageContentIntent);
  const tokenVisible = Boolean(fields.tokenVisible);
  const scopeBot = Boolean(fields.scopeBot);
  const scopeCommands = Boolean(fields.scopeCommands);
  const permManageRoles = Boolean(fields.permManageRoles);
  const permManageMsgs = Boolean(fields.permManageMessages);
  const selectedGuild = String(fields.selectedGuild ?? "Comunidade Demo");

  const isTypingName =
    activeAction?.targetId === "dev-app-name-input" &&
    activeAction.kind === "type";

  return (
    <div className="flex min-h-[340px] flex-col bg-[#1e1f22] text-[12px] text-[#dbdee1] select-none sm:flex-row">
      {/* Barra lateral do Discord Developer Portal */}
      <aside className="flex w-full shrink-0 flex-row gap-1 overflow-x-auto border-b border-[#313338] bg-[#2b2d31] p-2.5 sm:w-44 sm:flex-col sm:border-b-0 sm:border-r">
        <div className="hidden px-2 pb-2 text-[10px] font-bold uppercase tracking-wider text-[#949ba4] sm:block">
          Developer Portal
        </div>
        {[
          { id: "dev-nav-apps", label: "Applications", active: screen === "applications" || screen === "create_modal" },
          { id: "dev-nav-general", label: "General Info", active: screen === "general_info" },
          { id: "dev-nav-bot", label: "Bot", active: screen === "bot_settings" || screen === "bot_token" },
          { id: "dev-nav-oauth", label: "OAuth2", active: screen === "oauth2" || screen === "oauth2_perms" || screen === "oauth2_authorize" },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            data-mockup-id={item.id}
            onClick={() => onInteract(item.id, "click")}
            className={cn(
              "rounded-md px-2.5 py-1.5 text-left text-xs font-medium whitespace-nowrap transition-colors cursor-pointer",
              item.active
                ? "bg-[#404249] text-white"
                : "text-[#949ba4] hover:bg-[#35373c] hover:text-[#dbdee1]"
            )}
          >
            {item.label}
          </button>
        ))}
      </aside>

      {/* Conteúdo principal simulado */}
      <div className="relative flex-1 p-4 sm:p-5">
        {screen === "applications" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-white">Applications</p>
                <p className="text-[11px] text-[#949ba4]">
                  Simulação visual do Portal de Desenvolvedores
                </p>
              </div>
              <button
                type="button"
                data-mockup-id="dev-new-app-btn"
                onClick={() => onInteract("dev-new-app-btn", "click")}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#5865f2] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#4752c4] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                New Application
              </button>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="rounded-lg border border-[#3f4147] bg-[#2b2d31] p-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#5865f2] font-bold text-white">
                    A
                  </div>
                  <div>
                    <p className="font-semibold text-white">App Exemplo</p>
                    <p className="text-[10px] text-[#949ba4]">Fictício · Demo</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {screen === "create_modal" && (
          <div className="mx-auto max-w-sm rounded-lg border border-[#3f4147] bg-[#313338] p-4 shadow-lg">
            <p className="text-sm font-semibold text-white">Create an Application</p>
            <label className="mt-3 block text-[10px] font-bold uppercase tracking-wider text-[#b5bac1]">
              Name *
            </label>
            <div
              data-mockup-id="dev-app-name-input"
              onClick={() => onInteract("dev-app-name-input", "click")}
              className="mt-1.5 flex h-9 items-center rounded-md border border-[#1e1f22] bg-[#1e1f22] px-2.5 text-xs text-white"
            >
              {isTypingName || typedValues["dev-app-name-input"] ? (
                <TypingAnimation
                  text={appName}
                  active={isTypingName}
                  placeholder="Meu Bot"
                />
              ) : (
                <input
                  type="text"
                  value={localInput}
                  onChange={(e) => {
                    setLocalInput(e.target.value);
                    onInteract("dev-app-name-input", "input", e.target.value);
                  }}
                  placeholder="Meu Bot"
                  className="w-full bg-transparent text-xs text-white outline-none"
                />
              )}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                data-mockup-id="dev-create-confirm-btn"
                onClick={() => onInteract("dev-create-confirm-btn", "click")}
                className="rounded-md bg-[#5865f2] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#4752c4] cursor-pointer"
              >
                Create
              </button>
            </div>
          </div>
        )}

        {screen === "general_info" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-white">General Information</p>
            <div className="rounded-lg border border-[#3f4147] bg-[#2b2d31] p-3">
              <p className="text-[11px] text-[#949ba4]">Application Name</p>
              <p className="mt-1 font-medium text-white">
                {appName || "Meu Bot"}
              </p>
            </div>
            <p className="text-[11px] text-[#949ba4]">
              Clique em <strong className="text-white">Bot</strong> no menu esquerdo para configurar o token e intents.
            </p>
          </div>
        )}

        {screen === "bot_settings" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-white">
              Privileged Gateway Intents
            </p>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3 rounded-lg border border-[#3f4147] bg-[#2b2d31] p-3">
                <div>
                  <p className="font-semibold text-white">Server Members Intent</p>
                  <p className="text-[11px] text-[#949ba4]">
                    Necessário para CRM de membros e eventos de entrada/saída.
                  </p>
                </div>
                <button
                  type="button"
                  data-mockup-id="dev-intent-members"
                  onClick={() => onInteract("dev-intent-members", "toggle")}
                  className={cn(
                    "h-5 w-9 rounded-full p-0.5 transition-colors cursor-pointer",
                    membersIntent ? "bg-[#23a559]" : "bg-[#80848e]"
                  )}
                >
                  <span
                    className={cn(
                      "block h-4 w-4 rounded-full bg-white transition-transform",
                      membersIntent && "translate-x-4"
                    )}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-[#3f4147] bg-[#2b2d31] p-3">
                <div>
                  <p className="font-semibold text-white">Message Content Intent</p>
                  <p className="text-[11px] text-[#949ba4]">
                    Necessário para receber o conteúdo das mensagens no Inbox.
                  </p>
                </div>
                <button
                  type="button"
                  data-mockup-id="dev-intent-content"
                  onClick={() => onInteract("dev-intent-content", "toggle")}
                  className={cn(
                    "h-5 w-9 rounded-full p-0.5 transition-colors cursor-pointer",
                    contentIntent ? "bg-[#23a559]" : "bg-[#80848e]"
                  )}
                >
                  <span
                    className={cn(
                      "block h-4 w-4 rounded-full bg-white transition-transform",
                      contentIntent && "translate-x-4"
                    )}
                  />
                </button>
              </div>
            </div>
          </div>
        )}

        {screen === "bot_token" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-white">Token (Simulação)</p>
            <div className="rounded-lg border border-[#3f4147] bg-[#2b2d31] p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-[11px] text-[#f0b232]">
                <Lock className="h-3.5 w-3.5" />
                <span>Nunca compartilhe o token real. Exemplo fictício abaixo:</span>
              </div>
              <div className="rounded bg-[#1e1f22] px-2.5 py-2 font-mono text-[11px] text-[#b5bac1]">
                {tokenVisible
                  ? String(fields.demoToken ?? "TokenFicticioDemo")
                  : "••••••••••••••••••••••••••••••"}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-mockup-id="dev-reset-token-btn"
                  onClick={() => onInteract("dev-reset-token-btn", "click")}
                  className="inline-flex items-center gap-1 rounded bg-[#5865f2] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  <KeyRound className="h-3 w-3" />
                  Reset Token
                </button>
                <button
                  type="button"
                  data-mockup-id="dev-copy-token-btn"
                  onClick={() => onInteract("dev-copy-token-btn", "click")}
                  className="inline-flex items-center gap-1 rounded bg-[#23a559] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  <Copy className="h-3 w-3" />
                  Copy Token
                </button>
              </div>
            </div>
          </div>
        )}

        {screen === "oauth2" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-white">OAuth2 → URL Generator (Scopes)</p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-mockup-id="dev-scope-bot"
                onClick={() => onInteract("dev-scope-bot", "toggle")}
                className="flex items-center gap-2 rounded-lg border border-[#3f4147] bg-[#2b2d31] p-2.5 text-left cursor-pointer"
              >
                <span
                  className={cn(
                    "flex h-4 w-4 items-center justify-center rounded border",
                    scopeBot
                      ? "border-[#5865f2] bg-[#5865f2] text-white"
                      : "border-[#80848e]"
                  )}
                >
                  {scopeBot && <Check className="h-3 w-3" />}
                </span>
                <span className="font-medium text-white">bot</span>
              </button>

              <button
                type="button"
                data-mockup-id="dev-scope-commands"
                onClick={() => onInteract("dev-scope-commands", "toggle")}
                className="flex items-center gap-2 rounded-lg border border-[#3f4147] bg-[#2b2d31] p-2.5 text-left cursor-pointer"
              >
                <span
                  className={cn(
                    "flex h-4 w-4 items-center justify-center rounded border",
                    scopeCommands
                      ? "border-[#5865f2] bg-[#5865f2] text-white"
                      : "border-[#80848e]"
                  )}
                >
                  {scopeCommands && <Check className="h-3 w-3" />}
                </span>
                <span className="font-medium text-white">applications.commands</span>
              </button>
            </div>
          </div>
        )}

        {screen === "oauth2_perms" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-white">Bot Permissions</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                {
                  id: "dev-perm-manage-roles",
                  label: "Manage Roles",
                  checked: permManageRoles,
                },
                {
                  id: "dev-perm-manage-msgs",
                  label: "Manage Messages",
                  checked: permManageMsgs,
                },
              ].map((perm) => (
                <button
                  key={perm.id}
                  type="button"
                  data-mockup-id={perm.id}
                  onClick={() => onInteract(perm.id, "toggle")}
                  className="flex items-center gap-2 rounded-lg border border-[#3f4147] bg-[#2b2d31] p-2.5 text-left cursor-pointer"
                >
                  <span
                    className={cn(
                      "flex h-4 w-4 items-center justify-center rounded border",
                      perm.checked
                        ? "border-[#5865f2] bg-[#5865f2] text-white"
                        : "border-[#80848e]"
                    )}
                  >
                    {perm.checked && <Check className="h-3 w-3" />}
                  </span>
                  <span className="font-medium text-white">{perm.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {screen === "oauth2_authorize" && (
          <div className="mx-auto max-w-sm rounded-lg border border-[#3f4147] bg-[#313338] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[#5865f2]" />
              <p className="text-sm font-semibold text-white">
                Add Bot to Server
              </p>
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-[#949ba4]">
                Add to Server
              </label>
              <select
                data-mockup-id="dev-guild-select"
                value={selectedGuild}
                onChange={(e) =>
                  onInteract("dev-guild-select", "select", e.target.value)
                }
                className="mt-1 h-9 w-full rounded bg-[#1e1f22] px-2.5 text-xs text-white outline-none"
              >
                <option value="Comunidade Demo">Comunidade Demo</option>
                <option value="Servidor Teste">Servidor Teste</option>
              </select>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                data-mockup-id="dev-authorize-btn"
                onClick={() => onInteract("dev-authorize-btn", "click")}
                className="rounded-md bg-[#5865f2] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#4752c4] cursor-pointer"
              >
                Authorize
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
