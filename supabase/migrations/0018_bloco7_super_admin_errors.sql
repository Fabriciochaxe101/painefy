-- ============================================================================
-- Migration 0018 (Bloco 7): Super Admin (/admin), logs de erro e contatos
-- ============================================================================

-- 1. Papéis internos de super administrador (nunca usar e-mail fixo no código)
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'super_admin' check (role in ('super_admin', 'support_readonly')),
  created_at timestamptz not null default now()
);

alter table public.app_admins enable row level security;

create policy "app_admins_select_self"
  on public.app_admins for select
  using (user_id = auth.uid());

-- 2. Logs persistentes de erro (painel + worker)
create table if not exists public.system_error_logs (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('web', 'worker', 'webhook', 'billing', 'cron')),
  level text not null default 'error' check (level in ('warn', 'error', 'fatal')),
  workspace_id uuid references public.workspaces(id) on delete set null,
  community_id uuid references public.communities(id) on delete set null,
  message text not null,
  context jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_system_error_logs_created
  on public.system_error_logs (created_at desc);

alter table public.system_error_logs enable row level security;
-- Leitura e escrita exclusivas via service_role (/admin valida app_admins no servidor).

-- 3. Submissões públicas de contato e lista de espera
create table if not exists public.contact_submissions (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'contact' check (kind in ('contact', 'waitlist')),
  name text not null,
  email text not null,
  message text not null,
  created_at timestamptz not null default now()
);

alter table public.contact_submissions enable row level security;
-- Inserção via service_role na rota pública com rate limit.
