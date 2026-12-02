-- ============================================================================
-- Migration 0012: Controle explícito de conclusão do onboarding
-- ============================================================================

alter table public.workspaces
  add column if not exists onboarding_completed_at timestamptz;

-- Backfill: workspaces que já possuem ao menos uma comunidade não precisam de onboarding
update public.workspaces w
set onboarding_completed_at = now()
where w.onboarding_completed_at is null
  and exists (
    select 1
    from public.communities c
    where c.workspace_id = w.id
  );
