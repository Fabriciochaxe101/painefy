import type { SupabaseClient } from "@supabase/supabase-js";
import {
  clampGraceDays,
  evaluateOverageInvoiceLifecycleStep,
  type OverageInvoiceSnapshot,
} from "./overages.ts";
import {
  invalidateWorkspaceMonitoringCache,
  reconcileWorkspaceUsageSnapshot,
} from "./usage.ts";
import { notifyBillingEmail } from "./saas.ts";
import { dispatchWorkspaceNotification } from "../notifications/server.ts";
import { recordAuditLog } from "../audit.ts";
import { ROUTES } from "../routes.ts";
import { BILLING_PRICING_VERSION } from "../plans.ts";

/**
 * Confirma pagamento de uma fatura de excedente (de forma idempotente) e
 * ativa/restaura imediatamente apenas a capacidade adicional contratada,
 * respeitando a assinatura principal sem alterá-la indevidamente.
 */
export async function confirmOverageInvoicePayment(
  admin: SupabaseClient,
  invoice: {
    id: string;
    workspace_id: string;
    plan: string;
    amount_cents: number;
    status: string;
    additional_blocks?: number | null;
    overage_authorization_id?: string | null;
    pricing_version?: string | null;
    grace_days?: number | null;
    billing_period_start?: string | null;
    billing_period_end?: string | null;
  },
  verifiedAmountCents?: number
): Promise<{ alreadyPaid: boolean; restored: boolean }> {
  if (invoice.status === "paid") {
    return { alreadyPaid: true, restored: false };
  }

  const nowIso = new Date().toISOString();
  const blocksToAdd = Math.max(0, Number(invoice.additional_blocks ?? 0));

  const [{ data: overageSettings }, { data: sub }] = await Promise.all([
    admin
      .from("workspace_overage_settings")
      .select("*")
      .eq("workspace_id", invoice.workspace_id)
      .maybeSingle(),
    admin
      .from("workspace_subscriptions")
      .select("billing_email, current_period_end")
      .eq("workspace_id", invoice.workspace_id)
      .maybeSingle(),
  ]);

  const wasSuspended =
    overageSettings?.financial_state === "excedente_suspenso" ||
    (overageSettings?.suspended_extra_blocks ?? 0) > 0;

  const suspendedBlocks = Math.max(0, Number(overageSettings?.suspended_extra_blocks ?? 0));
  const currentActiveBlocks = Math.max(0, Number(overageSettings?.approved_extra_blocks ?? 0));
  const nextActiveBlocks = wasSuspended
    ? Math.max(currentActiveBlocks + suspendedBlocks, blocksToAdd)
    : currentActiveBlocks + blocksToAdd;

  const nextState = wasSuspended ? "regularizado" : "excedente_autorizado";

  await Promise.all([
    admin
      .from("saas_invoices")
      .update({
        status: "paid",
        paid_at: nowIso,
        restored_at: wasSuspended ? nowIso : null,
      })
      .eq("id", invoice.id),
    admin.from("workspace_overage_settings").upsert(
      {
        workspace_id: invoice.workspace_id,
        approved_extra_blocks: nextActiveBlocks,
        suspended_extra_blocks: 0,
        financial_state: nextState,
        pricing_version:
          invoice.pricing_version ||
          overageSettings?.pricing_version ||
          BILLING_PRICING_VERSION,
        updated_at: nowIso,
      },
      { onConflict: "workspace_id" }
    ),
  ]);

  if (wasSuspended) {
    await admin.from("workspace_overage_authorizations").insert({
      workspace_id: invoice.workspace_id,
      plan_id: invoice.plan,
      pricing_version: invoice.pricing_version || BILLING_PRICING_VERSION,
      action: "restore_paid",
      blocks_authorized: nextActiveBlocks,
      block_size_members: 0,
      unit_price_cents: 0,
      total_amount_cents: verifiedAmountCents ?? invoice.amount_cents,
      spending_cap_cents: Number(overageSettings?.monthly_spending_cap_cents ?? 0),
      grace_days: clampGraceDays(invoice.grace_days ?? overageSettings?.grace_days),
      billing_period_start: invoice.billing_period_start ?? nowIso,
      billing_period_end:
        invoice.billing_period_end ??
        sub?.current_period_end ??
        new Date(Date.now() + 30 * 86400_000).toISOString(),
      consent_confirmed: true,
      metadata: { invoiceId: invoice.id },
    });
  }

  invalidateWorkspaceMonitoringCache(invoice.workspace_id);

  await dispatchWorkspaceNotification(admin, {
    workspaceId: invoice.workspace_id,
    type: "billing",
    severity: "info",
    title: wasSuspended
      ? "Capacidade adicional reativada"
      : "Capacidade adicional liberada",
    body: wasSuspended
      ? `Pagamento de R$ ${((verifiedAmountCents ?? invoice.amount_cents) / 100).toFixed(2)} confirmado. Seus ${nextActiveBlocks} bloco(s) adicionais foram restaurados automaticamente.`
      : `Pagamento confirmado. ${blocksToAdd} bloco(s) adicional(is) liberado(s) para monitoramento no workspace.`,
    linkHref: ROUTES.configuracoesPlano,
    dedupKey: `overage-paid-${invoice.id}`,
  });

  if (sub?.billing_email) {
    await notifyBillingEmail({
      email: sub.billing_email,
      subject: "Pagamento de excedente confirmado | Painefy",
      title: wasSuspended
        ? "Capacidade adicional regularizada"
        : "Novo bloco de capacidade ativado",
      paragraphs: [
        `Confirmamos o pagamento de R$ ${((verifiedAmountCents ?? invoice.amount_cents) / 100).toFixed(2)}.`,
        `Blocos adicionais ativos no workspace: ${nextActiveBlocks}.`,
      ],
    });
  }

  await recordAuditLog(admin, {
    workspaceId: invoice.workspace_id,
    actorId: null,
    actorType: "system",
    action: wasSuspended ? "overage.restored_after_payment" : "overage.payment_confirmed",
    targetType: "saas_invoice",
    targetId: invoice.id,
    metadata: {
      blocksAdded: blocksToAdd,
      totalActiveBlocks: nextActiveBlocks,
    },
  });

  return { alreadyPaid: false, restored: wasSuspended };
}

/**
 * Suspende apenas a capacidade adicional não paga após o fim da tolerância (3 a 7 dias).
 * Nunca desconecta bots, nunca bloqueia a conta principal e nunca apaga dados.
 */
export async function suspendUnpaidOverageInvoice(
  admin: SupabaseClient,
  invoice: OverageInvoiceSnapshot & {
    id: string;
    workspace_id: string;
    plan: string;
    pricing_version?: string | null;
    billing_period_start?: string | null;
    billing_period_end?: string | null;
  }
): Promise<boolean> {
  if (invoice.suspended_at) return false;
  const nowIso = new Date().toISOString();

  const [{ data: overageSettings }, { data: sub }] = await Promise.all([
    admin
      .from("workspace_overage_settings")
      .select("*")
      .eq("workspace_id", invoice.workspace_id)
      .maybeSingle(),
    admin
      .from("workspace_subscriptions")
      .select("billing_email, current_period_end")
      .eq("workspace_id", invoice.workspace_id)
      .maybeSingle(),
  ]);

  const activeBlocks = Math.max(0, Number(overageSettings?.approved_extra_blocks ?? 0));
  const previouslySuspended = Math.max(0, Number(overageSettings?.suspended_extra_blocks ?? 0));
  const blocksToSuspend = Math.max(
    previouslySuspended + activeBlocks,
    Math.max(0, Number(invoice.additional_blocks ?? 0))
  );

  await Promise.all([
    admin
      .from("saas_invoices")
      .update({
        status: "overdue",
        suspended_at: nowIso,
      })
      .eq("id", invoice.id),
    admin.from("workspace_overage_settings").upsert(
      {
        workspace_id: invoice.workspace_id,
        approved_extra_blocks: 0,
        suspended_extra_blocks: blocksToSuspend,
        financial_state: "excedente_suspenso",
        pricing_version:
          invoice.pricing_version ||
          overageSettings?.pricing_version ||
          BILLING_PRICING_VERSION,
        updated_at: nowIso,
      },
      { onConflict: "workspace_id" }
    ),
  ]);

  await admin.from("workspace_overage_authorizations").insert({
    workspace_id: invoice.workspace_id,
    plan_id: invoice.plan,
    pricing_version: invoice.pricing_version || BILLING_PRICING_VERSION,
    action: "suspend_unpaid",
    blocks_authorized: blocksToSuspend,
    block_size_members: 0,
    unit_price_cents: 0,
    total_amount_cents: invoice.amount_cents,
    spending_cap_cents: Number(overageSettings?.monthly_spending_cap_cents ?? 0),
    grace_days: clampGraceDays(invoice.grace_days),
    billing_period_start: invoice.billing_period_start ?? nowIso,
    billing_period_end:
      invoice.billing_period_end ??
      sub?.current_period_end ??
      new Date(Date.now() + 30 * 86400_000).toISOString(),
    consent_confirmed: true,
    metadata: { invoiceId: invoice.id },
  });

  invalidateWorkspaceMonitoringCache(invoice.workspace_id);

  await dispatchWorkspaceNotification(admin, {
    workspaceId: invoice.workspace_id,
    type: "payment_failed",
    severity: "critical",
    title: "Capacidade adicional suspensa por falta de pagamento",
    body: "O prazo de tolerância encerrou sem confirmação de pagamento da fatura de excedente. Seu plano principal e seus bots continuam ativos; apenas a ampliação adicional foi suspensa até a regularização.",
    linkHref: ROUTES.configuracoesPlano,
    dedupKey: `overage-suspended-${invoice.id}`,
  });

  if (sub?.billing_email) {
    await notifyBillingEmail({
      email: sub.billing_email,
      subject: "Capacidade adicional suspensa | Painefy",
      title: "Fatura de excedente vencida",
      paragraphs: [
        "O prazo de tolerância terminou sem confirmação de pagamento.",
        "Sua conta, login, configurações e bots permanecem funcionando dentro do limite incluído no plano. Assim que o pagamento for confirmado, os blocos adicionais serão reativados automaticamente.",
      ],
    });
  }

  await recordAuditLog(admin, {
    workspaceId: invoice.workspace_id,
    actorId: null,
    actorType: "system",
    action: "overage.suspended_after_grace",
    targetType: "saas_invoice",
    targetId: invoice.id,
    metadata: { suspendedBlocks: blocksToSuspend },
  });

  return true;
}

/**
 * Job idempotente para cron (/api/cron/overage-billing):
 * 1) Processa lembretes (Dia 3) e suspensão (Dia N = 3..7) de faturas de excedente sem exigir login;
 * 2) Consolida snapshots de uso de workspaces recentes e remove snapshots expirados.
 */
export async function processOverageLifecycleBatch(
  admin: SupabaseClient,
  nowMs = Date.now()
): Promise<{
  checkedInvoices: number;
  day3RemindersSent: number;
  suspendedCount: number;
  reconciledWorkspaces: number;
  expiredSnapshotsCleaned: number;
}> {
  const { data: openOverageInvoices } = await admin
    .from("saas_invoices")
    .select("*")
    .eq("invoice_kind", "overage")
    .in("status", ["pending", "overdue"])
    .limit(200);

  let day3RemindersSent = 0;
  let suspendedCount = 0;
  const nowIso = new Date(nowMs).toISOString();

  for (const inv of openOverageInvoices ?? []) {
    const step = evaluateOverageInvoiceLifecycleStep({
      invoice: inv as OverageInvoiceSnapshot,
      nowMs,
    });

    if (step === "send_day3_reminder") {
      await Promise.all([
        admin
          .from("saas_invoices")
          .update({ reminder_day3_sent_at: nowIso })
          .eq("id", inv.id),
        admin
          .from("workspace_overage_settings")
          .update({ financial_state: "em_tolerancia", updated_at: nowIso })
          .eq("workspace_id", inv.workspace_id),
      ]);

      await dispatchWorkspaceNotification(admin, {
        workspaceId: inv.workspace_id as string,
        type: "payment_failed",
        severity: "warning",
        title: "Lembrete: fatura de excedente aguardando pagamento",
        body: `Sua fatura de capacidade adicional (R$ ${(Number(inv.amount_cents) / 100).toFixed(2)}) segue pendente. Regularize dentro da tolerância para evitar suspensão dos blocos extras.`,
        linkHref: ROUTES.configuracoesPlano,
        dedupKey: `overage-day3-${inv.id}`,
      });

      const { data: sub } = await admin
        .from("workspace_subscriptions")
        .select("billing_email")
        .eq("workspace_id", inv.workspace_id)
        .maybeSingle();

      if (sub?.billing_email) {
        await notifyBillingEmail({
          email: sub.billing_email,
          subject: "Lembrete de vencimento de excedente | Painefy",
          title: "Fatura de excedente em aberto",
          paragraphs: [
            `Fatura de R$ ${(Number(inv.amount_cents) / 100).toFixed(2)} referente a ${inv.additional_blocks ?? 0} bloco(s) adicionais.`,
            `Prazo de tolerância até ${inv.grace_until ? new Date(inv.grace_until as string).toLocaleDateString("pt-BR") : "o fim do ciclo"}.`,
          ],
        });
      }

      day3RemindersSent += 1;
    } else if (step === "suspend_overage") {
      const changed = await suspendUnpaidOverageInvoice(admin, inv);
      if (changed) suspendedCount += 1;
    }
  }

  // Reconcilia uso apenas dos workspaces com comunidades conectadas (batch leve)
  const { data: activeWsRows } = await admin
    .from("communities")
    .select("workspace_id")
    .limit(200);

  const uniqueWsIds = Array.from(
    new Set((activeWsRows ?? []).map((r) => r.workspace_id as string))
  );

  let reconciledWorkspaces = 0;
  for (const wsId of uniqueWsIds) {
    try {
      await reconcileWorkspaceUsageSnapshot(admin, wsId);
      reconciledWorkspaces += 1;
    } catch {
      // Isola erro por workspace para não interromper lote
    }
  }

  // Retenção: limpa snapshots expirados para evitar crescimento infinito
  const { data: deletedRows } = await admin
    .from("workspace_usage_snapshots")
    .delete()
    .lt("expires_at", nowIso)
    .select("id");

  return {
    checkedInvoices: (openOverageInvoices ?? []).length,
    day3RemindersSent,
    suspendedCount,
    reconciledWorkspaces,
    expiredSnapshotsCleaned: (deletedRows ?? []).length,
  };
}
