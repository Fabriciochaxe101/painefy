-- ============================================================================
-- Migration 0028: Proteção de segredos em repouso (Hash SHA-256 + AES-256-GCM)
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Telegram webhook_secret: usado apenas para comparação -> Hash SHA-256
alter table public.community_secrets
  add column if not exists webhook_secret_hash text;

update public.community_secrets
set webhook_secret_hash = encode(digest(webhook_secret, 'sha256'), 'hex')
where webhook_secret is not null
  and webhook_secret_hash is null;

alter table public.community_secrets
  drop column if exists webhook_secret;

-- 2. Convites de workspace: token usado apenas para lookup/comparação -> Hash SHA-256
alter table public.workspace_invites
  add column if not exists token_hash text unique;

update public.workspace_invites
set token_hash = encode(digest(token, 'sha256'), 'hex')
where token is not null
  and token_hash is null;

drop index if exists public.idx_workspace_invites_token;
create index if not exists idx_workspace_invites_token_hash
  on public.workspace_invites (token_hash)
  where token_hash is not null and status = 'pending';

alter table public.workspace_invites
  drop column if exists token;

-- 3. Códigos de verificação LGPD: usados apenas para comparação -> Hash SHA-256
alter table public.data_requests
  add column if not exists verification_code_hash text;

update public.data_requests
set verification_code_hash = encode(digest(verification_code, 'sha256'), 'hex')
where verification_code is not null
  and verification_code_hash is null;

alter table public.data_requests
  drop column if exists verification_code;

-- 4. Segredo dos webhooks de saída: precisa ser recuperável para assinar entregas HMAC-SHA256 -> AES-256-GCM
-- Novos registros gravam apenas encrypted_secret + secret_prefix (secret fica NULL).
-- Registros legados com `secret` em texto puro devem ser migrados executando:
--   node scripts/migrate-webhook-secrets.mjs
alter table public.webhook_endpoints
  add column if not exists encrypted_secret text,
  add column if not exists secret_prefix text;

alter table public.webhook_endpoints
  alter column secret drop not null;
