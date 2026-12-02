"use client";

import { ArrowUp, Check, GripVertical, Minus, ShieldAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MockupRenderProps } from "@/components/help/mockups/DiscordDevPortalMockup";

export function DiscordServerSettingsMockup({
  screen,
  fields,
  onInteract,
}: MockupRenderProps) {
  const botAboveVip = Boolean(fields.botAboveVip);
  const manageMsgs = Boolean(fields.manageMessages);
  const manageRoles = Boolean(fields.manageRoles);
  const viewOw = String(fields.botViewChannel ?? "inherit");

  const rolesList = botAboveVip
    ? [
        { id: "ds-role-bot", name: "Painefy Bot", color: "#5865f2", isBot: true },
        { id: "ds-role-vip", name: "VIP", color: "#f0b232", isBot: false },
        { id: "ds-role-member", name: "@everyone", color: "#949ba4", isBot: false },
      ]
    : [
        { id: "ds-role-vip", name: "VIP", color: "#f0b232", isBot: false },
        { id: "ds-role-bot", name: "Painefy Bot", color: "#5865f2", isBot: true },
        { id: "ds-role-member", name: "@everyone", color: "#949ba4", isBot: false },
      ];

  return (
    <div className="flex min-h-[320px] flex-col bg-[#313338] text-[12px] text-[#dbdee1] select-none sm:flex-row">
      <aside className="flex w-full shrink-0 gap-1 border-b border-[#1e1f22] bg-[#2b2d31] p-2.5 sm:w-44 sm:flex-col sm:border-b-0 sm:border-r">
        <p className="hidden px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#949ba4] sm:block">
          Configurações do Servidor
        </p>
        <div
          className={cn(
            "rounded px-2.5 py-1.5 text-xs font-medium",
            screen === "roles" || screen === "role_permissions"
              ? "bg-[#404249] text-white"
              : "text-[#949ba4]"
          )}
        >
          Cargos
        </div>
        <div
          className={cn(
            "rounded px-2.5 py-1.5 text-xs font-medium",
            screen === "channel_overwrites"
              ? "bg-[#404249] text-white"
              : "text-[#949ba4]"
          )}
        >
          Permissões do Canal
        </div>
      </aside>

      <div className="flex-1 p-4 sm:p-5">
        {screen === "roles" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-white">
                Hierarquia de Cargos
              </p>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                  botAboveVip
                    ? "bg-[#23a559]/20 text-[#23a559]"
                    : "bg-[#da373c]/20 text-[#f27c7f]"
                )}
              >
                {botAboveVip ? "Hierarquia correta" : "Bot abaixo do VIP"}
              </span>
            </div>

            <div className="space-y-1.5">
              {rolesList.map((r) => (
                <div
                  key={r.id}
                  data-mockup-id={r.id}
                  onClick={() => onInteract(r.id, "click")}
                  className={cn(
                    "flex items-center justify-between rounded-md border px-3 py-2 cursor-pointer transition-all",
                    r.isBot
                      ? "border-[#5865f2]/60 bg-[#2b2d31]"
                      : "border-[#3f4147] bg-[#2b2d31]/70"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <GripVertical className="h-3.5 w-3.5 text-[#949ba4]" />
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: r.color }}
                    />
                    <span className="font-medium text-white">{r.name}</span>
                  </div>

                  {r.isBot && !botAboveVip && (
                    <button
                      type="button"
                      data-mockup-id="ds-role-bot-move-up"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInteract("ds-role-bot-move-up", "drag_up");
                      }}
                      className="inline-flex items-center gap-1 rounded bg-[#5865f2] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#4752c4] cursor-pointer"
                    >
                      <ArrowUp className="h-3 w-3" />
                      Subir posição
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {screen === "role_permissions" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-white">
              Permissões do Cargo · Painefy Bot
            </p>
            <div className="space-y-2">
              {[
                {
                  id: "ds-perm-manage-msgs",
                  label: "Gerenciar Mensagens (Manage Messages)",
                  checked: manageMsgs,
                },
                {
                  id: "ds-perm-manage-roles",
                  label: "Gerenciar Cargos (Manage Roles)",
                  checked: manageRoles,
                },
              ].map((perm) => (
                <div
                  key={perm.id}
                  className="flex items-center justify-between rounded-md border border-[#3f4147] bg-[#2b2d31] px-3 py-2.5"
                >
                  <span className="font-medium text-white">{perm.label}</span>
                  <button
                    type="button"
                    data-mockup-id={perm.id}
                    onClick={() => onInteract(perm.id, "toggle")}
                    className={cn(
                      "h-5 w-9 rounded-full p-0.5 transition-colors cursor-pointer",
                      perm.checked ? "bg-[#23a559]" : "bg-[#80848e]"
                    )}
                  >
                    <span
                      className={cn(
                        "block h-4 w-4 rounded-full bg-white transition-transform",
                        perm.checked && "translate-x-4"
                      )}
                    />
                  </button>
                </div>
              ))}

              <div className="flex items-center justify-between rounded-md border border-[#f0b232]/40 bg-[#f0b232]/10 px-3 py-2 text-[11px]">
                <span className="flex items-center gap-1.5 text-[#f0b232]">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Administrador (evite marcar sem necessidade)
                </span>
                <span className="text-[#949ba4]">Desativado</span>
              </div>
            </div>
          </div>
        )}

        {screen === "channel_overwrites" && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-white">
              Sobrescritas do canal #vip-suporte · Painefy Bot
            </p>
            <div className="flex items-center justify-between rounded-md border border-[#3f4147] bg-[#2b2d31] px-3 py-2.5">
              <div>
                <p className="font-medium text-white">Ver Canal (View Channel)</p>
                <p className="text-[11px] text-[#949ba4]">
                  @everyone está bloqueado; libere para o bot enxergar.
                </p>
              </div>
              <div className="inline-flex overflow-hidden rounded border border-[#1e1f22] bg-[#1e1f22]">
                <button
                  type="button"
                  onClick={() => onInteract("ds-ow-view-deny", "click")}
                  className={cn(
                    "p-1.5 cursor-pointer",
                    viewOw === "deny" ? "bg-[#da373c] text-white" : "text-[#949ba4]"
                  )}
                  title="Negar"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onInteract("ds-ow-view-inherit", "click")}
                  className={cn(
                    "p-1.5 cursor-pointer",
                    viewOw === "inherit" ? "bg-[#4e5058] text-white" : "text-[#949ba4]"
                  )}
                  title="Herdar"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  data-mockup-id="ds-ow-view-allow"
                  onClick={() => onInteract("ds-ow-view-allow", "click")}
                  className={cn(
                    "p-1.5 cursor-pointer",
                    viewOw === "allow"
                      ? "bg-[#23a559] text-white"
                      : "text-[#23a559] hover:bg-[#23a559]/20"
                  )}
                  title="Permitir"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
