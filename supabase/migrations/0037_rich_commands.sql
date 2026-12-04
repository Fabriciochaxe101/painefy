-- 0037: Comandos ricos para Discord (embeds, botoes, ephemeral, cooldown, permissoes) e Telegram (HTML, inline keyboard, aliases)

ALTER TABLE public.commands
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS ephemeral BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS embed_config JSONB,
  ADD COLUMN IF NOT EXISTS components_config JSONB,
  ADD COLUMN IF NOT EXISTS cooldown_seconds INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS allowed_role_ids TEXT[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS allowed_channel_ids TEXT[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS aliases TEXT[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS allow_dm BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.commands.description IS 'Descricao exibida no menu de Slash Commands (Discord / Telegram)';
COMMENT ON COLUMN public.commands.ephemeral IS 'Quando true, responde de forma privada (ephemeral no Discord)';
COMMENT ON COLUMN public.commands.embed_config IS 'Configuracao opcional de embed rico (titulo, descricao, cor, campos, imagem, footer)';
COMMENT ON COLUMN public.commands.components_config IS 'Configuracao opcional de botoes interativos em grade (colunas, url, reply_text, role_id)';
COMMENT ON COLUMN public.commands.cooldown_seconds IS 'Cooldown por usuario em segundos (0 = sem cooldown)';
COMMENT ON COLUMN public.commands.allowed_role_ids IS 'Lista de IDs de cargos permitidos no Discord (vazio = todos)';
COMMENT ON COLUMN public.commands.allowed_channel_ids IS 'Lista de IDs externos de canais permitidos (vazio = todos)';
COMMENT ON COLUMN public.commands.aliases IS 'Gatilhos alternativos para o comando (ex: ["!cat", "/cat"])';
COMMENT ON COLUMN public.commands.allow_dm IS 'Se o comando pode ser usado no privado (DM)';
