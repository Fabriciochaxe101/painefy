-- ============================================================================
-- Migration 0024: Montador de Servidor Etapas 2-5
-- Conexão de IA por workspace + suporte explícito a Telegram em blueprint_runs
-- ============================================================================

create table if not exists public.ai_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  provider text not null check (provider in ('anthropic', 'openai', 'gemini')),
  model text not null,
  encrypted_api_key text,
  key_prefix text,
  enabled boolean not null default true,
  last_tested_at timestamptz,
  last_test_ok boolean,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ai_connections_workspace
  on public.ai_connections (workspace_id);

alter table public.ai_connections enable row level security;

create policy "ai_connections_select_admin"
  on public.ai_connections for select
  using (public.is_workspace_admin(workspace_id));

create policy "ai_connections_insert_admin"
  on public.ai_connections for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "ai_connections_update_admin"
  on public.ai_connections for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create policy "ai_connections_delete_admin"
  on public.ai_connections for delete
  using (public.is_workspace_admin(workspace_id));

-- Marca a plataforma da execução para o worker Discord nunca pegar runs do Telegram
alter table public.blueprint_runs
  add column if not exists platform text not null default 'discord'
    check (platform in ('discord', 'telegram')),
  add column if not exists pending_action_id uuid references public.pending_actions(id) on delete set null;

create index if not exists idx_blueprint_runs_platform_status
  on public.blueprint_runs (platform, status, created_at asc);
