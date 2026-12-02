-- Adiciona metadados de categoria e ordenação para exibir canais agrupados por categoria no Inbox
alter table public.channels
  add column if not exists category_name text,
  add column if not exists position integer;
