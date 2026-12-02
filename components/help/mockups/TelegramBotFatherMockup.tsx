"use client";

import { Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { TypingAnimation } from "@/components/help/TypingAnimation";
import type { MockupRenderProps } from "@/components/help/mockups/DiscordDevPortalMockup";

export function TelegramBotFatherMockup({
  screen,
  fields,
  activeAction,
  typedValues,
  onInteract,
}: MockupRenderProps) {
  const typedCmd = typedValues["tg-bf-input"] ?? String(fields.commandSent ?? "");
  const isTyping =
    activeAction?.targetId === "tg-bf-input" && activeAction.kind === "type";
  const privacyDisabled = Boolean(fields.privacyDisabled);

  return (
    <div className="flex min-h-[320px] flex-col bg-[#0e1621] text-[12px] text-[#f5f5f5] select-none">
      {/* Cabeçalho do chat @BotFather */}
      <div className="flex items-center gap-3 border-b border-[#1c2938] bg-[#17212b] px-4 py-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2b5278] text-xs font-bold">
          BF
        </div>
        <div>
          <p className="font-semibold">BotFather</p>
          <p className="text-[10px] text-[#6ab2f2]">bot oficial verificado</p>
        </div>
      </div>

      {/* Área de mensagens */}
      <div className="flex-1 space-y-2.5 p-4">
        {screen === "chat" ? (
          <>
            <div className="max-w-xs rounded-2xl rounded-tl-xs bg-[#182533] px-3 py-2 text-xs leading-relaxed">
              Envie <strong>/newbot</strong> para criar um novo bot e gerar seu token.
            </div>
            {typedCmd && (
              <div className="ml-auto max-w-xs rounded-2xl rounded-tr-xs bg-[#2b5278] px-3 py-2 text-xs">
                {typedCmd}
              </div>
            )}
            {fields.botCreated && (
              <div className="max-w-sm rounded-2xl rounded-tl-xs bg-[#182533] px-3 py-2 text-xs leading-relaxed">
                Done! Token de demonstração: <br />
                <code className="text-[#6ab2f2]">123456:ABCDemoToken</code>
              </div>
            )}
          </>
        ) : (
          <div className="space-y-2">
            <div className="ml-auto max-w-xs rounded-2xl rounded-tr-xs bg-[#2b5278] px-3 py-1.5 text-xs">
              /setprivacy
            </div>
            <div className="max-w-xs rounded-2xl rounded-tl-xs bg-[#182533] px-3 py-2 text-xs leading-relaxed">
              Status atual:{" "}
              <strong>{privacyDisabled ? "DISABLED (Lê tudo)" : "ENABLED"}</strong>.
              Escolha <strong>Disable</strong> para ler mensagens do grupo.
            </div>
            <div className="flex max-w-xs gap-1.5">
              <button
                type="button"
                onClick={() => onInteract("tg-bf-enable-btn", "click")}
                className="flex-1 rounded-lg bg-[#243447] py-1.5 text-xs font-medium hover:bg-[#2f435a] cursor-pointer"
              >
                Enable
              </button>
              <button
                type="button"
                data-mockup-id="tg-bf-disable-btn"
                onClick={() => onInteract("tg-bf-disable-btn", "click")}
                className={cn(
                  "flex-1 rounded-lg py-1.5 text-xs font-medium cursor-pointer transition-colors",
                  privacyDisabled
                    ? "bg-[#23a559] text-white"
                    : "bg-[#2b5278] text-white hover:bg-[#366694]"
                )}
              >
                Disable
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Barra inferior */}
      <div className="flex items-center gap-2 border-t border-[#1c2938] bg-[#17212b] px-3 py-2">
        <div
          data-mockup-id="tg-bf-input"
          className="flex-1 rounded-xl bg-[#0e1621] px-3 py-1.5 text-xs text-[#f5f5f5]"
        >
          <TypingAnimation
            text={typedCmd}
            active={isTyping}
            placeholder="Escreva /newbot..."
          />
        </div>
        <button
          type="button"
          data-mockup-id="tg-bf-send"
          onClick={() => onInteract("tg-bf-send", "click")}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2b5278] text-white hover:bg-[#3a6c9c] cursor-pointer"
          aria-label="Enviar comando"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
