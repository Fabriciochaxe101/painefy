-- ============================================================================
-- Migration 0022: Remover tabelas de vendas Pix e gateways dos clientes
-- DESTRUTIVA: fazer backup antes e aplicar somente depois de validar o app sem elas.
-- ============================================================================

-- 1. Policies associadas
drop policy if exists "subscriptions_update_admin" on public.subscriptions;
drop policy if exists "subscriptions_select_member" on public.subscriptions;
drop policy if exists "orders_select_admin" on public.orders;
drop policy if exists "plans_delete_admin" on public.plans;
drop policy if exists "plans_update_admin" on public.plans;
drop policy if exists "plans_insert_admin" on public.plans;
drop policy if exists "plans_select_member" on public.plans;

-- 2. Índices associados
drop index if exists public.idx_subscriptions_active_expiry;
drop index if exists public.idx_subscriptions_workspace_status;
drop index if exists public.idx_orders_workspace_created;
drop index if exists public.idx_plans_workspace;

-- 3. Tabelas na ordem correta de dependências (filhas -> pais)
drop table if exists public.subscriptions;
drop table if exists public.orders;
drop table if exists public.payment_providers;
drop table if exists public.plans;
