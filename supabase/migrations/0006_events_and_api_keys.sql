-- ============================================================================
-- Migration 0006 (Fase 0): Barramento de Eventos e Chaves de API
-- ============================================================================

-- 1. Barramento unificado de eventos do workspace
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid references public.communities(id) on delete set null,
  type text not null check (
    type in (
      'message.created',
      'message.deleted',
      'member.joined',
      'member.left',
      'member.updated',
      'command.used',
      'moderation.action',
      'payment.approved',
      'subscription.activated',
      'subscription.expired',
      'automation.ran'
    )
  ),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_events_workspace_created_at
  on public.events (workspace_id, created_at desc);

create index if not exists idx_events_workspace_type_created_at
  on public.events (workspace_id, type, created_at desc);

alter table public.events enable row level security;

create policy "events_select_member"
  on public.events for select
  using (public.is_workspace_member(workspace_id));

create policy "events_insert_moderator"
  on public.events for insert
  to authenticated
  with check (public.is_workspace_moderator(workspace_id));

-- Publica events no Supabase Realtime para o dispatcher do worker e automações
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'events'
  ) then
    alter publication supabase_realtime add table public.events;
  end if;
end $$;

-- 2. Chaves de API (/api/v1/* e MCP)
create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  prefix text not null,
  key_hash text not null unique,
  scopes text[] not null default '{}',
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_api_keys_workspace_created
  on public.api_keys (workspace_id, created_at desc);

create index if not exists idx_api_keys_active_hash
  on public.api_keys (key_hash)
  where revoked_at is null;

alter table public.api_keys enable row level security;

create policy "api_keys_select_admin"
  on public.api_keys for select
  using (public.is_workspace_admin(workspace_id));

create policy "api_keys_insert_admin"
  on public.api_keys for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "api_keys_update_admin"
  on public.api_keys for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create policy "api_keys_delete_admin"
  on public.api_keys for delete
  using (public.is_workspace_admin(workspace_id));
