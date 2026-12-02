"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Folder,
  GitCompare,
  Hash,
  Minus,
  RefreshCw,
  Shield,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import {
  DISCORD_PERMISSION_CATALOG,
  areOverwritesEqual,
  computeChannelEffectivePermissions,
  detectChannelSecurityIssues,
  parsePermBits,
  type DiscordChannelPermData,
  type DiscordRoleData,
} from "@/lib/discord/permissions";

export interface DiscordChannelsTabProps {
  communityId: string;
  guildId: string;
  roles: DiscordRoleData[];
  channels: DiscordChannelPermData[];
  onRefresh: () => Promise<void>;
}

const KEY_CHANNEL_PERMS = DISCORD_PERMISSION_CATALOG.filter((p) =>
  [
    "VIEW_CHANNEL",
    "SEND_MESSAGES",
    "EMBED_LINKS",
    "ATTACH_FILES",
    "READ_MESSAGE_HISTORY",
    "MANAGE_MESSAGES",
    "ADD_REACTIONS",
    "MENTION_EVERYONE",
    "MANAGE_CHANNELS",
    "CONNECT",
    "SPEAK",
  ].includes(p.key)
);

export function DiscordChannelsTab({
  communityId,
  guildId,
  roles,
  channels,
  onRefresh,
}: DiscordChannelsTabProps) {
  const { toast } = useToast();
  const [selectedChannelId, setSelectedChannelId] = useState<string>(
    channels[0]?.id ?? ""
  );
  const [targetType, setTargetType] = useState<0 | 1>(0);
  const [selectedTargetId, setSelectedTargetId] = useState<string>(
    roles[0]?.id ?? guildId
  );
  const [customMemberId, setCustomMemberId] = useState("");
  const [saving, setSaving] = useState(false);

  // Simulador efetivo
  const [simRoleIds, setSimRoleIds] = useState<string[]>([guildId]);
  const [simMemberId, setSimMemberId] = useState("");

  // Comparar 2 canais
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareChA, setCompareChA] = useState(channels[0]?.id ?? "");
  const [compareChB, setCompareChB] = useState(
    channels[1]?.id ?? channels[0]?.id ?? ""
  );

  const categoryMap = useMemo(
    () =>
      new Map(channels.filter((c) => c.type === 4).map((c) => [c.id, c])),
    [channels]
  );

  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) ?? channels[0] ?? null,
    [channels, selectedChannelId]
  );

  const activeTargetId =
    targetType === 0 ? selectedTargetId : customMemberId.trim();

  const currentOverwrite = useMemo(() => {
    if (!selectedChannel || !activeTargetId) return { allow: BigInt(0), deny: BigInt(0) };
    const found = selectedChannel.permission_overwrites.find(
      (o) => o.id === activeTargetId && o.type === targetType
    );
    return {
      allow: parsePermBits(found?.allow),
      deny: parsePermBits(found?.deny),
    };
  }, [activeTargetId, selectedChannel, targetType]);

  const selectedChannelIssues = useMemo(() => {
    if (!selectedChannel) return [];
    return detectChannelSecurityIssues(guildId, selectedChannel, categoryMap);
  }, [categoryMap, guildId, selectedChannel]);

  const simulation = useMemo(() => {
    if (!selectedChannel) return null;
    return computeChannelEffectivePermissions({
      guildId,
      roles,
      memberRoleIds: simRoleIds,
      memberId: simMemberId.trim() || null,
      overwrites: selectedChannel.permission_overwrites ?? [],
    });
  }, [guildId, roles, selectedChannel, simMemberId, simRoleIds]);

  async function setOverwriteState(permBit: bigint, state: "allow" | "inherit" | "deny") {
    if (!selectedChannel || !activeTargetId) return;
    if (targetType === 1 && !/^\d{15,22}$/.test(activeTargetId)) {
      toast({
        type: "error",
        title: "ID do membro inválido",
        description: "Informe o ID numérico Discord do membro.",
      });
      return;
    }

    let nextAllow = currentOverwrite.allow & ~permBit;
    let nextDeny = currentOverwrite.deny & ~permBit;
    if (state === "allow") nextAllow |= permBit;
    if (state === "deny") nextDeny |= permBit;

    try {
      setSaving(true);
      const res = await fetch(
        `/api/communities/${communityId}/permissions/channels`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            channelId: selectedChannel.id,
            targetId: activeTargetId,
            targetType,
            allow: nextAllow.toString(),
            deny: nextDeny.toString(),
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao salvar sobrescrita.");
      toast({ type: "success", title: "Permissão do canal atualizada" });
      await onRefresh();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao atualizar canal",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSyncCategory() {
    if (!selectedChannel?.parent_id) return;
    try {
      setSaving(true);
      const res = await fetch(
        `/api/communities/${communityId}/permissions/channels`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "sync_category",
            channelId: selectedChannel.id,
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Erro ao sincronizar.");
      toast({
        type: "success",
        title: "Canal sincronizado com a categoria pai",
      });
      await onRefresh();
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao sincronizar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  const compareChannelsResult = useMemo(() => {
    const cA = channels.find((c) => c.id === compareChA);
    const cB = channels.find((c) => c.id === compareChB);
    if (!cA || !cB) return null;
    const equal = areOverwritesEqual(
      cA.permission_overwrites,
      cB.permission_overwrites
    );
    return { cA, cB, equal };
  }, [channels, compareChA, compareChB]);

  return (
    <div className="grid gap-5 lg:grid-cols-[290px_1fr]">
      {/* Lista de categorias e canais */}
      <Card padding="sm" className="max-h-[680px] overflow-y-auto space-y-1.5">
        <div className="flex items-center justify-between pb-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            Canais e Categorias ({channels.length})
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setCompareOpen(true)}
            title="Comparar 2 canais"
          >
            <GitCompare className="h-3.5 w-3.5" />
          </Button>
        </div>

        {channels.map((ch) => {
          const isCat = ch.type === 4;
          const issues = detectChannelSecurityIssues(guildId, ch, categoryMap);
          const hasCritical = issues.some((i) => i.severity === "critical");
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => setSelectedChannelId(ch.id)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-2xl px-3 py-2 text-left text-xs transition-colors cursor-pointer",
                selectedChannel?.id === ch.id
                  ? "bg-accent-soft font-semibold text-accent-soft-text"
                  : "hover:bg-surface text-text-primary",
                !isCat && ch.parent_id && "pl-5"
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {isCat ? (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-text-secondary" />
                ) : (
                  <Hash className="h-3.5 w-3.5 shrink-0 text-text-secondary" />
                )}
                <span className="truncate">{ch.name}</span>
              </span>
              {issues.length > 0 && (
                <AlertTriangle
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    hasCritical ? "text-error" : "text-warning"
                  )}
                />
              )}
            </button>
          );
        })}
      </Card>

      {/* Editor + Simulador Efetivo */}
      {selectedChannel && (
        <div className="space-y-5">
          <Card padding="md" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-text-primary">
                  {selectedChannel.type === 4 ? "Categoria: " : "#"}
                  {selectedChannel.name}
                </h3>
                <p className="text-xs text-text-secondary">
                  {selectedChannel.parent_id && categoryMap.get(selectedChannel.parent_id)
                    ? `Categoria: ${categoryMap.get(selectedChannel.parent_id)?.name}`
                    : selectedChannel.type === 4
                      ? "Categoria raiz"
                      : "Sem categoria"}
                </p>
              </div>

              {selectedChannel.parent_id && (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={saving}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => void handleSyncCategory()}
                >
                  Sincronizar com categoria
                </Button>
              )}
            </div>

            {selectedChannelIssues.length > 0 && (
              <div className="space-y-2">
                {selectedChannelIssues.map((iss, i) => (
                  <div
                    key={i}
                    className={cn(
                      "flex items-center gap-2 rounded-2xl border px-3 py-2 text-xs",
                      iss.severity === "critical"
                        ? "border-error/30 bg-error-soft"
                        : "border-warning/30 bg-warning-soft"
                    )}
                  >
                    <AlertTriangle
                      className={cn(
                        "h-3.5 w-3.5 shrink-0",
                        iss.severity === "critical" ? "text-error" : "text-warning"
                      )}
                    />
                    <span>{iss.message}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Seletor de Alvo (Cargo ou Membro) */}
            <div className="grid gap-3 rounded-2xl border border-border-default bg-surface p-3 sm:grid-cols-[150px_1fr]">
              <select
                value={targetType}
                onChange={(e) => setTargetType(Number(e.target.value) as 0 | 1)}
                className="h-9 rounded-xl border border-border-default bg-primary px-2.5 text-xs"
              >
                <option value={0}>Cargo</option>
                <option value={1}>Membro (ID)</option>
              </select>

              {targetType === 0 ? (
                <select
                  value={selectedTargetId}
                  onChange={(e) => setSelectedTargetId(e.target.value)}
                  className="h-9 rounded-xl border border-border-default bg-primary px-2.5 text-xs"
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={customMemberId}
                  onChange={(e) => setCustomMemberId(e.target.value)}
                  placeholder="ID numérico do membro no Discord"
                  className="h-9 rounded-xl border border-border-default bg-primary px-3 text-xs"
                />
              )}
            </div>

            <div className="space-y-2">
              {KEY_CHANNEL_PERMS.map((perm) => {
                const isAllowed = (currentOverwrite.allow & perm.bit) === perm.bit;
                const isDenied = (currentOverwrite.deny & perm.bit) === perm.bit;

                return (
                  <div
                    key={perm.key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border-default px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-medium text-text-primary">
                        {perm.label}
                      </span>
                      <p className="text-[11px] text-text-secondary">
                        {perm.description}
                      </p>
                    </div>

                    <div className="inline-flex overflow-hidden rounded-full border border-border-default bg-surface p-0.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void setOverwriteState(perm.bit, "deny")}
                        className={cn(
                          "rounded-full p-1.5 cursor-pointer",
                          isDenied
                            ? "bg-error text-white"
                            : "text-text-secondary hover:text-error"
                        )}
                        title="Negar"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void setOverwriteState(perm.bit, "inherit")}
                        className={cn(
                          "rounded-full p-1.5 cursor-pointer",
                          !isAllowed && !isDenied
                            ? "bg-secondary text-text-primary"
                            : "text-text-secondary"
                        )}
                        title="Herdar"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void setOverwriteState(perm.bit, "allow")}
                        className={cn(
                          "rounded-full p-1.5 cursor-pointer",
                          isAllowed
                            ? "bg-success text-white"
                            : "text-text-secondary hover:text-success"
                        )}
                        title="Permitir"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Simulador de Permissões Efetivas */}
          <Card padding="md" className="space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-accent" />
              <h4 className="text-sm font-semibold text-text-primary">
                Simulador de Permissões Efetivas neste Canal
              </h4>
            </div>
            <p className="text-xs text-text-secondary">
              Cálculo oficial do Discord: Base (@everyone + cargos) → Administrador → Sobrescrita @everyone → Sobrescritas dos cargos → Sobrescrita do membro.
            </p>

            <div className="flex flex-wrap gap-1.5">
              {roles.map((r) => {
                const active = simRoleIds.includes(r.id) || r.id === guildId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    disabled={r.id === guildId}
                    onClick={() =>
                      setSimRoleIds((prev) =>
                        prev.includes(r.id)
                          ? prev.filter((id) => id !== r.id)
                          : [...prev, r.id]
                      )
                    }
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium cursor-pointer transition-colors",
                      active
                        ? "border-accent bg-accent-soft text-accent-soft-text"
                        : "border-border-default bg-surface text-text-secondary"
                    )}
                  >
                    {r.name}
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              value={simMemberId}
              onChange={(e) => setSimMemberId(e.target.value)}
              placeholder="Opcional: ID numérico de membro para simular sobrescrita individual"
              className="h-9 w-full rounded-2xl border border-border-default bg-surface px-3 text-xs"
            />

            {simulation && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {KEY_CHANNEL_PERMS.map((p) => {
                    const ok =
                      (simulation.effectiveBits & p.bit) === p.bit;
                    return (
                      <Badge
                        key={p.key}
                        variant={ok ? "success" : "neutral"}
                      >
                        {ok ? "✓ " : "✕ "}
                        {p.label}
                      </Badge>
                    );
                  })}
                </div>
                {simulation.steps.length > 0 && (
                  <div className="rounded-2xl border border-border-default bg-surface p-3 text-[11px] text-text-secondary space-y-1">
                    <p className="font-semibold text-text-primary">
                      Rastreamento da regra aplicada:
                    </p>
                    {simulation.steps.map((st, idx) => (
                      <p key={idx}>
                        • {st.source}: +{st.allowedKeys.length} permitida(s) / -{st.deniedKeys.length} negada(s)
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Modal Comparar 2 Canais */}
      <Modal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="Comparar permissões entre canais"
        size="md"
      >
        <div className="space-y-4 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <select
              value={compareChA}
              onChange={(e) => setCompareChA(e.target.value)}
              className="h-10 rounded-2xl border border-border-default bg-surface px-3"
            >
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.type === 4 ? `[Cat] ${c.name}` : `#${c.name}`}
                </option>
              ))}
            </select>
            <select
              value={compareChB}
              onChange={(e) => setCompareChB(e.target.value)}
              className="h-10 rounded-2xl border border-border-default bg-surface px-3"
            >
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.type === 4 ? `[Cat] ${c.name}` : `#${c.name}`}
                </option>
              ))}
            </select>
          </div>

          {compareChannelsResult && (
            <div className="rounded-2xl border border-border-default bg-surface p-4 space-y-2">
              <p className="font-semibold text-text-primary">
                {compareChannelsResult.equal
                  ? "Os dois canais possuem sobrescritas idênticas."
                  : "Os dois canais possuem diferenças de sobrescritas."}
              </p>
              <p className="text-text-secondary">
                {compareChannelsResult.cA.name}:{" "}
                {compareChannelsResult.cA.permission_overwrites.length}{" "}
                sobrescrita(s) · {compareChannelsResult.cB.name}:{" "}
                {compareChannelsResult.cB.permission_overwrites.length}{" "}
                sobrescrita(s).
              </p>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
