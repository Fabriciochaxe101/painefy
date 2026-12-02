-- ============================================================================
-- Migration 0015 (Bloco 3): Papéis RBAC, convites com token/expiração e audit_logs
-- ============================================================================

-- 1. Atualiza papéis de workspace_members: owner, admin, moderator, attendant, viewer
alter table public.workspace_members
  drop constraint if exists workspace_members_role_check;

update public.workspace_members
  set role = 'viewer'
  where role = 'member';

alter table public.workspace_members
  alter column role set default 'viewer',
  add constraint workspace_members_role_check
    check (role in ('owner', 'admin', 'moderator', 'attendant', 'viewer'));

-- 2. Atualiza convites (workspace_invites) com papéis novos, token e expiração
alter table public.workspace_invites
  drop constraint if exists workspace_invites_role_check;

update public.workspace_invites
  set role = 'viewer'
  where role = 'member';

alter table public.workspace_invites
  add column if not exists token text unique,
  add column if not exists expires_at timestamptz not null default (now() + interval '7 days'),
  add constraint workspace_invites_role_check
    check (role in ('admin', 'moderator', 'attendant', 'viewer'));

create index if not exists idx_workspace_invites_token
  on public.workspace_invites (token)
  where token is not null and status = 'pending';

-- 3. Funções auxiliares de RLS para papéis completos
create or replace function public.is_workspace_attendant(ws_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = ws_id
      and wm.user_id = auth.uid()
      and wm.role in ('owner', 'admin', 'moderator', 'attendant')
  );
$$;

create or replace function public.is_workspace_owner(ws_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = ws_id
      and wm.user_id = auth.uid()
      and wm.role = 'owner'
  );
$$;

-- 4. Refina política de INSERT no outbox por papel (atendente responde; moderador modera; leitor só lê)
drop policy if exists "outbox_insert_moderator" on public.outbox;
create policy "outbox_insert_by_role"
  on public.outbox for insert
  to authenticated
  with check (
    (created_by is null or created_by = auth.uid())
    and (
      public.is_workspace_moderator(public.workspace_id_for_community(community_id))
      or (
        kind = 'send'
        and public.is_workspace_attendant(public.workspace_id_for_community(community_id))
      )
    )
  );

-- 5. Tabela de logs de auditoria imutável
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id text,
  actor_type text not null check (actor_type in ('user', 'api_key', 'automation', 'mcp', 'system')),
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  ip text,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_workspace_created
  on public.audit_logs (workspace_id, created_at desc);

create index if not exists idx_audit_logs_action
  on public.audit_logs (workspace_id, action, created_at desc);

alter table public.audit_logs enable row level security;

create policy "audit_logs_select_moderator_or_admin"
  on public.audit_logs for select
  using (public.is_workspace_moderator(workspace_id));
