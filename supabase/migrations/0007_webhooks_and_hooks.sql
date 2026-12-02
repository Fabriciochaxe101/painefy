-- ============================================================================
-- Migration 0007 (Fase 1): Webhooks de Saída e Hooks de Entrada
-- ============================================================================

-- 1. Endpoints de webhook de saída
create table if not exists public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  url text not null,
  secret text not null,
  event_types text[] not null default '{}',
  enabled boolean not null default true,
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_webhook_endpoints_workspace
  on public.webhook_endpoints (workspace_id, created_at desc);

alter table public.webhook_endpoints enable row level security;

create policy "webhook_endpoints_select_admin"
  on public.webhook_endpoints for select
  using (public.is_workspace_admin(workspace_id));

create policy "webhook_endpoints_insert_admin"
  on public.webhook_endpoints for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "webhook_endpoints_update_admin"
  on public.webhook_endpoints for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create policy "webhook_endpoints_delete_admin"
  on public.webhook_endpoints for delete
  using (public.is_workspace_admin(workspace_id));

-- 2. Log e fila de entregas de webhooks
create table if not exists public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  endpoint_id uuid not null references public.webhook_endpoints(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'success', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  response_status integer,
  response_ms integer,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  unique (endpoint_id, event_id)
);

create index if not exists idx_webhook_deliveries_pending
  on public.webhook_deliveries (status, next_attempt_at asc)
  where status = 'pending';

create index if not exists idx_webhook_deliveries_endpoint_created
  on public.webhook_deliveries (endpoint_id, created_at desc);

create or replace function public.workspace_id_for_webhook_endpoint(ep_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select we.workspace_id
  from public.webhook_endpoints we
  where we.id = ep_id
  limit 1;
$$;

alter table public.webhook_deliveries enable row level security;

create policy "webhook_deliveries_select_admin"
  on public.webhook_deliveries for select
  using (public.is_workspace_admin(public.workspace_id_for_webhook_endpoint(endpoint_id)));

create policy "webhook_deliveries_update_admin"
  on public.webhook_deliveries for update
  using (public.is_workspace_admin(public.workspace_id_for_webhook_endpoint(endpoint_id)));

-- 3. Hooks de entrada (sistemas externos acionam o painel)
create table if not exists public.inbound_hooks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  token_hash text not null,
  token_prefix text not null default '',
  action jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  calls_count integer not null default 0 check (calls_count >= 0),
  last_called_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_inbound_hooks_workspace
  on public.inbound_hooks (workspace_id, created_at desc);

alter table public.inbound_hooks enable row level security;

create policy "inbound_hooks_select_admin"
  on public.inbound_hooks for select
  using (public.is_workspace_admin(workspace_id));

create policy "inbound_hooks_insert_admin"
  on public.inbound_hooks for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "inbound_hooks_update_admin"
  on public.inbound_hooks for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create policy "inbound_hooks_delete_admin"
  on public.inbound_hooks for delete
  using (public.is_workspace_admin(workspace_id));

-- 4. Histórico das últimas chamadas de inbound hooks
create table if not exists public.inbound_hook_logs (
  id uuid primary key default gen_random_uuid(),
  hook_id uuid not null references public.inbound_hooks(id) on delete cascade,
  status text not null check (status in ('success', 'failed')),
  payload jsonb not null default '{}'::jsonb,
  result jsonb,
  error text,
  created_at timestamptz not null default now()
);

create index if not exists idx_inbound_hook_logs_hook_created
  on public.inbound_hook_logs (hook_id, created_at desc);

create or replace function public.workspace_id_for_inbound_hook(hk_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select ih.workspace_id
  from public.inbound_hooks ih
  where ih.id = hk_id
  limit 1;
$$;

alter table public.inbound_hook_logs enable row level security;

create policy "inbound_hook_logs_select_admin"
  on public.inbound_hook_logs for select
  using (public.is_workspace_admin(public.workspace_id_for_inbound_hook(hook_id)));
