# Painefy — Runbook de Go-Live, Beta Fechado, Backup e Recuperação

Este documento consolida os procedimentos operacionais antes de liberar acesso para clientes reais no Painefy.

## 1. Checklist de Variáveis Obrigatórias por Ambiente

### Painel Next.js (`.env.local` / Vercel Production)
- `NEXT_PUBLIC_APP_URL` — URL pública HTTPS do painel (ex.: `https://app.painefy.com.br`; obrigatório não usar `localhost` em produção para callbacks OAuth e webhooks do Telegram).
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` — chaves do projeto Supabase alvo.
- `BOT_TOKENS_ENCRYPTION_KEY` — exatamente 64 caracteres hex (32 bytes) **idêntica** entre o painel web e o worker.
- `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`.
- `TELEGRAM_LOGIN_BOT_TOKEN`, `NEXT_PUBLIC_TELEGRAM_LOGIN_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET_SALT`.
- `CRON_SECRET` — protege `/api/cron/telegram-outbox`, `/api/internal/outbox/drain`, `/api/internal/flows/advance` e `/api/internal/ai/complete`.
- `ASAAS_SAAS_API_KEY`, `ASAAS_SAAS_SANDBOX` (`false` apenas após validação completa em sandbox `true`), `ASAAS_SAAS_WEBHOOK_TOKEN`.
- `RESEND_API_KEY`, `RESEND_FROM_EMAIL`.
- `SENTRY_DSN`, `SENTRY_RELEASE` (recomendado para observabilidade em produção).

### Worker Multi-Bot (`worker/Dockerfile` / Railway / Fly.io)
- `SUPABASE_URL` (ou `NEXT_PUBLIC_SUPABASE_URL`), `SUPABASE_SERVICE_ROLE_KEY`.
- `BOT_TOKENS_ENCRYPTION_KEY` — **mesmo valor** do painel web.
- `DISCORD_BOT_TOKEN` (usado exclusivamente para comunidades no modo `official`).

## 2. Banco de Dados, Migrations e Rollback

1. **Snapshot pré-alteração:** antes de aplicar migrations em produção, confirme no painel do Supabase que o **Daily Backup / Point-in-Time Recovery (PITR)** está ativo e capture um snapshot manual.
2. **Migrations recentes:**
   - `0032_discord_permissions_and_tutorials.sql` — modo multi-bot (`discord_bot_mode`), `discord_permission_snapshots`, `tutorial_progress` e `worker_instance_locks`.
   - `0033_multi_bot_monitoring_and_tests.sql` — `bot_health_metrics`, `bot_monitoring_events`, `increment_bot_health_counter`, `release_worker_lease`.
   - `0034_telegram_distributed_dedup.sql` — tabela `telegram_processed_updates` (com RLS habilitado) para deduplicação distribuída entre instâncias de webhooks do Telegram. A rota `/api/telegram/[communityId]` possui fallback automático para cache local caso `0034` ainda não esteja aplicada.
3. **Validação RLS em Staging (nunca rodar contra produção):**
   ```bash
   ALLOW_LIVE_RLS_TEST=1 node scripts/verify-rls.mjs
   ```
4. **Rollback seguro de dados:** não rode `DROP TABLE` sem exportar dados; prefira reverter código na Vercel / worker (`git revert` + redeploy), desativar temporariamente o worker ou pausar o trigger/feature flag afetada enquanto restaura via PITR se necessário.

## 3. Protocolo de Backup, Recuperação e Incidentes

| Cenário | Detecção | Ação Imediata | Recuperação / Pós-Incidente |
| --- | --- | --- | --- |
| **Worker Multi-Bot offline** | `/api/status` retorna `worker.status = offline` (> 5 min) ou painel Monitoramento | Reiniciar serviço do worker; checar logs (`BOT_TOKENS_ENCRYPTION_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, conectividade Discord Gateway) | Verificar `worker_heartbeats` (`status = online`) e fila `outbox` pendente |
| **Token de bot próprio inválido/revogado** | `bot_health_metrics.connection_status = auth_error` / alerta em Monitoramento | Worker pausa somente aquele `botKey` em `ManagedDiscordBotPool` sem afetar outros clientes e sem fallback para bot oficial | Orientar cliente via Comunidades → Reconectar / Novo Token |
| **Conflito de webhook Telegram / Flood** | HTTP `409` no setup ou erro em `bot_monitoring_events` | Validar `getWebhookInfo` em `/api/communities/telegram`; checar `NEXT_PUBLIC_APP_URL` HTTPS e `TELEGRAM_WEBHOOK_SECRET_SALT` | Rodar `/api/admin/telegram/refresh-webhooks` após ajuste de URL |
| **Falha no webhook Asaas** | Pagamento confirmado no Asaas sem liberar plano | Conferir `ASAAS_SAAS_WEBHOOK_TOKEN`, logs de `/api/billing/webhooks/asaas` e `saas_invoices` | Reenviar evento no painel Asaas (idempotente por `external_payment_id`) |
| **Erro em massa no painel** | Alerta no Sentry / `system_error_logs` | Rollback instantâneo de deployment na Vercel para o deploy estável anterior | Investigar correlação e publicar correção validada em staging |

## 4. Plano de Beta Fechado (3 a 5 Clientes Piloto)

1. **Critérios de entrada de cada cliente piloto:**
   - 1 workspace dedicado por cliente, limite inicial monitorado (`free` ou `creator` validado primeiro em Sandbox Asaas).
   - Comunidade de teste ou comunidade não-crítica primeiro (Discord oficial/próprio e/ou grupo Telegram).
2. **Roteiro de validação presencial com os primeiros usuários:**
   - Login e criação de workspace.
   - Conectar bot próprio Discord -> validar permissões e gerar snapshot inicial -> testar Modo Pânico e restauração -> testar comando/inbox/fluxo com o bot próprio (confirmando ausência de uso do bot oficial quando `discord_bot_mode = 'custom'`).
   - Conectar grupo Telegram + tópicos -> testar entrada e resposta pelo Inbox.
   - Executar pelo menos 1 automação em modo **Simular** (`dry-run`) antes de ativar em **Real**.
3. **Coleta de feedback e métricas na primeira semana:**
   - Monitorar `bot_monitoring_events`, `system_error_logs` e `/api/status` diariamente.
   - Coletar fricções de UX dos tutoriais interativos (quais passos tiveram maior abandono em `tutorial_progress`).
   - Só avançar de Beta Fechado para Lançamento Público após: `ASAAS_SAAS_SANDBOX=false` validado com transação real de R\$ 1–5 / plano real + backup/PITR confirmado no Supabase + worker hospedado em container persistente + zero falhas críticas nos 5 pilotos.
