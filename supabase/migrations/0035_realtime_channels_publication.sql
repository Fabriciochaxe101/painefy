-- ============================================================================
-- Migration 0035: Publicar tabela public.channels no Supabase Realtime
-- ============================================================================
-- Permite que a Inbox receba automaticamente novos canais, grupos e tópicos
-- criados pelo worker Discord ou webhook Telegram sem exigir refresh (F5).

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'channels'
  ) then
    alter publication supabase_realtime add table public.channels;
  end if;
end $$;
