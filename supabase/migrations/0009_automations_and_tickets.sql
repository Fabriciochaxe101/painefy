-- ============================================================================
-- Migration 0009 (Fase 4): Automações, Captcha Telegram e Tickets
-- ============================================================================

create table if not exists public.automations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid references public.communities(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  trigger_event text not null,
  conditions jsonb not null default '{}'::jsonb,
  actions jsonb not null default '[]'::jsonb,
  enabled boolean not null default true,
  runs_count integer not null default 0 check (runs_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_automations_workspace_trigger
  on public.automations (workspace_id, trigger_event, enabled);

alter table public.automations enable row level security;

create policy "automations_select_member"
  on public.automations for select
  using (public.is_workspace_member(workspace_id));

create policy "automations_insert_moderator"
  on public.automations for insert
  to authenticated
  with check (public.is_workspace_moderator(workspace_id));

create policy "automations_update_moderator"
  on public.automations for update
  using (public.is_workspace_moderator(workspace_id))
  with check (public.is_workspace_moderator(workspace_id));

create policy "automations_delete_moderator"
  on public.automations for delete
  using (public.is_workspace_moderator(workspace_id));

create or replace function public.increment_automation_runs(auto_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.automations
  set runs_count = runs_count + 1
  where id = auto_id;
$$;

-- Captcha pendente no Telegram (janela de 2 minutos)
create table if not exists public.telegram_captchas (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  chat_external_id text not null,
  user_external_id text not null,
  message_external_id text,
  status text not null default 'pending' check (status in ('pending', 'verified', 'kicked')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_telegram_captchas_pending
  on public.telegram_captchas (status, expires_at)
  where status = 'pending';

alter table public.telegram_captchas enable row level security;
-- Acesso gerenciado no servidor via service_role

-- Tickets de suporte
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  channel_id uuid references public.channels(id) on delete set null,
  external_channel_id text,
  opener_person_id uuid references public.people(id) on delete set null,
  opener_identity_id uuid references public.identities(id) on delete set null,
  title text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  transcript text,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists idx_tickets_workspace_status
  on public.tickets (workspace_id, status, created_at desc);

alter table public.tickets enable row level security;

create policy "tickets_select_member"
  on public.tickets for select
  using (public.is_workspace_member(workspace_id));

create policy "tickets_insert_moderator"
  on public.tickets for insert
  to authenticated
  with check (public.is_workspace_moderator(workspace_id));

create policy "tickets_update_moderator"
  on public.tickets for update
  using (public.is_workspace_moderator(workspace_id))
  with check (public.is_workspace_moderator(workspace_id));
