-- ============================================================================
-- Migration 0021: Remover teste grátis (trial) do SaaS e limpar eventos Pix
-- ============================================================================

-- 1. Converte qualquer assinatura em 'trialing' para o plano 'free' ativo
update public.workspace_subscriptions
set
  plan = 'free',
  status = 'active',
  current_period_end = null,
  updated_at = now()
where status = 'trialing';

-- Garante consistência caso exista registro fora dos status permitidos
update public.workspace_subscriptions
set
  plan = 'free',
  status = 'active',
  current_period_end = null,
  updated_at = now()
where status not in ('active', 'past_due', 'canceled');

-- 2. Atualiza constraint CHECK de status removendo 'trialing'
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.workspace_subscriptions'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%trialing%'
  loop
    execute format(
      'alter table public.workspace_subscriptions drop constraint if exists %I',
      c_name
    );
  end loop;
end $$;

alter table public.workspace_subscriptions
  drop constraint if exists workspace_subscriptions_status_check;

alter table public.workspace_subscriptions
  add constraint workspace_subscriptions_status_check
  check (status in ('active', 'past_due', 'canceled'));

-- 3. Remove a coluna trial_ends_at
alter table public.workspace_subscriptions
  drop column if exists trial_ends_at;

-- 4. Limpa linhas que referenciam eventos removidos (payment.approved / subscription.*)
delete from public.automations
where trigger_event in (
  'payment.approved',
  'subscription.activated',
  'subscription.expired'
);

update public.webhook_endpoints
set
  event_types = array_remove(
    array_remove(
      array_remove(event_types, 'payment.approved'),
      'subscription.activated'
    ),
    'subscription.expired'
  ),
  updated_at = now()
where event_types && array[
  'payment.approved',
  'subscription.activated',
  'subscription.expired'
];

update public.webhook_endpoints
set
  enabled = false,
  updated_at = now()
where coalesce(array_length(event_types, 1), 0) = 0;

delete from public.inbound_hooks
where action->>'type' = 'emit_event'
  and action->>'event_type' in (
    'payment.approved',
    'subscription.activated',
    'subscription.expired'
  );
