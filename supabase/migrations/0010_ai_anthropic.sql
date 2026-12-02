-- ============================================================================
-- Migration 0010 (Fase 5): IA Anthropic (configurações, resumos, FAQ, consumo)
-- ============================================================================

create table if not exists public.ai_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  summary_enabled boolean not null default true,
  spam_check_enabled boolean not null default false,
  reply_suggest_enabled boolean not null default true,
  faq_enabled boolean not null default false,
  translate_enabled boolean not null default true,
  faq_channel_id uuid references public.channels(id) on delete set null,
  monthly_limit_calls integer not null default 500 check (monthly_limit_calls >= 1),
  updated_at timestamptz not null default now()
);

alter table public.ai_settings enable row level security;

create policy "ai_settings_select_member"
  on public.ai_settings for select
  using (public.is_workspace_member(workspace_id));

create policy "ai_settings_upsert_admin"
  on public.ai_settings for all
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create table if not exists public.summaries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid references public.communities(id) on delete cascade,
  period text not null default 'daily' check (period in ('daily', 'weekly')),
  content text not null,
  messages_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_summaries_workspace_created
  on public.summaries (workspace_id, created_at desc);

alter table public.summaries enable row level security;

create policy "summaries_select_member"
  on public.summaries for select
  using (public.is_workspace_member(workspace_id));

create table if not exists public.knowledge_docs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  content text not null check (char_length(trim(content)) >= 1),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_knowledge_docs_workspace
  on public.knowledge_docs (workspace_id, enabled);

alter table public.knowledge_docs enable row level security;

create policy "knowledge_docs_select_member"
  on public.knowledge_docs for select
  using (public.is_workspace_member(workspace_id));

create policy "knowledge_docs_manage_moderator"
  on public.knowledge_docs for all
  using (public.is_workspace_moderator(workspace_id))
  with check (public.is_workspace_moderator(workspace_id));

create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  month_key text not null,
  calls_count integer not null default 0,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  unique (workspace_id, month_key)
);

alter table public.ai_usage enable row level security;

create policy "ai_usage_select_member"
  on public.ai_usage for select
  using (public.is_workspace_member(workspace_id));

create or replace function public.increment_ai_usage(
  ws_id uuid,
  m_key text,
  in_tok integer,
  out_tok integer
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.ai_usage (workspace_id, month_key, calls_count, input_tokens, output_tokens)
  values (ws_id, m_key, 1, greatest(0, in_tok), greatest(0, out_tok))
  on conflict (workspace_id, month_key) do update
  set
    calls_count = ai_usage.calls_count + 1,
    input_tokens = ai_usage.input_tokens + greatest(0, in_tok),
    output_tokens = ai_usage.output_tokens + greatest(0, out_tok);
$$;
