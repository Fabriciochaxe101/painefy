-- ============================================================================
-- Migration 0017 (Bloco 6): Cobrança SaaS do próprio painel (Planos e Faturas)
-- ============================================================================

create table if not exists public.workspace_subscriptions (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'creator', 'pro')),
  status text not null default 'active' check (status in ('trialing', 'active', 'past_due', 'canceled')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'yearly')),
  current_period_end timestamptz,
  trial_ends_at timestamptz,
  grace_until timestamptz,
  provider text not null default 'asaas',
  provider_customer_id text,
  provider_subscription_id text,
  billing_name text,
  billing_tax_id text,
  billing_email text,
  cancel_reason text,
  canceled_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.workspace_subscriptions enable row level security;

create policy "workspace_subscriptions_select_member"
  on public.workspace_subscriptions for select
  using (public.is_workspace_member(workspace_id));

create policy "workspace_subscriptions_manage_admin"
  on public.workspace_subscriptions for all
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

-- Cria assinatura padrão 'free' para workspaces existentes e futuros
insert into public.workspace_subscriptions (workspace_id, plan, status)
select id, 'free', 'active' from public.workspaces
on conflict (workspace_id) do nothing;

create or replace function public.handle_new_workspace_subscription()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.workspace_subscriptions (workspace_id, plan, status)
  values (new.id, 'free', 'active')
  on conflict (workspace_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_workspace_created_subscription on public.workspaces;
create trigger on_workspace_created_subscription
  after insert on public.workspaces
  for each row execute function public.handle_new_workspace_subscription();

-- Histórico de faturas SaaS do Painefy
create table if not exists public.saas_invoices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  plan text not null check (plan in ('free', 'creator', 'pro')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'yearly')),
  billing_type text not null default 'PIX' check (billing_type in ('PIX', 'BOLETO', 'CREDIT_CARD')),
  amount_cents integer not null check (amount_cents >= 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'overdue', 'refunded', 'canceled')),
  external_payment_id text unique,
  invoice_url text,
  pix_qr_code text,
  due_date timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_saas_invoices_workspace
  on public.saas_invoices (workspace_id, created_at desc);

alter table public.saas_invoices enable row level security;

create policy "saas_invoices_select_admin"
  on public.saas_invoices for select
  using (public.is_workspace_admin(workspace_id));
