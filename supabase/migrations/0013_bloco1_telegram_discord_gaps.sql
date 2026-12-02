-- ============================================================================
-- Migration 0013 (Bloco 1): Lacunas Telegram & Discord
-- ============================================================================

-- 1. Metadados adicionais em communities (username do bot Telegram + avisos de saúde/permissões)
alter table public.communities
  add column if not exists bot_username text,
  add column if not exists health_issues jsonb not null default '[]'::jsonb;

-- 2. Suporte a tópicos/fóruns/threads em channels e messages
alter table public.channels
  add column if not exists parent_external_id text;

alter table public.messages
  add column if not exists thread_external_id text,
  add column if not exists edited_at timestamptz,
  add column if not exists embeds jsonb not null default '[]'::jsonb;

-- 3. Permitir 'unban' na tabela outbox
alter table public.outbox
  drop constraint if exists outbox_kind_check;

alter table public.outbox
  add constraint outbox_kind_check
  check (kind in ('send', 'delete', 'ban', 'unban', 'kick', 'mute', 'role_add', 'role_remove'));

-- 4. Bucket privado para mídias ingeridas (Telegram getFile -> Supabase Storage)
insert into storage.buckets (id, name, public, file_size_limit)
values ('community-media', 'community-media', false, 15728640)
on conflict (id) do nothing;
