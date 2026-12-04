"use client";

import { useEffect, useState } from "react";
import { Bell, Mail, Save } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { readPanelCache, writePanelCache } from "@/lib/client/panel-cache";

interface PrefRow {
  event_type:
    | "bot_offline"
    | "token_invalid"
    | "payment_failed"
    | "health_warning"
    | "data_request"
    | "billing";
  in_app_enabled: boolean;
  email_enabled: boolean;
}

const LABELS: Record<
  PrefRow["event_type"],
  { title: string; description: string }
> = {
  bot_offline: {
    title: "Bot fora do ar há mais de 10 minutos",
    description:
      "Alerta imediato quando o Discord ou webhook do Telegram ficar indisponível.",
  },
  token_invalid: {
    title: "Token de bot inválido ou revogado",
    description:
      "Disparado quando a API do Discord ou Telegram recusa a autenticação do bot.",
  },
  payment_failed: {
    title: "Falha no pagamento da assinatura do painel",
    description:
      "Notificações sobre faturas vencidas ou falhas na renovação do seu plano Painefy.",
  },
  health_warning: {
    title: "Permissões ausentes e Privacy Mode",
    description:
      "Avisos não-críticos de hierarquia de cargos ou modo de privacidade no Telegram.",
  },
  data_request: {
    title: "Solicitações LGPD de titulares",
    description:
      "Aviso quando um membro enviar pedido de acesso, correção ou exclusão.",
  },
  billing: {
    title: "Faturas e vencimentos do Painefy",
    description:
      "Recibos, lembretes de vencimento e avisos de período de tolerância.",
  },
};

export function NotificationsPrefsClient() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [prefs, setPrefs] = useState<PrefRow[]>([]);

  useEffect(() => {
    let active = true;
    const cacheKey = "settings_notif_prefs";
    const hit = readPanelCache<PrefRow[]>(cacheKey, 60_000);
    if (hit) {
      setPrefs(hit.data);
      setLoading(false);
      if (hit.isFresh) return () => { active = false; };
    }
    fetch("/api/notifications/preferences", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { preferences?: PrefRow[] }) => {
        if (active && data.preferences) {
          setPrefs(data.preferences);
          writePanelCache(cacheKey, data.preferences);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function toggle(
    eventType: PrefRow["event_type"],
    field: "in_app_enabled" | "email_enabled"
  ) {
    setPrefs((prev) =>
      prev.map((p) =>
        p.event_type === eventType ? { ...p, [field]: !p[field] } : p
      )
    );
  }

  async function handleSave() {
    try {
      setSaving(true);
      const res = await fetch("/api/notifications/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: prefs }),
      });
      if (!res.ok) throw new Error("Erro ao salvar preferências.");
      writePanelCache("settings_notif_prefs", prefs);
      toast({ type: "success", title: "Preferências salvas" });
    } catch (err) {
      toast({
        type: "error",
        title: "Falha ao salvar",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Card padding="lg" className="space-y-4">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </Card>
    );
  }

  return (
    <Card padding="lg" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-text-primary">
            Preferências de alerta
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Alertas idênticos são deduplicados automaticamente por 24h para evitar spam.
          </p>
        </div>

        <Button
          variant="primary"
          loading={saving}
          leftIcon={<Save className="h-4 w-4" />}
          onClick={handleSave}
        >
          Salvar preferências
        </Button>
      </div>

      <div className="divide-y divide-border-default">
        {prefs.map((pref) => {
          const info = LABELS[pref.event_type];
          return (
            <div
              key={pref.event_type}
              className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
            >
              <div className="max-w-xl">
                <p className="text-sm font-medium text-text-primary">
                  {info.title}
                </p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  {info.description}
                </p>
              </div>

              <div className="flex items-center gap-4">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-text-primary">
                  <input
                    type="checkbox"
                    checked={pref.in_app_enabled}
                    onChange={() => toggle(pref.event_type, "in_app_enabled")}
                    className="h-4 w-4 accent-accent"
                  />
                  <Bell className="h-3.5 w-3.5 text-text-secondary" />
                  No painel
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-text-primary">
                  <input
                    type="checkbox"
                    checked={pref.email_enabled}
                    onChange={() => toggle(pref.event_type, "email_enabled")}
                    className="h-4 w-4 accent-accent"
                  />
                  <Mail className="h-3.5 w-3.5 text-text-secondary" />
                  Por e-mail
                </label>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
