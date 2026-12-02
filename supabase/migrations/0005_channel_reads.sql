-- ============================================================================
-- Migration 0005: Controle de leitura de canais por usuário (não lidas no /inbox)
-- ============================================================================

create table if not exists public.channel_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  channel_id uuid not null references public.channels(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (user_id, channel_id)
);

create index if not exists idx_channel_reads_channel
  on public.channel_reads (channel_id);

alter table public.channel_reads enable row level security;

create policy "channel_reads_select_own"
  on public.channel_reads for select
  using (user_id = auth.uid());

create policy "channel_reads_insert_own"
  on public.channel_reads for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "channel_reads_update_own"
  on public.channel_reads for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "channel_reads_delete_own"
  on public.channel_reads for delete
  using (user_id = auth.uid());
