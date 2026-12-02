-- ============================================================================
-- Migration 0002: Row Level Security (RLS) por workspace
-- ============================================================================

-- Habilita RLS em todas as tabelas
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.communities enable row level security;
alter table public.community_secrets enable row level security;
alter table public.channels enable row level security;
alter table public.people enable row level security;
alter table public.identities enable row level security;
alter table public.messages enable row level security;
alter table public.outbox enable row level security;
alter table public.commands enable row level security;

-- ============================================================================
-- Funções auxiliares SECURITY DEFINER (evitam recursão infinita em políticas)
-- ============================================================================

create or replace function public.is_workspace_member(ws_id uuid)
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
  );
$$;

create or replace function public.is_workspace_moderator(ws_id uuid)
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
      and wm.role in ('owner', 'admin', 'moderator')
  );
$$;

create or replace function public.is_workspace_admin(ws_id uuid)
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
      and wm.role in ('owner', 'admin')
  );
$$;

create or replace function public.workspace_id_for_community(comm_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select c.workspace_id
  from public.communities c
  where c.id = comm_id
  limit 1;
$$;

-- ============================================================================
-- Políticas: workspaces
-- ============================================================================

create policy "workspaces_select_member_or_owner"
  on public.workspaces for select
  using (owner_id = auth.uid() or public.is_workspace_member(id));

create policy "workspaces_insert_authenticated"
  on public.workspaces for insert
  to authenticated
  with check (owner_id = auth.uid());

create policy "workspaces_update_admin"
  on public.workspaces for update
  using (public.is_workspace_admin(id))
  with check (public.is_workspace_admin(id));

create policy "workspaces_delete_owner"
  on public.workspaces for delete
  using (owner_id = auth.uid());

-- ============================================================================
-- Políticas: workspace_members
-- ============================================================================

create policy "workspace_members_select_member"
  on public.workspace_members for select
  using (public.is_workspace_member(workspace_id));

create policy "workspace_members_insert_admin"
  on public.workspace_members for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "workspace_members_update_admin"
  on public.workspace_members for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create policy "workspace_members_delete_admin_or_self"
  on public.workspace_members for delete
  using (public.is_workspace_admin(workspace_id) or user_id = auth.uid());

-- ============================================================================
-- Políticas: communities
-- ============================================================================

create policy "communities_select_member"
  on public.communities for select
  using (public.is_workspace_member(workspace_id));

create policy "communities_insert_admin"
  on public.communities for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "communities_update_admin"
  on public.communities for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create policy "communities_delete_admin"
  on public.communities for delete
  using (public.is_workspace_admin(workspace_id));

-- ============================================================================
-- Políticas: community_secrets
-- Nenhuma política liberada para anon/authenticated: acesso apenas via service_role.
-- ============================================================================

-- ============================================================================
-- Políticas: channels
-- ============================================================================

create policy "channels_select_member"
  on public.channels for select
  using (public.is_workspace_member(public.workspace_id_for_community(community_id)));

create policy "channels_insert_admin"
  on public.channels for insert
  to authenticated
  with check (public.is_workspace_admin(public.workspace_id_for_community(community_id)));

create policy "channels_update_admin"
  on public.channels for update
  using (public.is_workspace_admin(public.workspace_id_for_community(community_id)))
  with check (public.is_workspace_admin(public.workspace_id_for_community(community_id)));

create policy "channels_delete_admin"
  on public.channels for delete
  using (public.is_workspace_admin(public.workspace_id_for_community(community_id)));

-- ============================================================================
-- Políticas: people
-- ============================================================================

create policy "people_select_member"
  on public.people for select
  using (public.is_workspace_member(workspace_id));

create policy "people_insert_moderator"
  on public.people for insert
  to authenticated
  with check (public.is_workspace_moderator(workspace_id));

create policy "people_update_moderator"
  on public.people for update
  using (public.is_workspace_moderator(workspace_id))
  with check (public.is_workspace_moderator(workspace_id));

create policy "people_delete_admin"
  on public.people for delete
  using (public.is_workspace_admin(workspace_id));

-- ============================================================================
-- Políticas: identities
-- ============================================================================

create policy "identities_select_member"
  on public.identities for select
  using (public.is_workspace_member(public.workspace_id_for_community(community_id)));

create policy "identities_insert_moderator"
  on public.identities for insert
  to authenticated
  with check (public.is_workspace_moderator(public.workspace_id_for_community(community_id)));

create policy "identities_update_moderator"
  on public.identities for update
  using (public.is_workspace_moderator(public.workspace_id_for_community(community_id)))
  with check (public.is_workspace_moderator(public.workspace_id_for_community(community_id)));

create policy "identities_delete_admin"
  on public.identities for delete
  using (public.is_workspace_admin(public.workspace_id_for_community(community_id)));

-- ============================================================================
-- Políticas: messages
-- ============================================================================

create policy "messages_select_member"
  on public.messages for select
  using (public.is_workspace_member(public.workspace_id_for_community(community_id)));

create policy "messages_insert_moderator"
  on public.messages for insert
  to authenticated
  with check (public.is_workspace_moderator(public.workspace_id_for_community(community_id)));

create policy "messages_update_moderator"
  on public.messages for update
  using (public.is_workspace_moderator(public.workspace_id_for_community(community_id)))
  with check (public.is_workspace_moderator(public.workspace_id_for_community(community_id)));

-- ============================================================================
-- Políticas: outbox
-- ============================================================================

create policy "outbox_select_member"
  on public.outbox for select
  using (public.is_workspace_member(public.workspace_id_for_community(community_id)));

create policy "outbox_insert_moderator"
  on public.outbox for insert
  to authenticated
  with check (
    public.is_workspace_moderator(public.workspace_id_for_community(community_id))
    and (created_by is null or created_by = auth.uid())
  );

create policy "outbox_update_admin"
  on public.outbox for update
  using (public.is_workspace_admin(public.workspace_id_for_community(community_id)))
  with check (public.is_workspace_admin(public.workspace_id_for_community(community_id)));

-- ============================================================================
-- Políticas: commands
-- ============================================================================

create policy "commands_select_member"
  on public.commands for select
  using (public.is_workspace_member(public.workspace_id_for_community(community_id)));

create policy "commands_insert_moderator"
  on public.commands for insert
  to authenticated
  with check (public.is_workspace_moderator(public.workspace_id_for_community(community_id)));

create policy "commands_update_moderator"
  on public.commands for update
  using (public.is_workspace_moderator(public.workspace_id_for_community(community_id)))
  with check (public.is_workspace_moderator(public.workspace_id_for_community(community_id)));

create policy "commands_delete_moderator"
  on public.commands for delete
  using (public.is_workspace_moderator(public.workspace_id_for_community(community_id)));
