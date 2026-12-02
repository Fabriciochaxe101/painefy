-- ============================================================================
-- Migration 0032: Bots próprios Discord, Snapshots de Permissões e Tutoriais
-- ============================================================================

-- 1. Metadados de modo de bot Discord na tabela communities (oficial vs bot próprio)
alter table public.communities
  add column if not exists discord_bot_mode text not null default 'official'
    check (discord_bot_mode in ('official', 'custom')),
  add column if not exists bot_application_id text;

-- 2. Snapshots de cargos, hierarquia, canais, categorias e sobrescritas Discord
create table if not exists public.discord_permission_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  label text not null,
  trigger_type text not null default 'manual'
    check (trigger_type in ('manual', 'pre_change', 'restore_backup')),
  created_by uuid references auth.users(id) on delete set null,
  roles_data jsonb not null default '[]'::jsonb,
  channels_data jsonb not null default '[]'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_discord_perm_snapshots_comm_created
  on public.discord_permission_snapshots (community_id, created_at desc);

alter table public.discord_permission_snapshots enable row level security;

create policy "discord_perm_snapshots_select_member"
  on public.discord_permission_snapshots for select
  using (public.is_workspace_member(workspace_id));

create policy "discord_perm_snapshots_insert_admin"
  on public.discord_permission_snapshots for insert
  to authenticated
  with check (
    public.is_workspace_admin(workspace_id)
    and (created_by is null or created_by = auth.uid())
  );

create policy "discord_perm_snapshots_delete_admin"
  on public.discord_permission_snapshots for delete
  using (public.is_workspace_admin(workspace_id));

-- 3. Histórico e retomada de tutoriais interativos por usuário
create table if not exists public.tutorial_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tutorial_id text not null,
  mode text not null default 'demo'
    check (mode in ('demo', 'interactive', 'guided')),
  current_step integer not null default 0,
  completed boolean not null default false,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, tutorial_id)
);

create index if not exists idx_tutorial_progress_user
  on public.tutorial_progress (user_id, updated_at desc);

alter table public.tutorial_progress enable row level security;

create policy "tutorial_progress_select_own"
  on public.tutorial_progress for select
  using (user_id = auth.uid());

create policy "tutorial_progress_insert_own"
  on public.tutorial_progress for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "tutorial_progress_update_own"
  on public.tutorial_progress for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "tutorial_progress_delete_own"
  on public.tutorial_progress for delete
  using (user_id = auth.uid());
