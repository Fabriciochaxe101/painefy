-- ============================================================================
-- Migration 0004: Identidades de login do usuário (Telegram Login Widget)
-- ============================================================================

create table if not exists public.user_identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('telegram')),
  provider_user_id text not null,
  username text,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_user_id),
  unique (user_id, provider)
);

create index if not exists idx_user_identities_user
  on public.user_identities (user_id);

alter table public.user_identities enable row level security;

create policy "user_identities_select_own"
  on public.user_identities for select
  using (user_id = auth.uid());

create policy "user_identities_delete_own"
  on public.user_identities for delete
  using (user_id = auth.uid());
