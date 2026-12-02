-- ============================================================================
-- Migration 0030: Remove coluna legada webhook_endpoints.secret (texto puro)
-- Pré-requisitos obrigatórios antes de aplicar:
--   1) 0028_secrets_at_rest.sql aplicada e código novo em produção
--   2) scripts/migrate-webhook-secrets.mjs executado até zerar `secret IS NOT NULL`
--   3) 0029_lgpd_hmac_and_webhook_prefix.sql aplicada
-- ============================================================================

do $$
declare
  remaining_count integer;
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'webhook_endpoints'
      and column_name = 'secret'
  ) then
    select count(*) into remaining_count
    from public.webhook_endpoints
    where secret is not null;

    if remaining_count > 0 then
      raise exception 'ABORTANDO 0030: ainda existem % linha(s) em public.webhook_endpoints com secret em texto puro. Execute scripts/migrate-webhook-secrets.mjs antes de aplicar a 0030.', remaining_count;
    end if;
  end if;
end $$;

alter table public.webhook_endpoints
  drop column if exists secret;
