-- ============================================================================
-- Migration 0019 (Parte A): Outbox atômico, locked_at/attempts e ciclo de vida
-- ============================================================================

-- 1. Bot status inclui 'removed' (expulso ou saiu do grupo)
alter table public.communities
  drop constraint if exists communities_bot_status_check;

alter table public.communities
  add constraint communities_bot_status_check
    check (bot_status in ('online', 'offline', 'error', 'connecting', 'removed'));

-- 2. Metadados de bloqueio de DM e status de banimento em identities
alter table public.identities
  add column if not exists dm_blocked boolean not null default false,
  add column if not exists status text not null default 'active'
    check (status in ('active', 'banned', 'left', 'kicked'));

-- 3. Outbox com estado 'processing', bloqueio, retentativas, backoff e prioridade
alter table public.outbox
  drop constraint if exists outbox_status_check,
  drop constraint if exists outbox_kind_check;

alter table public.outbox
  add column if not exists locked_at timestamptz,
  add column if not exists attempts integer not null default 0 check (attempts >= 0),
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists priority integer not null default 10 check (priority >= 1);

alter table public.outbox
  add constraint outbox_status_check
    check (status in ('pending', 'processing', 'sent', 'failed')),
  add constraint outbox_kind_check
    check (kind in (
      'send',
      'delete',
      'ban',
      'unban',
      'kick',
      'mute',
      'role_add',
      'role_remove',
      'leave_guild'
    ));

create index if not exists idx_outbox_ready_claim
  on public.outbox (status, next_attempt_at, priority, created_at)
  where status in ('pending', 'processing');

-- 4. Função atômica de claim (FOR UPDATE SKIP LOCKED + recuperação de lock > 2 min)
create or replace function public.claim_outbox_items(
  p_platform text,
  p_limit integer default 20
)
returns setof public.outbox
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Recupera itens travados em 'processing' há mais de 2 minutos
  update public.outbox o
  set status = 'pending',
      locked_at = null
  from public.communities c
  where c.id = o.community_id
    and c.platform = p_platform
    and o.status = 'processing'
    and o.locked_at is not null
    and o.locked_at < (now() - interval '2 minutes');

  -- Faz claim atômico respeitando prioridade e janela de backoff
  return query
  with picked as (
    select o.id
    from public.outbox o
    join public.communities c on c.id = o.community_id
    where c.platform = p_platform
      and o.status = 'pending'
      and o.next_attempt_at <= now()
    order by o.priority asc, o.created_at asc
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update of o skip locked
  )
  update public.outbox o
  set status = 'processing',
      locked_at = now(),
      attempts = o.attempts + 1
  from picked
  where o.id = picked.id
  returning o.*;
end;
$$;
