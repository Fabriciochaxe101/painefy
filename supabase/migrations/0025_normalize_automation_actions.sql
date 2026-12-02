-- ============================================================================
-- Migration 0025: Normaliza nomes legados de ações em public.automations
-- mute_user -> mute | send_webhook -> call_webhook
-- ============================================================================

update public.automations a
set
  actions = (
    select jsonb_agg(
      case
        when elem->>'type' = 'mute_user'
          then jsonb_set(elem, '{type}', '"mute"'::jsonb)
        when elem->>'type' = 'send_webhook'
          then jsonb_set(elem, '{type}', '"call_webhook"'::jsonb)
        else elem
      end
    )
    from jsonb_array_elements(a.actions) as elem
  ),
  updated_at = now()
where exists (
  select 1
  from jsonb_array_elements(a.actions) as elem
  where elem->>'type' in ('mute_user', 'send_webhook')
);
