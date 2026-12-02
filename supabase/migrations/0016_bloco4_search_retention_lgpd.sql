-- ============================================================================
-- Migration 0016 (Bloco 4): Busca Full-Text, Retenção de Dados e LGPD
-- ============================================================================

-- 1. Busca Full-Text em Português na tabela messages
alter table public.messages
  add column if not exists search_tsv tsvector;

update public.messages
  set search_tsv = to_tsvector('portuguese', coalesce(content, ''))
  where search_tsv is null;

create or replace function public.messages_update_search_tsv()
returns trigger
language plpgsql
as $$
begin
  new.search_tsv := to_tsvector('portuguese', coalesce(new.content, ''));
  return new;
end;
$$;

drop trigger if exists trg_messages_search_tsv on public.messages;
create trigger trg_messages_search_tsv
  before insert or update of content on public.messages
  for each row execute function public.messages_update_search_tsv();

create index if not exists idx_messages_search_tsv
  on public.messages using gin (search_tsv);

-- 2. Retenção de dados por workspace e IA desligada por padrão por comunidade
create table if not exists public.workspace_privacy_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  retention_days integer not null default 365 check (retention_days in (0, 30, 90, 365)),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.workspace_privacy_settings enable row level security;

create policy "workspace_privacy_select_member"
  on public.workspace_privacy_settings for select
  using (public.is_workspace_member(workspace_id));

create policy "workspace_privacy_manage_admin"
  on public.workspace_privacy_settings for all
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

alter table public.communities
  add column if not exists ai_enabled boolean not null default false;

-- Garante que novos registros de ai_settings iniciem desligados por padrão
alter table public.ai_settings
  alter column summary_enabled set default false,
  alter column spam_check_enabled set default false,
  alter column reply_suggest_enabled set default false,
  alter column faq_enabled set default false,
  alter column translate_enabled set default false;

-- 3. Metadados de anonimização em people
alter table public.people
  add column if not exists anonymized_at timestamptz,
  add column if not exists deleted_reason text;

-- 4. Portal do Titular LGPD (data_requests com prazo de 15 dias)
create table if not exists public.data_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  community_id uuid references public.communities(id) on delete set null,
  platform text not null check (platform in ('discord', 'telegram')),
  member_identifier text not null,
  contact_email text not null,
  request_type text not null check (request_type in ('access', 'correction', 'deletion', 'opposition')),
  details text not null default '',
  status text not null default 'pending_verification' check (
    status in ('pending_verification', 'verified', 'in_progress', 'completed', 'rejected')
  ),
  verification_code text not null,
  verified_at timestamptz,
  resolution_notes text,
  due_at timestamptz not null default (now() + interval '15 days'),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists idx_data_requests_workspace
  on public.data_requests (workspace_id, created_at desc);

alter table public.data_requests enable row level security;

create policy "data_requests_select_admin"
  on public.data_requests for select
  using (workspace_id is not null and public.is_workspace_admin(workspace_id));

create policy "data_requests_update_admin"
  on public.data_requests for update
  using (workspace_id is not null and public.is_workspace_admin(workspace_id))
  with check (workspace_id is not null and public.is_workspace_admin(workspace_id));

-- 5. Registro de aceite dos Termos de Uso e Política de Privacidade
create table if not exists public.terms_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document text not null check (document in ('terms', 'privacy', 'bundle')),
  version text not null,
  accepted_at timestamptz not null default now(),
  ip text,
  user_agent text
);

create index if not exists idx_terms_acceptances_user
  on public.terms_acceptances (user_id, document, accepted_at desc);

alter table public.terms_acceptances enable row level security;

create policy "terms_acceptances_select_self"
  on public.terms_acceptances for select
  using (user_id = auth.uid());

create policy "terms_acceptances_insert_self"
  on public.terms_acceptances for insert
  to authenticated
  with check (user_id = auth.uid());
