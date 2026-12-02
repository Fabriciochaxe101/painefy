"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Mail, Lock, Sparkles, ArrowRight, CheckCircle2 } from "lucide-react";
import { z } from "zod";
import { createClient } from "@/lib/supabase/client";
import { ROUTES, sanitizeRedirectTo } from "@/lib/routes";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { DiscordIcon } from "@/components/ui/Badge";
import { TelegramLoginButton } from "@/components/auth/TelegramLoginButton";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";

type AuthMode = "signin" | "signup" | "magic";

const emailPasswordSchema = z.object({
  email: z.string().trim().email("Informe um e-mail válido."),
  password: z
    .string()
    .min(6, "A senha precisa ter pelo menos 6 caracteres."),
});

const magicLinkSchema = z.object({
  email: z.string().trim().email("Informe um e-mail válido."),
});

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const redirectTo = sanitizeRedirectTo(
    searchParams.get("redirectTo"),
    ROUTES.painel
  );
  const urlError = searchParams.get("error") || searchParams.get("erro");

  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    password?: string;
  }>({});
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [loadingDiscord, setLoadingDiscord] = useState(false);
  const [magicSent, setMagicSent] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  async function handleForgotPassword() {
    const parsed = magicLinkSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldErrors({
        email: parsed.error.flatten().fieldErrors.email?.[0] ?? "Informe seu e-mail acima para recuperar a senha.",
      });
      return;
    }

    try {
      setSendingReset(true);
      const supabase = createClient();
      const callbackUrl = new URL(ROUTES.authCallback, window.location.origin);
      callbackUrl.searchParams.set("next", ROUTES.configuracoesSeguranca);

      const { error } = await supabase.auth.resetPasswordForEmail(
        parsed.data.email,
        {
          redirectTo: callbackUrl.toString(),
        }
      );
      if (error) throw error;

      toast({
        type: "success",
        title: "E-mail de recuperação enviado",
        description:
          "Confira sua caixa de entrada e clique no link para definir uma nova senha.",
      });
    } catch (err) {
      toast({
        type: "error",
        title: "Não foi possível enviar recuperação",
        description:
          err instanceof Error ? err.message : "Tente novamente em instantes.",
      });
    } finally {
      setSendingReset(false);
    }
  }

  async function handleDiscordLogin() {
    try {
      setLoadingDiscord(true);
      const supabase = createClient();
      const callbackUrl = new URL(ROUTES.authCallback, window.location.origin);
      callbackUrl.searchParams.set("next", redirectTo);

      const { error } = await supabase.auth.signInWithOAuth({
        provider: "discord",
        options: {
          redirectTo: callbackUrl.toString(),
        },
      });

      if (error) throw error;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Não foi possível iniciar o login com Discord.";
      toast({
        type: "error",
        title: "Erro no login com Discord",
        description: message,
      });
      setLoadingDiscord(false);
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFieldErrors({});
    setMagicSent(false);

    if (mode === "signup" && !acceptedTerms) {
      toast({
        type: "error",
        title: "Aceite obrigatório",
        description:
          "Marque a opção de aceite dos Termos de Uso e Política de Privacidade.",
      });
      return;
    }

    if (mode === "magic") {
      const parsed = magicLinkSchema.safeParse({ email });
      if (!parsed.success) {
        setFieldErrors({
          email: parsed.error.flatten().fieldErrors.email?.[0],
        });
        return;
      }

      try {
        setLoadingEmail(true);
        const supabase = createClient();
        const callbackUrl = new URL(ROUTES.authCallback, window.location.origin);
        callbackUrl.searchParams.set("next", redirectTo);

        const { error } = await supabase.auth.signInWithOtp({
          email: parsed.data.email,
          options: {
            emailRedirectTo: callbackUrl.toString(),
          },
        });

        if (error) throw error;

        setMagicSent(true);
        toast({
          type: "success",
          title: "Link enviado",
          description: "Confira sua caixa de entrada para entrar com um clique.",
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Erro ao enviar link de acesso.";
        toast({
          type: "error",
          title: "Não foi possível enviar o link",
          description: message,
        });
      } finally {
        setLoadingEmail(false);
      }
      return;
    }

    const parsed = emailPasswordSchema.safeParse({ email, password });
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setFieldErrors({
        email: flat.email?.[0],
        password: flat.password?.[0],
      });
      return;
    }

    try {
      setLoadingEmail(true);
      const supabase = createClient();

      if (mode === "signup") {
        const callbackUrl = new URL(ROUTES.authCallback, window.location.origin);
        callbackUrl.searchParams.set("next", ROUTES.onboarding);

        const { data, error } = await supabase.auth.signUp({
          email: parsed.data.email,
          password: parsed.data.password,
          options: {
            emailRedirectTo: callbackUrl.toString(),
          },
        });

        if (error) throw error;

        if (data.session) {
          void fetch("/api/legal/accept", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ document: "bundle" }),
          });
          toast({
            type: "success",
            title: "Conta criada",
            description: "Vamos configurar seu workspace.",
          });
          router.push(ROUTES.onboarding);
          router.refresh();
        } else {
          toast({
            type: "success",
            title: "Confirme seu e-mail",
            description:
              "Enviamos um link de confirmação para ativar sua conta.",
          });
        }
        return;
      }

      const { error } = await supabase.auth.signInWithPassword({
        email: parsed.data.email,
        password: parsed.data.password,
      });

      if (error) throw error;

      toast({
        type: "success",
        title: "Bem-vindo de volta",
      });
      router.push(redirectTo);
      router.refresh();
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Verifique seus dados e tente novamente.";
      toast({
        type: "error",
        title: mode === "signup" ? "Erro ao criar conta" : "Erro ao entrar",
        description: message,
      });
    } finally {
      setLoadingEmail(false);
    }
  }

  function getFriendlyUrlError(code: string): string {
    if (code === "telegram_expirado") {
      return "O login do Telegram expirou (mais de 10 minutos). Clique novamente para entrar.";
    }
    if (code === "telegram_limite") {
      return "Muitas tentativas de login pelo Telegram. Aguarde alguns minutos.";
    }
    if (code === "telegram") {
      return "Não foi possível validar sua conta do Telegram. Tente novamente.";
    }
    return "Não foi possível concluir a autenticação. Tente entrar novamente.";
  }

  return (
    <div className="flex flex-col gap-3.5">
      {urlError && (
        <div className="rounded-2xl border border-error/30 bg-error-soft px-3.5 py-2.5 text-sm text-error">
          {getFriendlyUrlError(urlError)}
        </div>
      )}

      {/* Botões sociais com o mesmo estilo exato (altura 48px, borda 1px, peso 500) */}
      <div className="flex flex-col gap-2.5">
        <Button
          type="button"
          variant="outline"
          fullWidth
          loading={loadingDiscord}
          onClick={handleDiscordLogin}
          leftIcon={<DiscordIcon className="h-[18px] w-[18px] text-discord" />}
          className="h-12 px-6 text-[15px] font-medium"
        >
          Continuar com Discord
        </Button>

        <TelegramLoginButton />
      </div>

      <div className="relative flex items-center justify-center py-0.5">
        <div className="absolute inset-x-0 h-px bg-border-default" />
        <span className="relative bg-primary px-3 text-xs font-medium uppercase tracking-wider text-text-secondary">
          ou com seu e-mail
        </span>
      </div>

      {/* Abas em pílula */}
      <div className="grid grid-cols-3 rounded-full border border-border-default bg-surface p-1">
        {(
          [
            { id: "signin", label: "Entrar" },
            { id: "signup", label: "Criar conta" },
            { id: "magic", label: "Link mágico" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setMode(tab.id);
              setFieldErrors({});
              setMagicSent(false);
            }}
            className={cn(
              "rounded-full py-1.5 text-xs font-medium transition-colors cursor-pointer",
              mode === tab.id
                ? "bg-primary text-text-primary shadow-[var(--shadow-card)]"
                : "text-text-secondary hover:text-text-primary"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {magicSent ? (
        <div className="flex flex-col items-center gap-2.5 rounded-2xl border border-success/30 bg-success-soft p-5 text-center">
          <CheckCircle2 className="h-7 w-7 text-success" />
          <div>
            <p className="text-sm font-medium text-text-primary">
              Link de acesso enviado
            </p>
            <p className="mt-1 text-sm text-text-secondary">
              Abra o e-mail enviado para <strong>{email}</strong> e clique para
              entrar.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setMagicSent(false)}
          >
            Usar outro e-mail
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
          <Input
            label="E-mail"
            type="email"
            placeholder="voce@suacomunidade.com.br"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldErrors.email}
            leftIcon={<Mail className="h-4 w-4" />}
            className="h-12 text-[15px]"
          />

          {mode !== "magic" && (
            <div className="flex flex-col gap-1.5">
              <Input
                label="Senha"
                type="password"
                placeholder="Mínimo 6 caracteres"
                autoComplete={
                  mode === "signup" ? "new-password" : "current-password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                error={fieldErrors.password}
                leftIcon={<Lock className="h-4 w-4" />}
                className="h-12 text-[15px]"
              />
              {mode === "signin" && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={sendingReset}
                    onClick={handleForgotPassword}
                    className="text-xs font-medium text-accent hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    {sendingReset ? "Enviando recuperação..." : "Esqueci minha senha"}
                  </button>
                </div>
              )}
            </div>
          )}

          {mode === "signup" && (
            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-text-secondary">
              <input
                type="checkbox"
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <span>
                Li e aceito os{" "}
                <Link
                  href={ROUTES.termos}
                  target="_blank"
                  className="font-medium text-accent hover:underline"
                >
                  Termos de Uso
                </Link>{" "}
                e a{" "}
                <Link
                  href={ROUTES.privacidade}
                  target="_blank"
                  className="font-medium text-accent hover:underline"
                >
                  Política de Privacidade
                </Link>
                .
              </span>
            </label>
          )}

          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={loadingEmail}
            rightIcon={
              mode === "magic" ? (
                <Sparkles className="h-4 w-4" />
              ) : (
                <ArrowRight className="h-4 w-4" />
              )
            }
            className="mt-1 h-12 px-6 text-[15px] font-medium"
          >
            {mode === "signin" && "Entrar no painel"}
            {mode === "signup" && "Criar minha conta"}
            {mode === "magic" && "Enviar link de acesso"}
          </Button>
        </form>
      )}
    </div>
  );
}
