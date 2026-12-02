-- ============================================================================
-- Migration 0034: Distributed Telegram Update Deduplication
-- ============================================================================
-- Garante deduplicação atômica entre múltiplas instâncias serverless/workers
-- quando o Telegram reenvia o mesmo update_id em retries paralelos.

create table if not exists public.telegram_processed_updates (
  community_id uuid not null references public.communities(id) on delete cascade,
  update_id bigint not null,
  processed_at timestamptz not null default now(),
  primary key (community_id, update_id)
);

create index if not exists idx_telegram_processed_updates_processed_at
  on public.telegram_processed_updates (processed_at);

alter table public.telegram_processed_updates enable row level security;

create policy "telegram_processed_updates_select_admin"
  on public.telegram_processed_updates for select
  using (
    public.is_workspace_admin(
      (select workspace_id from public.communities where id = community_id)
    )
  );
