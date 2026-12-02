-- ============================================================================
-- Migration 0023 (Etapa 1 - Montador de Servidor): Blueprints, Runs e Snapshots
-- ============================================================================

-- 1. Planos / Blueprints propostos (Painel IA, MCP, Importado ou Template)
create table if not exists public.server_blueprints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  titulo text not null check (char_length(trim(titulo)) between 1 and 140),
  origem text not null check (origem in ('painel_ia', 'mcp', 'importado', 'template')),
  blueprint jsonb not null,
  hash text not null,
  status text not null default 'rascunho' check (
    status in (
      'rascunho',
      'validado',
      'aguardando_aprovacao',
      'aplicando',
      'aplicado',
      'falhou',
      'desfeito'
    )
  ),
  criado_por text,
  tipo_autor text not null default 'usuario' check (tipo_autor in ('usuario', 'mcp')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_server_blueprints_workspace_created
  on public.server_blueprints (workspace_id, created_at desc);

create index if not exists idx_server_blueprints_community_status
  on public.server_blueprints (community_id, status, created_at desc);

alter table public.server_blueprints enable row level security;

create policy "server_blueprints_select_member"
  on public.server_blueprints for select
  using (public.is_workspace_member(workspace_id));

create policy "server_blueprints_manage_admin"
  on public.server_blueprints for all
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

-- 2. Execuções aprovadas (idempotentes por idempotency_key)
create table if not exists public.blueprint_runs (
  id uuid primary key default gen_random_uuid(),
  blueprint_id uuid not null references public.server_blueprints(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  idempotency_key text not null unique,
  status text not null default 'pendente' check (
    status in (
      'pendente',
      'aplicando',
      'aplicado',
      'falhou',
      'desfazendo',
      'desfeito'
    )
  ),
  plano jsonb not null default '{}'::jsonb,
  progresso integer not null default 0 check (progresso between 0 and 100),
  total_itens integer not null default 0 check (total_itens >= 0),
  concluidos integer not null default 0 check (concluidos >= 0),
  erro text,
  aprovado_por uuid references auth.users(id) on delete set null,
  aprovado_em timestamptz,
  iniciado_em timestamptz,
  finalizado_em timestamptz,
  desfeito_por uuid references auth.users(id) on delete set null,
  desfeito_em timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_blueprint_runs_workspace_created
  on public.blueprint_runs (workspace_id, created_at desc);

create index if not exists idx_blueprint_runs_status
  on public.blueprint_runs (status, created_at asc);

alter table public.blueprint_runs enable row level security;

create policy "blueprint_runs_select_member"
  on public.blueprint_runs for select
  using (public.is_workspace_member(workspace_id));

create policy "blueprint_runs_manage_admin"
  on public.blueprint_runs for all
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

-- 3. Itens executados (para retomada idempotente e Desfazer exato)
create table if not exists public.blueprint_run_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.blueprint_runs(id) on delete cascade,
  seq integer not null default 0,
  op text not null,
  target_key text not null,
  external_id text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pendente' check (
    status in ('pendente', 'concluido', 'ignorado', 'falhou', 'desfeito')
  ),
  erro text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_blueprint_run_items_run_seq
  on public.blueprint_run_items (run_id, seq asc);

create or replace function public.workspace_id_for_blueprint_run(target_run_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select br.workspace_id
  from public.blueprint_runs br
  where br.id = target_run_id
  limit 1;
$$;

alter table public.blueprint_run_items enable row level security;

create policy "blueprint_run_items_select_member"
  on public.blueprint_run_items for select
  using (public.is_workspace_member(public.workspace_id_for_blueprint_run(run_id)));

create policy "blueprint_run_items_manage_admin"
  on public.blueprint_run_items for all
  using (public.is_workspace_admin(public.workspace_id_for_blueprint_run(run_id)))
  with check (public.is_workspace_admin(public.workspace_id_for_blueprint_run(run_id)));

-- 4. Snapshot pré-execução da estrutura da comunidade
create table if not exists public.community_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  run_id uuid references public.blueprint_runs(id) on delete set null,
  estrutura jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default now()
);

create index if not exists idx_community_snapshots_community_created
  on public.community_snapshots (community_id, criado_em desc);

alter table public.community_snapshots enable row level security;

create policy "community_snapshots_select_member"
  on public.community_snapshots for select
  using (public.is_workspace_member(workspace_id));

create policy "community_snapshots_manage_admin"
  on public.community_snapshots for all
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

-- 5. Configuração opcional de salas temporárias de voz no Discord
create table if not exists public.discord_voice_lobbies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  lobby_channel_external_id text not null,
  category_external_id text,
  name_template text not null default 'Sala de {user}',
  user_limit integer not null default 0 check (user_limit between 0 and 99),
  created_by_run_id uuid references public.blueprint_runs(id) on delete set null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  unique (community_id, lobby_channel_external_id)
);

alter table public.discord_voice_lobbies enable row level security;

create policy "discord_voice_lobbies_select_member"
  on public.discord_voice_lobbies for select
  using (public.is_workspace_member(workspace_id));

create policy "discord_voice_lobbies_manage_admin"
  on public.discord_voice_lobbies for all
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create table if not exists public.discord_temp_voice_channels (
  channel_external_id text primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  owner_external_user_id text not null,
  created_at timestamptz not null default now()
);

alter table public.discord_temp_voice_channels enable row level security;

create policy "discord_temp_voice_channels_select_member"
  on public.discord_temp_voice_channels for select
  using (public.is_workspace_member(workspace_id));

create policy "discord_temp_voice_channels_manage_admin"
  on public.discord_temp_voice_channels for all
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

-- 6. Publica progresso das execuções no Supabase Realtime
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'blueprint_runs'
  ) then
    alter publication supabase_realtime add table public.blueprint_runs;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'blueprint_run_items'
  ) then
    alter publication supabase_realtime add table public.blueprint_run_items;
  end if;
end $$;
