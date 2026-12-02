-- ============================================================================
-- Migration 0036: Cópia cifrada opcional em api_keys para permitir copiar
-- chaves ativas posteriormente sem exibi-las em texto na interface.
-- ============================================================================

alter table public.api_keys
  add column if not exists encrypted_key text,
  add column if not exists updated_at timestamptz not null default now();
