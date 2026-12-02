"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Cookie, Settings } from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";

const STORAGE_KEY = "painefy_cookie_consent_v1";

export interface CookieConsentState {
  essential: true;
  analytics: boolean;
  updatedAt: string;
}

export function CookieBanner() {
  const [visible, setVisible] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [analytics, setAnalytics] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) {
        setVisible(true);
      } else {
        const parsed = JSON.parse(saved) as CookieConsentState;
        setAnalytics(Boolean(parsed.analytics));
      }
    } catch {
      setVisible(true);
    }

    function onOpenManager() {
      setModalOpen(true);
    }
    window.addEventListener("painefy:manage-cookies", onOpenManager);
    return () =>
      window.removeEventListener("painefy:manage-cookies", onOpenManager);
  }, []);

  function saveConsent(allowAnalytics: boolean) {
    const state: CookieConsentState = {
      essential: true,
      analytics: allowAnalytics,
      updatedAt: new Date().toISOString(),
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignora indisponibilidade de storage
    }
    setAnalytics(allowAnalytics);
    setVisible(false);
    setModalOpen(false);
  }

  return (
    <>
      {visible && (
        <div
          role="dialog"
          aria-label="Preferências de cookies"
          className="fixed bottom-4 left-4 right-4 z-40 mx-auto max-w-4xl rounded-3xl border border-border-default bg-primary p-4 shadow-[var(--shadow-modal)] sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3 max-w-xl">
              <Cookie className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
              <p className="text-xs leading-relaxed text-text-secondary">
                Usamos apenas cookies essenciais para autenticação e segurança da
                sessão. Cookies de analytics permanecem desativados até o seu
                consentimento. Saiba mais em{" "}
                <Link
                  href={ROUTES.cookies}
                  className="font-medium text-accent hover:underline"
                >
                  Política de Cookies
                </Link>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Settings className="h-3.5 w-3.5" />}
                onClick={() => setModalOpen(true)}
              >
                Configurar
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => saveConsent(false)}
              >
                Só essenciais
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => saveConsent(true)}
              >
                Aceitar tudo
              </Button>
            </div>
          </div>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Gerenciar preferências de cookies"
        description="Escolha quais categorias de cookies deseja autorizar neste navegador."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            <Button variant="primary" onClick={() => saveConsent(analytics)}>
              Salvar preferências
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <div className="flex items-start justify-between gap-3 rounded-2xl border border-border-default bg-surface p-3">
            <div>
              <p className="font-medium text-text-primary">Cookies essenciais</p>
              <p className="text-xs text-text-secondary">
                Sessão autenticada, preferência de tema e proteção CSRF.
              </p>
            </div>
            <span className="text-xs font-medium text-success">Sempre ativo</span>
          </div>

          <label className="flex cursor-pointer items-start justify-between gap-3 rounded-2xl border border-border-default bg-surface p-3">
            <div>
              <p className="font-medium text-text-primary">Analytics opcional</p>
              <p className="text-xs text-text-secondary">
                Métricas anônimas de desempenho e navegação (Plausible/PostHog),
                só carregadas após seu consentimento.
              </p>
            </div>
            <input
              type="checkbox"
              checked={analytics}
              onChange={(e) => setAnalytics(e.target.checked)}
              className="mt-1 h-4 w-4 accent-accent"
            />
          </label>
        </div>
      </Modal>
    </>
  );
}

export function ManageCookiesButton() {
  return (
    <button
      type="button"
      onClick={() => {
        window.dispatchEvent(new CustomEvent("painefy:manage-cookies"));
      }}
      className="text-left text-xs text-text-secondary hover:text-text-primary cursor-pointer"
    >
      Gerenciar cookies
    </button>
  );
}
