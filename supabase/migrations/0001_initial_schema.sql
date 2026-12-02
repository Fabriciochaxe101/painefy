-- ============================================================================
-- Migration 0001: Schema inicial do painel de comunidades
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. Workspaces (organizações / canais do criador)
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 100),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 2. Membros do workspace
create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'moderator', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- Adiciona automaticamente o dono como 'owner' em workspace_members
create or replace function public.handle_new_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (workspace_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_workspace_created on public.workspaces;
create trigger on_workspace_created
  after insert on public.workspaces
  for each row execute function public.handle_new_workspace();

-- 3. Comunidades conectadas (Discord / Telegram)
create table if not exists public.communities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  platform text not null check (platform in ('discord', 'telegram')),
  external_id text not null,
  name text not null,
  icon_url text,
  bot_status text not null default 'offline' check (bot_status in ('online', 'offline', 'error', 'connecting')),
  created_at timestamptz not null default now(),
  unique (platform, external_id)
);

-- Tabela restrita ao servidor (service_role) para segredos de bots e webhooks
create table if not exists public.community_secrets (
  community_id uuid primary key references public.communities(id) on delete cascade,
  encrypted_bot_token text not null,
  webhook_secret text,
  updated_at timestamptz not null default now()
);

-- 4. Canais / grupos / tópicos dentro de uma comunidade
create table if not exists public.channels (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  external_id text not null,
  name text not null,
  type text not null default 'text',
  unique (community_id, external_id)
);

-- 5. Pessoas unificadas no workspace (CRM da comunidade)
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  display_name text not null,
  avatar_url text,
  notes text not null default '',
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- 6. Identidades por plataforma ligadas a uma pessoa
create table if not exists public.identities (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  platform text not null check (platform in ('discord', 'telegram')),
  external_user_id text not null,
  username text,
  avatar_url text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (community_id, external_user_id)
);

-- 7. Mensagens unificadas (entrada e saída)
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  channel_id uuid not null references public.channels(id) on delete cascade,
  identity_id uuid references public.identities(id) on delete set null,
  external_message_id text,
  content text not null default '',
  attachments jsonb not null default '[]'::jsonb,
  direction text not null check (direction in ('in', 'out')),
  reply_to uuid references public.messages(id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (community_id, external_message_id)
);

-- 8. Fila de saída (envio de mensagens e ações de moderação)
create table if not exists public.outbox (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  channel_id uuid references public.channels(id) on delete cascade,
  kind text not null check (kind in ('send', 'delete', 'ban', 'kick', 'mute', 'role_add', 'role_remove')),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- 9. Comandos automáticos (ex.: /regras)
create table if not exists public.commands (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  trigger text not null check (char_length(trim(trigger)) between 1 and 64),
  response_text text not null check (char_length(trim(response_text)) >= 1),
  platform_scope text not null default 'all' check (platform_scope in ('all', 'discord', 'telegram')),
  enabled boolean not null default true,
  uses_count integer not null default 0 check (uses_count >= 0),
  created_at timestamptz not null default now(),
  unique (community_id, trigger)
);

-- ============================================================================
-- Índices para performance das consultas em tempo real e listagens
-- ============================================================================

create index if not exists idx_workspace_members_user
  on public.workspace_members (user_id);

create index if not exists idx_communities_workspace
  on public.communities (workspace_id);

create index if not exists idx_channels_community
  on public.channels (community_id);

create index if not exists idx_people_workspace
  on public.people (workspace_id);

create index if not exists idx_identities_person
  on public.identities (person_id);

create index if not exists idx_identities_community_last_seen
  on public.identities (community_id, last_seen_at desc);

create index if not exists idx_messages_community_created_at
  on public.messages (community_id, created_at desc);

create index if not exists idx_messages_channel_created_at
  on public.messages (channel_id, created_at desc);

create index if not exists idx_outbox_community_created_at
  on public.outbox (community_id, created_at desc);

create index if not exists idx_outbox_pending
  on public.outbox (status, created_at asc)
  where status = 'pending';

create index if not exists idx_commands_community_enabled
  on public.commands (community_id, enabled);

-- ============================================================================
-- Supabase Realtime (publicação das tabelas observadas pelo painel e worker)
-- ============================================================================

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'outbox'
  ) then
    alter publication supabase_realtime add table public.outbox;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'communities'
  ) then
    alter publication supabase_realtime add table public.communities;
  end if;
end $$;
