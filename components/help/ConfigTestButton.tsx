"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  HelpCircle,
  Play,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { useHelp } from "@/components/help/HelpContext";
import type {
  ConfigTestReport,
  ConfigTestTargetType,
} from "@/lib/config-tests/simulator";

interface CommunityOpt {
  id: string;
  name: string;
  platform: "discord" | "telegram";
}

interface ChannelOpt {
  id: string;
  community_id: string;
  name: string;
  type: string;
}

export interface ConfigTestButtonProps {
  targetType: ConfigTestTargetType;
  communityId?: string | null;
  channelId?: string | null;
  payload?: Record<string, unknown>;
  allowRealTest?: boolean;
  label?: string;
  size?: "sm" | "md";
  variant?: "secondary" | "outline" | "ghost";
  /** Callback opcional para ler os dados atuais do formulário antes de testar */
  getPayload?: () => Record<string, unknown>;
}

export function ConfigTestButton({
  targetType,
  communityId: defaultCommunityId = null,
  channelId: defaultChannelId = null,
  payload,
  allowRealTest = true,
  label = "Testar configuração",
  size = "sm",
  variant = "secondary",
  getPayload,
}: ConfigTestButtonProps) {
  const { openTutorial } = useHelp();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<ConfigTestReport | null>(null);
  const [sampleMessage, setSampleMessage] = useState(
    "Olá equipe! Testando https://exemplo.com"
  );

  const [communities, setCommunities] = useState<CommunityOpt[]>([]);
  const [channels, setChannels] = useState<ChannelOpt[]>([]);
  const [selectedCommId, setSelectedCommId] = useState(
    defaultCommunityId ?? ""
  );
  const [selectedChannelId, setSelectedChannelId] = useState(
    defaultChannelId ?? ""
  );
  const [confirmReal, setConfirmReal] = useState(false);
  const [fetchErr, setFetchErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !allowRealTest || communities.length > 0) return;
    fetch("/api/config-test", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { communities?: CommunityOpt[]; channels?: ChannelOpt[] }) => {
        const comms = d.communities ?? [];
        setCommunities(comms);
        setChannels(d.channels ?? []);
        if (!selectedCommId && comms[0]) {
          setSelectedCommId(comms[0].id);
        }
      })
      .catch(() => undefined);
  }, [open, allowRealTest, communities.length, selectedCommId]);

  async function runTest(mode: "dry_run" | "real") {
    try {
      setLoading(true);
      setFetchErr(null);
      const effectivePayload = getPayload ? getPayload() : payload ?? {};

      const res = await fetch("/api/config-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          targetType,
          communityId: selectedCommId || defaultCommunityId || null,
          channelId: selectedChannelId || defaultChannelId || null,
          confirmReal: mode === "real" ? confirmReal : undefined,
          sampleMessage,
          payload: effectivePayload,
        }),
      });
      const json = (await res.json()) as {
        report?: ConfigTestReport;
        error?: string;
      };
      if (json.report) {
        setReport(json.report);
      } else if (!res.ok) {
        setFetchErr(json.error || "Não foi possível executar o teste.");
      }
    } catch (err) {
      setFetchErr(
        err instanceof Error ? err.message : "Erro ao executar teste."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleOpen() {
    setOpen(true);
    setConfirmReal(false);
    setReport(null);
    setFetchErr(null);
    void runTest("dry_run");
  }

  const filteredChannels = channels.filter(
    (c) => c.community_id === selectedCommId
  );

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        leftIcon={<FlaskConical className="h-3.5 w-3.5" />}
        onClick={handleOpen}
      >
        {label}
      </Button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Testar configuração"
        description="Simule a lógica com segurança (zero ações reais) ou execute um teste controlado em um canal autorizado."
        size="lg"
      >
        <div className="space-y-4">
          {targetType === "automation" && (
            <Input
              label="Mensagem/evento fictício para simulação"
              value={sampleMessage}
              onChange={(e) => setSampleMessage(e.target.value)}
              placeholder="Digite um exemplo de mensagem para testar condições..."
            />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              loading={loading}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void runTest("dry_run")}
            >
              Simular novamente (Sem efeitos reais)
            </Button>
          </div>

          {fetchErr && (
            <div className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-text-primary">
              {fetchErr}
            </div>
          )}

          {report && (
            <div className="space-y-3 rounded-2xl border border-border-default bg-surface p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {report.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-success" />
                  ) : (
                    <XCircle className="h-4 w-4 text-danger" />
                  )}
                  <span className="font-semibold text-text-primary">
                    {report.summary}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant={report.mode === "real" ? "primary" : "neutral"}>
                    {report.mode === "real" ? "Teste real" : "Simulação segura"}
                  </Badge>
                  <Badge variant="neutral">{report.durationMs} ms</Badge>
                </div>
              </div>

              {report.conditionsChecked.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
                    Condições verificadas
                  </p>
                  {report.conditionsChecked.map((c, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded-xl border border-border-default bg-primary px-3 py-2"
                    >
                      {c.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                      )}
                      <div>
                        <p className="font-medium text-text-primary">{c.label}</p>
                        <p className="text-text-secondary">{c.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {report.simulatedActions.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
                    Ações {report.sideEffectsExecuted ? "executadas" : "previstas"}
                  </p>
                  {report.simulatedActions.map((a, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-border-default bg-primary px-3 py-2"
                    >
                      <p className="font-medium text-text-primary">
                        {a.action} · <span className="text-text-secondary">{a.target}</span>
                      </p>
                      <p className="text-text-secondary">{a.detail}</p>
                    </div>
                  ))}
                </div>
              )}

              {report.issues.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-danger">
                    Diagnóstico de falhas
                  </p>
                  {report.issues.map((issue, idx) => (
                    <div
                      key={idx}
                      className="space-y-1.5 rounded-xl border border-danger/30 bg-danger-soft/40 p-3"
                    >
                      <p className="font-semibold text-text-primary">
                        {issue.whatFailed}{" "}
                        <span className="font-mono text-[11px] text-danger">
                          [{issue.code}]
                        </span>
                      </p>
                      <p className="text-text-secondary">
                        <strong>Causa provável:</strong> {issue.probableCause}
                      </p>
                      <p className="text-text-secondary">
                        <strong>Como corrigir:</strong> {issue.howToFix}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {issue.tutorialId && (
                          <Button
                            size="sm"
                            variant="primary"
                            leftIcon={<HelpCircle className="h-3.5 w-3.5" />}
                            onClick={() => {
                              setOpen(false);
                              openTutorial(issue.tutorialId!, {
                                stepIndex: issue.stepIndex ?? 0,
                                mode: "demo",
                              });
                            }}
                          >
                            Me ensine a corrigir
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                          onClick={() =>
                            void runTest(report.mode === "real" ? "real" : "dry_run")
                          }
                        >
                          Testar novamente
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {allowRealTest && communities.length > 0 && (
            <div className="space-y-3 rounded-2xl border border-border-default bg-primary p-4 text-xs">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-accent" />
                <p className="font-semibold text-text-primary">
                  Executar teste real controlado
                </p>
              </div>
              <p className="text-text-secondary">
                Valida autenticação e permissões reais usando o bot correto (oficial ou próprio) sem executar ações destrutivas. Se escolher um canal, envia uma mensagem curta marcada como <code>[Teste de Configuração]</code>.
              </p>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <select
                  aria-label="Comunidade do teste real"
                  value={selectedCommId}
                  onChange={(e) => {
                    setSelectedCommId(e.target.value);
                    setSelectedChannelId("");
                  }}
                  className="h-9 rounded-full border border-border-default bg-surface px-3 text-xs text-text-primary"
                >
                  {communities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.platform})
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Canal de teste autorizado"
                  value={selectedChannelId}
                  onChange={(e) => setSelectedChannelId(e.target.value)}
                  className="h-9 rounded-full border border-border-default bg-surface px-3 text-xs text-text-primary"
                >
                  <option value="">Somente validar acesso e permissões (sem enviar)</option>
                  {filteredChannels.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      #{ch.name}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-text-secondary">
                <input
                  type="checkbox"
                  checked={confirmReal}
                  onChange={(e) => setConfirmReal(e.target.checked)}
                  className="h-4 w-4 accent-accent"
                />
                <span>
                  Confirmo explicitamente a execução deste teste real na comunidade selecionada.
                </span>
              </label>

              <Button
                size="sm"
                variant="secondary"
                disabled={!confirmReal || !selectedCommId}
                loading={loading}
                leftIcon={<Play className="h-3.5 w-3.5" />}
                onClick={() => void runTest("real")}
              >
                Executar teste real
              </Button>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
