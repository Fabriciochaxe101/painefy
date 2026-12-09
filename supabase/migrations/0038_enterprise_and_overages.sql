-- ============================================================================
-- Migration 0038: Plano Enterprise, tabela de excedentes versionada, contratos,
-- autorizações, controle de teto de gastos, inadimplência (3-7 dias) e snapshots.
-- ============================================================================

-- 1. Atualiza constraints de plano em workspace_subscriptions e saas_invoices
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.workspace_subscriptions'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%creator%'
  loop
    execute format(
      'alter table public.workspace_subscriptions drop constraint if exists %I',
      c_name
    );
  end loop;
end $$;

alter table public.workspace_subscriptions
  drop constraint if exists workspace_subscriptions_plan_check;

alter table public.workspace_subscriptions
  add constraint workspace_subscriptions_plan_check
  check (plan in ('free', 'creator', 'pro', 'enterprise'));

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.saas_invoices'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%creator%'
  loop
    execute format(
      'alter table public.saas_invoices drop constraint if exists %I',
      c_name
    );
  end loop;
end $$;

alter table public.saas_invoices
  drop constraint if exists saas_invoices_plan_check;

alter table public.saas_invoices
  add constraint saas_invoices_plan_check
  check (plan in ('free', 'creator', 'pro', 'enterprise'));

-- 2. Configuração versionada de preços comerciais e blocos de excedente
create table if not exists public.billing_pricing_versions (
  version text primary key,
  is_active boolean not null default false,
  effective_from timestamptz not null default now(),
  notes text,
  rules jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.billing_pricing_versions enable row level security;

drop policy if exists "billing_pricing_versions_select_authenticated" on public.billing_pricing_versions;
create policy "billing_pricing_versions_select_authenticated"
  on public.billing_pricing_versions for select
  using (auth.uid() is not null);

insert into public.billing_pricing_versions (version, is_active, notes, rules)
values (
  'v1-2026-12',
  true,
  'Tabela comercial inicial v1 (Grátis, Criador, Pro e Enterprise)',
  '{
    "plans": {
      "free": { "monthlyCents": 0, "yearlyMonthlyCents": 0, "includedMembers": 500, "maxCommunities": 1 },
      "creator": { "monthlyCents": 4900, "yearlyMonthlyCents": 3900, "includedMembers": 5000, "maxCommunities": 3 },
      "pro": { "monthlyCents": 12900, "yearlyMonthlyCents": 9900, "includedMembers": 50000, "maxCommunities": 20 },
      "enterprise": { "monthlyCents": 89900, "yearlyMonthlyCents": 89900, "includedMembers": 100000, "maxCommunities": 50 }
    },
    "overages": {
      "free": { "allowed": false, "blockSizeMembers": 0, "blockPriceCents": 0 },
      "creator": { "allowed": true, "blockSizeMembers": 1000, "blockPriceCents": 990 },
      "pro": { "allowed": true, "blockSizeMembers": 10000, "blockPriceCents": 2990 },
      "enterprise": { "allowed": true, "blockSizeMembers": 50000, "blockPriceCents": 14900 }
    },
    "graceDays": { "default": 5, "min": 3, "max": 7 }
  }'::jsonb
)
on conflict (version) do nothing;

-- 3. Contratos Enterprise individuais (com aprovação administrativa)
create table if not exists public.enterprise_contracts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'active', 'suspended', 'canceled')),
  pricing_version text not null default 'v1-2026-12' references public.billing_pricing_versions(version),
  monthly_price_cents integer not null default 89900 check (monthly_price_cents >= 89900),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'yearly')),
  included_members integer not null default 100000 check (included_members >= 1000),
  max_communities integer not null default 50 check (max_communities >= 1),
  max_workspaces integer not null default 5 check (max_workspaces >= 1),
  max_team_members integer not null default 50 check (max_team_members >= 1),
  max_api_keys integer not null default 50 check (max_api_keys >= 1),
  max_active_flows integer not null default 100 check (max_active_flows >= 1),
  max_flow_sessions_month integer not null default 200000 check (max_flow_sessions_month >= 100),
  max_blueprint_applies_month integer not null default 500 check (max_blueprint_applies_month >= 1),
  max_storage_mb integer not null default 102400 check (max_storage_mb >= 100),
  retention_days integer not null default 730 check (retention_days >= 30),
  overage_block_size_members integer not null default 50000 check (overage_block_size_members >= 1000),
  overage_block_price_cents integer not null default 14900 check (overage_block_price_cents >= 0),
  grace_days integer not null default 5 check (grace_days between 3 and 7),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_enterprise_contracts_active_ws
  on public.enterprise_contracts (workspace_id)
  where status = 'active';

create index if not exists idx_enterprise_contracts_workspace
  on public.enterprise_contracts (workspace_id, created_at desc);

alter table public.enterprise_contracts enable row level security;

drop policy if exists "enterprise_contracts_select_member" on public.enterprise_contracts;
create policy "enterprise_contracts_select_member"
  on public.enterprise_contracts for select
  using (public.is_workspace_member(workspace_id));
-- Escrita e aprovação restritas ao backend via service_role (Super Admin).

-- 4. Configuração de excedentes e controle de teto de gastos por workspace
create table if not exists public.workspace_overage_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  auto_overage_enabled boolean not null default false,
  monthly_spending_cap_cents integer not null default 0 check (monthly_spending_cap_cents >= 0),
  approved_extra_blocks integer not null default 0 check (approved_extra_blocks >= 0),
  suspended_extra_blocks integer not null default 0 check (suspended_extra_blocks >= 0),
  renew_extra_capacity boolean not null default true,
  grace_days integer not null default 5 check (grace_days between 3 and 7),
  financial_state text not null default 'em_dia'
    check (financial_state in (
      'em_dia',
      'proximo_do_limite',
      'excedente_autorizado',
      'fatura_pendente',
      'em_tolerancia',
      'excedente_suspenso',
      'regularizado'
    )),
  pricing_version text not null default 'v1-2026-12',
  last_consent_at timestamptz,
  last_consent_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.workspace_overage_settings enable row level security;

drop policy if exists "workspace_overage_settings_select_member" on public.workspace_overage_settings;
create policy "workspace_overage_settings_select_member"
  on public.workspace_overage_settings for select
  using (public.is_workspace_member(workspace_id));

drop policy if exists "workspace_overage_settings_manage_admin" on public.workspace_overage_settings;
create policy "workspace_overage_settings_manage_admin"
  on public.workspace_overage_settings for all
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

-- 5. Trilha auditável e imutável de autorizações/alterações de excedente
create table if not exists public.workspace_overage_authorizations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  plan_id text not null check (plan_id in ('free', 'creator', 'pro', 'enterprise')),
  pricing_version text not null default 'v1-2026-12',
  action text not null check (action in (
    'enable_overage',
    'purchase_blocks',
    'update_cap',
    'disable_renewal',
    'suspend_unpaid',
    'restore_paid',
    'cancel'
  )),
  blocks_authorized integer not null default 0 check (blocks_authorized >= 0),
  block_size_members integer not null default 0 check (block_size_members >= 0),
  unit_price_cents integer not null default 0 check (unit_price_cents >= 0),
  total_amount_cents integer not null default 0 check (total_amount_cents >= 0),
  spending_cap_cents integer not null default 0 check (spending_cap_cents >= 0),
  grace_days integer not null default 5 check (grace_days between 3 and 7),
  proration_policy text not null default 'full_cycle' check (proration_policy in ('full_cycle', 'prorated')),
  billing_period_start timestamptz not null default now(),
  billing_period_end timestamptz not null default (now() + interval '30 days'),
  consent_confirmed boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_overage_auth_workspace_created
  on public.workspace_overage_authorizations (workspace_id, created_at desc);

alter table public.workspace_overage_authorizations enable row level security;

drop policy if exists "overage_auth_select_admin" on public.workspace_overage_authorizations;
create policy "overage_auth_select_admin"
  on public.workspace_overage_authorizations for select
  using (public.is_workspace_admin(workspace_id));

-- 6. Extensão de saas_invoices para suportar assinatura principal e faturas de excedente
alter table public.saas_invoices
  add column if not exists invoice_kind text not null default 'subscription'
    check (invoice_kind in ('subscription', 'overage')),
  add column if not exists overage_authorization_id uuid references public.workspace_overage_authorizations(id) on delete set null,
  add column if not exists billing_period_start timestamptz,
  add column if not exists billing_period_end timestamptz,
  add column if not exists pricing_version text,
  add column if not exists additional_blocks integer not null default 0 check (additional_blocks >= 0),
  add column if not exists grace_days integer check (grace_days is null or grace_days between 3 and 7),
  add column if not exists grace_until timestamptz,
  add column if not exists reminder_day3_sent_at timestamptz,
  add column if not exists suspended_at timestamptz,
  add column if not exists restored_at timestamptz,
  add column if not exists idempotency_key text;

create unique index if not exists idx_saas_invoices_idempotency
  on public.saas_invoices (idempotency_key)
  where idempotency_key is not null;

create index if not exists idx_saas_invoices_overage_status_due
  on public.saas_invoices (invoice_kind, status, grace_until)
  where invoice_kind = 'overage';

-- 7. Consolidação periódica de uso (uma linha por workspace/mês para baixo custo e retenção)
create table if not exists public.workspace_usage_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  period_key text not null check (period_key ~ '^\d{4}-\d{2}$'),
  monitored_members integer not null default 0 check (monitored_members >= 0),
  connected_communities integer not null default 0 check (connected_communities >= 0),
  messages_processed integer not null default 0 check (messages_processed >= 0),
  automation_runs integer not null default 0 check (automation_runs >= 0),
  flow_runs integer not null default 0 check (flow_runs >= 0),
  api_calls integer not null default 0 check (api_calls >= 0),
  storage_mb numeric(12, 2) not null default 0 check (storage_mb >= 0),
  effective_member_limit integer not null default 500 check (effective_member_limit >= 0),
  alert_level integer not null default 0 check (alert_level in (0, 80, 90, 100)),
  reconciled_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '365 days'),
  unique (workspace_id, period_key)
);

create index if not exists idx_usage_snapshots_expires
  on public.workspace_usage_snapshots (expires_at);

alter table public.workspace_usage_snapshots enable row level security;

drop policy if exists "usage_snapshots_select_member" on public.workspace_usage_snapshots;
create policy "usage_snapshots_select_member"
  on public.workspace_usage_snapshots for select
  using (public.is_workspace_member(workspace_id));

-- 8. Extensão de contact_submissions para fluxo comercial Enterprise sem dados fictícios
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.contact_submissions'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%waitlist%'
  loop
    execute format(
      'alter table public.contact_submissions drop constraint if exists %I',
      c_name
    );
  end loop;
end $$;

alter table public.contact_submissions
  drop constraint if exists contact_submissions_kind_check;

alter table public.contact_submissions
  add constraint contact_submissions_kind_check
  check (kind in ('contact', 'waitlist', 'enterprise_quote'));

alter table public.contact_submissions
  add column if not exists company text,
  add column if not exists estimated_members integer,
  add column if not exists estimated_communities integer,
  add column if not exists workspace_id uuid references public.workspaces(id) on delete set null;
