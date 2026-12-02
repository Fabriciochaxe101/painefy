-- ============================================================================
-- Migration 0011 (Fase 6): Servidor MCP, Aprovações Pendentes e Auditoria
-- ============================================================================

alter table public.api_keys
  add column if not exists trusted boolean not null default false;

create table if not exists public.pending_actions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  api_key_id uuid references public.api_keys(id) on delete set null,
  tool_name text not null,
  params jsonb not null default '{}'::jsonb,
  summary text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  execution_result jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_pending_actions_workspace_status
  on public.pending_actions (workspace_id, status, created_at desc);

alter table public.pending_actions enable row level security;

create policy "pending_actions_select_moderator"
  on public.pending_actions for select
  using (public.is_workspace_moderator(workspace_id));

create policy "pending_actions_update_moderator"
  on public.pending_actions for update
  using (public.is_workspace_moderator(workspace_id))
  with check (public.is_workspace_moderator(workspace_id));

create table if not exists public.mcp_audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  api_key_id uuid references public.api_keys(id) on delete set null,
  tool_name text not null,
  params jsonb not null default '{}'::jsonb,
  status text not null check (status in ('success', 'pending_approval', 'error')),
  result_summary text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_mcp_audit_logs_workspace_created
  on public.mcp_audit_logs (workspace_id, created_at desc);

alter table public.mcp_audit_logs enable row level security;

create policy "mcp_audit_logs_select_admin"
  on public.mcp_audit_logs for select
  using (public.is_workspace_admin(workspace_id));
