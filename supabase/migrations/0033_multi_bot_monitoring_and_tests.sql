-- ============================================================================
-- Migration 0033: Multi-Bot Health Metrics, Event History & Lease Helpers
-- ============================================================================

-- 1. Métricas em tempo real por comunidade / bot (oficial ou próprio)
create table if not exists public.bot_health_metrics (
  community_id uuid primary key references public.communities(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  platform text not null check (platform in ('discord', 'telegram')),
  bot_mode text not null default 'official' check (bot_mode in ('official', 'custom')),
  bot_name text,
  bot_application_id text,
  connection_status text not null default 'unknown' check (
    connection_status in (
      'online',
      'offline',
      'reconnecting',
      'auth_error',
      'insufficient_permissions',
      'unknown'
    )
  ),
  gateway_latency_ms integer,
  events_processed_count bigint not null default 0,
  messages_sent_count bigint not null default 0,
  send_failures_count bigint not null default 0,
  reconnect_count integer not null default 0,
  last_connected_at timestamptz,
  last_event_at timestamptz,
  last_error_code text,
  last_error_message text,
  permissions_ok boolean,
  intents_ok boolean,
  conflict_detected boolean not null default false,
  conflict_note text,
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists idx_bot_health_metrics_workspace
  on public.bot_health_metrics (workspace_id, updated_at desc);

alter table public.bot_health_metrics enable row level security;

create policy "bot_health_metrics_select_member"
  on public.bot_health_metrics for select
  using (public.is_workspace_member(workspace_id));

create policy "bot_health_metrics_insert_admin"
  on public.bot_health_metrics for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "bot_health_metrics_update_admin"
  on public.bot_health_metrics for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create policy "bot_health_metrics_delete_admin"
  on public.bot_health_metrics for delete
  using (public.is_workspace_admin(workspace_id));

-- 2. Histórico consultável de eventos operacionais e testes por bot/comunidade
-- (Nunca armazena tokens nem conteúdo sensível de mensagens)
create table if not exists public.bot_monitoring_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid references public.communities(id) on delete cascade,
  bot_name text,
  bot_mode text not null default 'official' check (bot_mode in ('official', 'custom')),
  event_type text not null,
  status text not null check (status in ('success', 'warning', 'error')),
  duration_ms integer,
  error_code text,
  error_summary text,
  correlation_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_bot_monitoring_events_ws_created
  on public.bot_monitoring_events (workspace_id, created_at desc);

create index if not exists idx_bot_monitoring_events_comm_created
  on public.bot_monitoring_events (community_id, created_at desc);

create index if not exists idx_bot_monitoring_events_corr
  on public.bot_monitoring_events (correlation_id);

alter table public.bot_monitoring_events enable row level security;

create policy "bot_monitoring_events_select_member"
  on public.bot_monitoring_events for select
  using (public.is_workspace_member(workspace_id));

create policy "bot_monitoring_events_insert_admin"
  on public.bot_monitoring_events for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "bot_monitoring_events_delete_admin"
  on public.bot_monitoring_events for delete
  using (public.is_workspace_admin(workspace_id));

-- 3. Incremento atômico de contadores de saúde do bot
create or replace function public.increment_bot_health_counter(
  p_community_id uuid,
  p_events_delta integer default 0,
  p_sent_delta integer default 0,
  p_fail_delta integer default 0,
  p_reconnect_delta integer default 0
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_comm record;
begin
  select id, workspace_id, platform, discord_bot_mode, bot_username, bot_application_id
  into v_comm
  from public.communities
  where id = p_community_id;

  if not found then
    return;
  end if;

  insert into public.bot_health_metrics (
    community_id,
    workspace_id,
    platform,
    bot_mode,
    bot_name,
    bot_application_id,
    events_processed_count,
    messages_sent_count,
    send_failures_count,
    reconnect_count,
    last_event_at,
    updated_at
  )
  values (
    v_comm.id,
    v_comm.workspace_id,
    v_comm.platform,
    coalesce(v_comm.discord_bot_mode, 'official'),
    v_comm.bot_username,
    v_comm.bot_application_id,
    greatest(0, p_events_delta),
    greatest(0, p_sent_delta),
    greatest(0, p_fail_delta),
    greatest(0, p_reconnect_delta),
    case when p_events_delta > 0 then now() else null end,
    now()
  )
  on conflict (community_id) do update
    set events_processed_count = bot_health_metrics.events_processed_count + greatest(0, p_events_delta),
        messages_sent_count = bot_health_metrics.messages_sent_count + greatest(0, p_sent_delta),
        send_failures_count = bot_health_metrics.send_failures_count + greatest(0, p_fail_delta),
        reconnect_count = bot_health_metrics.reconnect_count + greatest(0, p_reconnect_delta),
        last_event_at = case
          when p_events_delta > 0 then now()
          else bot_health_metrics.last_event_at
        end,
        updated_at = now();
end;
$$;

-- 4. Liberação explícita de lease em shutdown gracioso do worker
create or replace function public.release_worker_lease(
  p_lock_name text,
  p_instance_id text
)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.worker_instance_locks
  where lock_name = p_lock_name
    and instance_id = p_instance_id;
$$;
