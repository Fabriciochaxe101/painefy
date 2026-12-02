-- ============================================================================
-- Migration 0020 (Partes B & C): Media Storage 20MB, Tópicos, Rate Limit SQL,
-- Progresso de Membros e Lock de Instância Única do Worker
-- ============================================================================

-- 1. Bucket privado 'message-media' (limite 20 MB da API do Telegram getFile)
insert into storage.buckets (id, name, public, file_size_limit)
values ('message-media', 'message-media', false, 20971520)
on conflict (id) do update
  set file_size_limit = 20971520,
      public = false;

-- 2. Tópicos / Threads e hierarquia de canais + métricas de sync de membros
alter table public.channels
  add column if not exists parent_id text;

alter table public.messages
  add column if not exists thread_id text,
  add column if not exists author_is_bot boolean not null default false;

alter table public.communities
  add column if not exists members_synced_at timestamptz,
  add column if not exists members_total integer;

-- 3. Estado distribuído de Rate Limit para envio do Telegram (serverless-safe)
create table if not exists public.telegram_rate_slots (
  slot_key text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0,
  last_sent_at timestamptz not null default now()
);

alter table public.telegram_rate_slots enable row level security;
-- Acesso exclusivo via service_role e função SECURITY DEFINER abaixo.

create or replace function public.reserve_telegram_send_slot(
  p_community_id uuid,
  p_chat_id text,
  p_is_group boolean default true
)
returns table (allowed boolean, next_available_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_bot_key text := 'bot:' || p_community_id::text;
  v_chat_key text := 'chat:' || p_community_id::text || ':' || p_chat_id;
  v_group_key text := 'group:' || p_community_id::text || ':' || p_chat_id;
  v_bot_row public.telegram_rate_slots%rowtype;
  v_chat_row public.telegram_rate_slots%rowtype;
  v_group_row public.telegram_rate_slots%rowtype;
  v_wait_until timestamptz := null;
begin
  -- Garante linhas antes de travar
  insert into public.telegram_rate_slots (slot_key, window_start, count, last_sent_at)
  values (v_bot_key, v_now, 0, v_now - interval '10 seconds')
  on conflict (slot_key) do nothing;

  insert into public.telegram_rate_slots (slot_key, window_start, count, last_sent_at)
  values (v_chat_key, v_now, 0, v_now - interval '10 seconds')
  on conflict (slot_key) do nothing;

  if p_is_group then
    insert into public.telegram_rate_slots (slot_key, window_start, count, last_sent_at)
    values (v_group_key, v_now, 0, v_now - interval '10 seconds')
    on conflict (slot_key) do nothing;
  end if;

  select * into v_bot_row from public.telegram_rate_slots where slot_key = v_bot_key for update;
  select * into v_chat_row from public.telegram_rate_slots where slot_key = v_chat_key for update;
  if p_is_group then
    select * into v_group_row from public.telegram_rate_slots where slot_key = v_group_key for update;
  end if;

  -- 1) Limite global do bot: máximo 30 msgs/segundo
  if v_now - v_bot_row.window_start >= interval '1 second' then
    v_bot_row.window_start := v_now;
    v_bot_row.count := 0;
  elsif v_bot_row.count >= 30 then
    v_wait_until := greatest(coalesce(v_wait_until, v_now), v_bot_row.window_start + interval '1 second');
  end if;

  -- 2) Limite por chat: máximo 1 msg/segundo
  if v_now - v_chat_row.last_sent_at < interval '1 second' then
    v_wait_until := greatest(coalesce(v_wait_until, v_now), v_chat_row.last_sent_at + interval '1 second');
  end if;

  -- 3) Limite por grupo: máximo 20 msgs/minuto
  if p_is_group then
    if v_now - v_group_row.window_start >= interval '1 minute' then
      v_group_row.window_start := v_now;
      v_group_row.count := 0;
    elsif v_group_row.count >= 20 then
      v_wait_until := greatest(coalesce(v_wait_until, v_now), v_group_row.window_start + interval '1 minute');
    end if;
  end if;

  if v_wait_until is not null then
    return query select false, v_wait_until;
    return;
  end if;

  update public.telegram_rate_slots
  set window_start = v_bot_row.window_start,
      count = v_bot_row.count + 1,
      last_sent_at = v_now
  where slot_key = v_bot_key;

  update public.telegram_rate_slots
  set last_sent_at = v_now
  where slot_key = v_chat_key;

  if p_is_group then
    update public.telegram_rate_slots
    set window_start = v_group_row.window_start,
        count = v_group_row.count + 1,
        last_sent_at = v_now
    where slot_key = v_group_key;
  end if;

  return query select true, v_now;
end;
$$;

-- 4. Lock exclusivo de instância única do worker (PostgreSQL Advisory Lock + lease fallback)
create table if not exists public.worker_instance_locks (
  lock_name text primary key,
  instance_id text not null,
  acquired_at timestamptz not null default now(),
  expires_at timestamptz not null
);

alter table public.worker_instance_locks enable row level security;

create or replace function public.acquire_worker_lease(
  p_lock_name text,
  p_instance_id text,
  p_ttl_seconds integer default 60
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_expires timestamptz := v_now + make_interval(secs => greatest(15, p_ttl_seconds));
  v_owner text;
begin
  insert into public.worker_instance_locks (lock_name, instance_id, acquired_at, expires_at)
  values (p_lock_name, p_instance_id, v_now, v_expires)
  on conflict (lock_name) do update
    set instance_id = excluded.instance_id,
        acquired_at = excluded.acquired_at,
        expires_at = excluded.expires_at
    where worker_instance_locks.instance_id = p_instance_id
       or worker_instance_locks.expires_at < v_now;

  select instance_id into v_owner
  from public.worker_instance_locks
  where lock_name = p_lock_name;

  return v_owner = p_instance_id;
end;
$$;
