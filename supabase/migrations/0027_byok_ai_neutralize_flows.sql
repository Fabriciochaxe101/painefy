-- ============================================================================
-- Migration 0027: Ajustes cirúrgicos IA BYOK (sem reescrever fluxos de usuários)
-- ============================================================================

-- 1. Registra erro resumido de validação/execução na conexão BYOK de IA
alter table public.ai_connections
  add column if not exists last_error text;

-- Normaliza key_prefix apenas quando seguir o formato "...XXXX" (4 chars após reticências);
-- nos demais formatos (ex.: "sk-ant-api03..."), define NULL para a interface exibir
-- "chave conectada" até o próximo teste.
update public.ai_connections
set key_prefix = case
  when key_prefix ~ '\.\.\.[^\s.]{4}$' then '••••' || right(key_prefix, 4)
  when key_prefix ~ '^••••[^\s.]{4}$' then key_prefix
  else null
end
where key_prefix is not null
  and key_prefix !~ '^••••[^\s.]{4}$';

-- Desativa conexões órfãs sem chave cifrada (ambiente nunca tem fallback no servidor)
update public.ai_connections
set enabled = false
where encrypted_api_key is null;

-- 2. AVISO SOBRE FLUXOS SALVOS (public.flows):
-- A tabela public.flows não possui coluna de origem/template_id para distinguir
-- fluxos criados livremente pelos usuários de fluxos originados por modelos prontos.
-- Para preservar a integridade dos dados criados por clientes, esta migration NÃO
-- reescreve nem altera registros existentes em public.flows. Caso haja fluxos
-- de demonstração criados antes desta atualização, revise-os manualmente no painel.
