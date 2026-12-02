-- ============================================================================
-- Migration 0026: Motor de Fluxos de Conversa em Etapas (Etapa 1)
-- ============================================================================

-- 1. Definições de fluxos por workspace (opcionalmente vinculados a 1 comunidade)
create table if not exists public.flows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  community_id uuid references public.communities(id) on delete set null,
  nome text not null check (char_length(trim(nome)) between 2 and 120),
  descricao text not null default '',
  status text not null default 'rascunho' check (status in ('rascunho', 'ativo', 'pausado')),
  gatilho jsonb not null default '{}'::jsonb,
  passos jsonb not null default '[]'::jsonb,
  config jsonb not null default '{}'::jsonb,
  versao integer not null default 1 check (versao >= 1),
  criado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_flows_workspace_status
  on public.flows (workspace_id, status, updated_at desc);

create index if not exists idx_flows_community_status
  on public.flows (community_id, status)
  where community_id is not null;

alter table public.flows enable row level security;

create policy "flows_select_member"
  on public.flows for select
  using (public.is_workspace_member(workspace_id));

create policy "flows_insert_admin"
  on public.flows for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "flows_update_admin"
  on public.flows for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

create policy "flows_delete_admin"
  on public.flows for delete
  using (public.is_workspace_admin(workspace_id));

-- 2. Versões imutáveis publicadas (sessões seguem a versão em que começaram)
create table if not exists public.flow_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  flow_id uuid not null references public.flows(id) on delete cascade,
  versao integer not null check (versao >= 1),
  definicao jsonb not null,
  criado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (flow_id, versao)
);

create index if not exists idx_flow_versions_flow_versao
  on public.flow_versions (flow_id, versao desc);

alter table public.flow_versions enable row level security;

create policy "flow_versions_select_member"
  on public.flow_versions for select
  using (public.is_workspace_member(workspace_id));

create policy "flow_versions_insert_admin"
  on public.flow_versions for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

-- 3. Sessões de conversa (PII somente em vars_cifradas AES-256-GCM com expiração curta)
create table if not exists public.flow_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  flow_id uuid not null references public.flows(id) on delete cascade,
  flow_versao integer not null check (flow_versao >= 1),
  community_id uuid not null references public.communities(id) on delete cascade,
  plataforma text not null check (plataforma in ('discord', 'telegram')),
  usuario_externo_id text not null,
  identity_id uuid references public.identities(id) on delete set null,
  estado text not null default 'ativa' check (
    estado in ('ativa', 'aguardando_evento', 'concluida', 'expirada', 'cancelada', 'falhou')
  ),
  passo_atual text not null,
  transicoes_count integer not null default 0 check (transicoes_count >= 0),
  tentativas_passo integer not null default 0 check (tentativas_passo >= 0),
  vars_cifradas text,
  aguardando_referencia text,
  locked_at timestamptz,
  lock_token text,
  expira_em timestamptz not null,
  vars_expira_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  concluido_em timestamptz
);

-- Garante no máximo 1 sessão em aberto por usuário por comunidade
create unique index if not exists idx_flow_sessions_one_open_per_user
  on public.flow_sessions (community_id, usuario_externo_id)
  where estado in ('ativa', 'aguardando_evento');

create index if not exists idx_flow_sessions_workspace_flow_created
  on public.flow_sessions (workspace_id, flow_id, criado_em desc);

create index if not exists idx_flow_sessions_rate_limit
  on public.flow_sessions (workspace_id, flow_id, usuario_externo_id, criado_em desc);

create index if not exists idx_flow_sessions_expiration
  on public.flow_sessions (estado, expira_em)
  where estado in ('ativa', 'aguardando_evento');

create index if not exists idx_flow_sessions_vars_purge
  on public.flow_sessions (vars_expira_em)
  where vars_cifradas is not null;

alter table public.flow_sessions enable row level security;

create policy "flow_sessions_select_member"
  on public.flow_sessions for select
  using (public.is_workspace_member(workspace_id));

-- 4. Log técnico das transições SEM valores digitados pelo usuário (zero PII)
create table if not exists public.flow_session_log (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  session_id uuid not null references public.flow_sessions(id) on delete cascade,
  passo text not null,
  tipo text not null,
  status text not null check (
    status in ('ok', 'erro_validacao', 'executado', 'aguardando', 'expirado', 'cancelado', 'falhou')
  ),
  idempotency_key text,
  criado_em timestamptz not null default now()
);

create index if not exists idx_flow_session_log_session
  on public.flow_session_log (session_id, criado_em asc);

create index if not exists idx_flow_session_log_workspace_passo
  on public.flow_session_log (workspace_id, passo, status, criado_em desc);

-- Garante idempotência de efeitos colaterais e retomadas por (session_id, passo/chave)
create unique index if not exists idx_flow_session_log_idem
  on public.flow_session_log (session_id, passo, status)
  where status = 'executado';

create unique index if not exists idx_flow_session_log_event_idem
  on public.flow_session_log (session_id, idempotency_key)
  where idempotency_key is not null;

alter table public.flow_session_log enable row level security;

create policy "flow_session_log_select_member"
  on public.flow_session_log for select
  using (public.is_workspace_member(workspace_id));

-- 5. Registro de consentimento do aviso de privacidade antes da 1ª pergunta
create table if not exists public.flow_consents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  flow_id uuid not null references public.flows(id) on delete cascade,
  usuario_hash text not null,
  versao_aviso integer not null default 1,
  aceito_em timestamptz not null default now()
);

create index if not exists idx_flow_consents_lookup
  on public.flow_consents (workspace_id, flow_id, usuario_hash, versao_aviso);

alter table public.flow_consents enable row level security;

create policy "flow_consents_select_admin"
  on public.flow_consents for select
  using (public.is_workspace_admin(workspace_id));

-- 6. Configurações por workspace (/painel/configuracoes/fluxos)
create table if not exists public.workspace_flow_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  dominios_permitidos text[] not null default '{}',
  aviso_privacidade_padrao text not null default
    'Seus dados informados neste fluxo serão utilizados apenas para processar sua solicitação e apagados após a conclusão ou em até 24 horas.',
  encrypted_signing_secret text,
  secret_prefix text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.workspace_flow_settings enable row level security;

create policy "workspace_flow_settings_select_admin"
  on public.workspace_flow_settings for select
  using (public.is_workspace_admin(workspace_id));

create policy "workspace_flow_settings_insert_admin"
  on public.workspace_flow_settings for insert
  to authenticated
  with check (public.is_workspace_admin(workspace_id));

create policy "workspace_flow_settings_update_admin"
  on public.workspace_flow_settings for update
  using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));

-- 7. Atualiza CHECK de public.events para permitir flow.started, flow.completed e flow.expired
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.events'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%message.created%'
  loop
    execute format(
      'alter table public.events drop constraint if exists %I',
      c_name
    );
  end loop;
end $$;

alter table public.events
  add constraint events_type_check check (
    type in (
      'message.created',
      'message.updated',
      'message.deleted',
      'member.joined',
      'member.left',
      'member.updated',
      'command.used',
      'moderation.action',
      'automation.ran',
      'flow.started',
      'flow.completed',
      'flow.expired'
    )
  );
