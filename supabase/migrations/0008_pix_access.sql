-- ============================================================================
-- Migration 0008 (Fase 3): Planos Pix, Provedores de Pagamento, Pedidos e Assinaturas
-- ============================================================================

create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text not null default '',
  price_cents integer not null check (price_cents >= 100),
  interval text not null default 'monthly' check (interval in ('one_time', 'monthly', 'yearly')),
  access_rules jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_plans_workspace
  on public.plans (workspace_id, created_at desc);

alter table public.plans enable row level security;

create policy "plans_select_member"
  on public.plans for select
  using (public.is_workspace_member(workspace_id));

create policy "plans_insert_admin"
  on public.plans for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "plans_update_admin"
  on public.plans for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create policy "plans_delete_admin"
  on public.plans for delete
  using (public.is_workspace_admin(workspace_id));

-- Provedores de pagamento (credenciais criptografadas no servidor)
create table if not exists public.payment_providers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check (provider in ('efi', 'asaas', 'mercadopago')),
  credentials_encrypted text not null,
  webhook_secret text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, provider)
);

alter table public.payment_providers enable row level security;
-- Nenhuma política liberada no client para payment_providers: acesso exclusivo via service_role

-- Pedidos Pix
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  plan_id uuid not null references public.plans(id) on delete cascade,
  buyer_person_id uuid references public.people(id) on delete set null,
  buyer_email text not null,
  buyer_platform text check (buyer_platform in ('discord', 'telegram')),
  buyer_external_user_id text,
  provider text not null check (provider in ('efi', 'asaas', 'mercadopago')),
  external_payment_id text not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'expired')),
  amount_cents integer not null check (amount_cents >= 0),
  pix_qr_code text,
  pix_qr_code_image text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, external_payment_id)
);

create index if not exists idx_orders_workspace_created
  on public.orders (workspace_id, created_at desc);

alter table public.orders enable row level security;

create policy "orders_select_admin"
  on public.orders for select
  using (public.is_workspace_admin(workspace_id));

-- Assinaturas liberadas
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  plan_id uuid not null references public.plans(id) on delete cascade,
  person_id uuid references public.people(id) on delete set null,
  order_id uuid references public.orders(id) on delete set null,
  buyer_platform text check (buyer_platform in ('discord', 'telegram')),
  buyer_external_user_id text,
  status text not null default 'active' check (status in ('active', 'expired', 'canceled')),
  started_at timestamptz not null default now(),
  expires_at timestamptz,
  expiry_notified_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_subscriptions_workspace_status
  on public.subscriptions (workspace_id, status, expires_at);

create index if not exists idx_subscriptions_active_expiry
  on public.subscriptions (status, expires_at)
  where status = 'active' and expires_at is not null;

alter table public.subscriptions enable row level security;

create policy "subscriptions_select_member"
  on public.subscriptions for select
  using (public.is_workspace_member(workspace_id));

create policy "subscriptions_update_admin"
  on public.subscriptions for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));
