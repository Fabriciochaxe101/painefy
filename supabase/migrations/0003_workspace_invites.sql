-- ============================================================================
-- Migration 0003: Convites por e-mail e incremento atômico de comandos
-- ============================================================================

create table if not exists public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  role text not null default 'moderator' check (role in ('admin', 'moderator', 'member')),
  invited_by uuid references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique (workspace_id, email)
);

create index if not exists idx_workspace_invites_email
  on public.workspace_invites (lower(email))
  where status = 'pending';

alter table public.workspace_invites enable row level security;

create policy "workspace_invites_select_admin_or_recipient"
  on public.workspace_invites for select
  using (
    public.is_workspace_admin(workspace_id)
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

create policy "workspace_invites_insert_admin"
  on public.workspace_invites for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "workspace_invites_update_admin_or_recipient"
  on public.workspace_invites for update
  using (
    public.is_workspace_admin(workspace_id)
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

create policy "workspace_invites_delete_admin"
  on public.workspace_invites for delete
  using (public.is_workspace_admin(workspace_id));

-- Incremento atômico de uso de comandos automáticos
create or replace function public.increment_command_uses(cmd_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.commands
  set uses_count = uses_count + 1
  where id = cmd_id;
$$;
