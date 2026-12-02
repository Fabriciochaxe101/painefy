-- ============================================================================
-- Migration 0029: LGPD HMAC/TTL/Tentativas, prefixo de webhooks e auditoria RLS
-- ============================================================================

-- 1. Auditoria de RLS no banco (executável exclusivamente por service_role)
create or replace function public.rls_audit()
returns table (
  kind text,
  table_name text,
  policy_name text,
  details text
)
language sql
security definer
set search_path = public, pg_catalog
as $$
  select
    'rls_disabled'::text as kind,
    c.relname::text as table_name,
    null::text as policy_name,
    'Tabela do schema public sem ENABLE ROW LEVEL SECURITY'::text as details
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p')
    and not c.relrowsecurity

  union all

  select
    'permissive_policy'::text as kind,
    p.tablename::text as table_name,
    p.policyname::text as policy_name,
    ('Política permissiva (' || p.cmd || ') para papéis: ' || array_to_string(p.roles, ', '))::text as details
  from pg_policies p
  where p.schemaname = 'public'
    and (
      regexp_replace(coalesce(p.qual, ''), '\s+', '', 'g') in ('true', '(true)')
      or regexp_replace(coalesce(p.with_check, ''), '\s+', '', 'g') in ('true', '(true)')
    )
    and not (p.roles <@ array['service_role']::name[]);
$$;

revoke all on function public.rls_audit() from public;
revoke all on function public.rls_audit() from anon;
revoke all on function public.rls_audit() from authenticated;
grant execute on function public.rls_audit() to service_role;

-- 2. Verificação LGPD: validade de 15 min, máximo 5 tentativas e invalidação dos códigos pendentes legados
alter table public.data_requests
  add column if not exists verification_expires_at timestamptz,
  add column if not exists verification_attempts integer not null default 0 check (verification_attempts >= 0);

update public.data_requests
set verification_code_hash = null,
    verification_expires_at = null,
    verification_attempts = 0
where status = 'pending_verification'
  and verification_code_hash is not null;

-- 3. Limpa qualquer pedaço parcial armazenado em webhook_endpoints.secret_prefix
update public.webhook_endpoints
set secret_prefix = null
where secret_prefix is not null;
