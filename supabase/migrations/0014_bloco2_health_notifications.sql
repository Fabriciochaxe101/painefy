-- ============================================================================
-- Migration 0014 (Bloco 2): Saúde das integrações, heartbeats e notificações
-- ============================================================================

-- 1. Metadados de atividade e indisponibilidade nas comunidades
alter table public.communities
  add column if not exists last_event_at timestamptz,
  add column if not exists last_health_check_at timestamptz,
  add column if not exists bot_offline_since timestamptz;

-- 2. Heartbeats dos workers em background (Discord / filas)
create table if not exists public.worker_heartbeats (
  id text primary key,
  worker_name text not null,
  status text not null default 'online' check (status in ('online', 'degraded', 'offline')),
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

alter table public.worker_heartbeats enable row level security;
-- Acesso gerencial via service_role e exposição segura na página /status via servidor.

-- 3. Notificações in-app + controle de deduplicação 24h
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  community_id uuid references public.communities(id) on delete cascade,
  type text not null check (type in (
    'bot_offline',
    'token_invalid',
    'payment_failed',
    'health_warning',
    'data_request',
    'billing',
    'system'
  )),
  severity text not null default 'info' check (severity in ('info', 'warning', 'critical')),
  title text not null,
  body text not null,
  link_href text,
  dedup_key text,
  read_at timestamptz,
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_workspace_created
  on public.notifications (workspace_id, created_at desc);

create index if not exists idx_notifications_dedup
  on public.notifications (workspace_id, dedup_key, created_at desc)
  where dedup_key is not null;

alter table public.notifications enable row level security;

create policy "notifications_select_member"
  on public.notifications for select
  using (
    public.is_workspace_member(workspace_id)
    and (user_id is null or user_id = auth.uid())
  );

create policy "notifications_update_member"
  on public.notifications for update
  using (
    public.is_workspace_member(workspace_id)
    and (user_id is null or user_id = auth.uid())
  )
  with check (
    public.is_workspace_member(workspace_id)
    and (user_id is null or user_id = auth.uid())
  );

-- 4. Preferências de notificação por usuário e workspace
create table if not exists public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in (
    'bot_offline',
    'token_invalid',
    'payment_failed',
    'health_warning',
    'data_request',
    'billing'
  )),
  in_app_enabled boolean not null default true,
  email_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id, event_type)
);

alter table public.notification_preferences enable row level security;

create policy "notification_prefs_select_self"
  on public.notification_preferences for select
  using (user_id = auth.uid() and public.is_workspace_member(workspace_id));

create policy "notification_prefs_upsert_self"
  on public.notification_preferences for all
  using (user_id = auth.uid() and public.is_workspace_member(workspace_id))
  with check (user_id = auth.uid() and public.is_workspace_member(workspace_id));
