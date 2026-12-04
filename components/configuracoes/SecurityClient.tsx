"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { KeyRound, Lock, LogOut, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { HelpButton } from "@/components/help/HelpButton";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";

interface MfaFactorItem {
  id: string;
  friendly_name?: string;
  status: string;
  factor_type: string;
}

export function SecurityClient({
  requireTwoFactor,
  userEmail,
}: {
  requireTwoFactor: boolean;
  userEmail: string;
}) {
  const { toast } = useToast();
  const supabase = useMemo(() => createClient(), []);

  const [loading, setLoading] = useState(true);
  const [factors, setFactors] = useState<MfaFactorItem[]>([]);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [enrollFactorId, setEnrollFactorId] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [enrolling, setEnrolling] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [updatingPassword, setUpdatingPassword] = useState(false);

  async function handleUpdatePassword(e: FormEvent) {
    e.preventDefault();
    if (newPassword.length < 6) {
      toast({
        type: "error",
        title: "Senha muito curta",
        description: "A nova senha precisa ter pelo menos 6 caracteres.",
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({
        type: "error",
        title: "Senhas não conferem",
        description: "Digite a mesma senha nos dois campos.",
      });
      return;
    }
    try {
      setUpdatingPassword(true);
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (error) throw error;
      setNewPassword("");
      setConfirmPassword("");
      toast({
        type: "success",
        title: "Senha atualizada com sucesso",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao atualizar senha",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setUpdatingPassword(false);
    }
  }

  const loadFactors = useCallback(async (swr = false) => {
    const cacheKey = "settings_security_mfa";
    try {
      if (swr) {
        const hit = readPanelCache<MfaFactorItem[]>(cacheKey, 60_000);
        if (hit) {
          setFactors(hit.data);
          setLoading(false);
          if (hit.isFresh) return;
        } else {
          setLoading(true);
        }
      } else {
        setLoading(true);
      }
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) throw error;
      const list = (data?.totp ?? []) as MfaFactorItem[];
      setFactors(list);
      writePanelCache(cacheKey, list);
    } catch {
      setFactors([]);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void loadFactors(true);
  }, [loadFactors]);

  const verifiedFactors = factors.filter((f) => f.status === "verified");

  async function handleStartEnroll() {
    try {
      setEnrolling(true);
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: `Painefy (${userEmail || "Conta"})`,
      });
      if (error || !data) throw error ?? new Error("Falha ao iniciar 2FA.");
      setEnrollFactorId(data.id);
      setQrSvg(data.totp.qr_code);
      setTotpSecret(data.totp.secret);
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao ativar 2FA",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setEnrolling(false);
    }
  }

  async function handleVerifyEnroll(e: FormEvent) {
    e.preventDefault();
    if (!enrollFactorId) return;
    try {
      setVerifying(true);
      const challenge = await supabase.auth.mfa.challenge({
        factorId: enrollFactorId,
      });
      if (challenge.error || !challenge.data) {
        throw challenge.error ?? new Error("Falha ao criar desafio 2FA.");
      }

      const verify = await supabase.auth.mfa.verify({
        factorId: enrollFactorId,
        challengeId: challenge.data.id,
        code: verifyCode.trim(),
      });
      if (verify.error) throw verify.error;

      toast({ type: "success", title: "Autenticação 2FA ativada!" });
      setEnrollFactorId(null);
      setQrSvg(null);
      setTotpSecret(null);
      setVerifyCode("");
      await loadFactors();
    } catch (err) {
      toast({
        type: "error",
        title: "Código inválido",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setVerifying(false);
    }
  }

  async function handleUnenroll(factorId: string) {
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (error) throw error;
      toast({ type: "success", title: "Fator 2FA removido" });
      await loadFactors();
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao remover fator",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleSignOutOtherSessions() {
    try {
      setRevokingSessions(true);
      const { error } = await supabase.auth.signOut({ scope: "others" });
      if (error) throw error;
      toast({
        type: "success",
        title: "Outras sessões encerradas",
        description: "Apenas este navegador permanece conectado.",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Erro ao encerrar sessões",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setRevokingSessions(false);
    }
  }

  if (loading) {
    return (
      <Card padding="lg" className="space-y-4">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-24 w-full" />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {requireTwoFactor && verifiedFactors.length === 0 && (
        <div className="flex items-start gap-3 rounded-3xl border border-warning/35 bg-warning-soft p-4 text-sm text-text-primary">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <div>
            <p className="font-semibold">
              2FA obrigatório para administradores em planos pagos
            </p>
            <p className="mt-0.5 text-xs text-text-secondary">
              Como você atua como Owner ou Admin em um workspace pago, ative a verificação em duas etapas (TOTP) abaixo para proteger chaves de API, faturamento e comunidades.
            </p>
          </div>
        </div>
      )}

      <Card padding="lg" className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-1 h-5 w-5 text-accent" />
            <div>
              <h2 className="text-lg font-semibold text-text-primary">
                Autenticação em duas etapas (2FA / TOTP)
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                Compatível com Google Authenticator, 1Password, Authy e Apple Passwords via Supabase MFA.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <HelpButton tutorialId="settings-security-team" variant="icon" label="Como ativar 2FA?" />
            {verifiedFactors.length === 0 && !qrSvg && (
              <Button
                variant="primary"
                loading={enrolling}
                leftIcon={<KeyRound className="h-4 w-4" />}
                onClick={handleStartEnroll}
              >
                Ativar 2FA agora
              </Button>
            )}
          </div>
        </div>

        {verifiedFactors.length > 0 && (
          <div className="space-y-2">
            {verifiedFactors.map((f) => (
              <div
                key={f.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-default bg-surface p-4"
              >
                <div className="flex items-center gap-3">
                  <Badge variant="success">Ativo</Badge>
                  <div>
                    <p className="text-sm font-medium text-text-primary">
                      {f.friendly_name || "Aplicativo autenticador"}
                    </p>
                    <p className="text-xs text-text-secondary">TOTP verificado</p>
                  </div>
                </div>
                {!requireTwoFactor && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-error hover:bg-error-soft"
                    leftIcon={<Trash2 className="h-4 w-4" />}
                    onClick={() => handleUnenroll(f.id)}
                  >
                    Remover
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        {qrSvg && (
          <form
            onSubmit={handleVerifyEnroll}
            className="grid gap-6 rounded-2xl border border-border-default bg-surface p-5 sm:grid-cols-[200px_1fr]"
          >
            <div className="flex items-center justify-center rounded-2xl bg-white p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrSvg}
                alt="QR Code 2FA TOTP"
                className="h-44 w-44"
              />
            </div>

            <div className="space-y-3">
              <p className="text-sm font-medium text-text-primary">
                1. Escaneie o QR Code no seu autenticador
              </p>
              {totpSecret && (
                <p className="text-xs text-text-secondary">
                  Ou digite a chave manualmente:{" "}
                  <code className="font-mono text-text-primary">
                    {totpSecret}
                  </code>
                </p>
              )}
              <Input
                label="2. Digite o código de 6 dígitos gerado"
                placeholder="000000"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                required
              />
              <div className="flex items-center gap-2">
                <Button type="submit" variant="primary" loading={verifying}>
                  Validar e ativar 2FA
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setQrSvg(null);
                    setEnrollFactorId(null);
                  }}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          </form>
        )}
      </Card>

      {/* Senha da conta */}
      <Card padding="lg" className="space-y-4">
        <div className="flex items-start gap-3">
          <Lock className="mt-1 h-5 w-5 text-accent" />
          <div>
            <h2 className="text-lg font-semibold text-text-primary">
              Senha da conta
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Defina ou atualize sua senha de acesso por e-mail.
            </p>
          </div>
        </div>
        <form onSubmit={handleUpdatePassword} className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Nova senha"
            type="password"
            placeholder="Mínimo 6 caracteres"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
          <Input
            label="Confirmar nova senha"
            type="password"
            placeholder="Repita a nova senha"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
          <div className="sm:col-span-2">
            <Button type="submit" variant="secondary" loading={updatingPassword}>
              Atualizar senha
            </Button>
          </div>
        </form>
      </Card>

      {/* Sessões ativas */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-text-primary">
              Sessões ativas
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Sessão atual autenticada como <strong>{userEmail}</strong>. Se notar qualquer acesso incomum, encerre todos os outros dispositivos imediatamente.
            </p>
          </div>
          <Button
            variant="secondary"
            loading={revokingSessions}
            leftIcon={<LogOut className="h-4 w-4" />}
            onClick={handleSignOutOtherSessions}
          >
            Encerrar outras sessões
          </Button>
        </div>
      </Card>
    </div>
  );
}
