# Painefy — Painel de Gestão de Comunidades

Painel unificado para criadores e streamers brasileiros gerenciarem **Discord** e **Telegram** em um só lugar: visualizar mensagens em tempo real, responder, moderar membros, gerenciar tickets, configurar automações e usar IA/MCP utilizando exclusivamente **bots oficiais**.

> Configurações gerais do produto estão centralizadas em `APP_CONFIG` no arquivo [`lib/config.ts`](lib/config.ts).

---

## Stack

- **Frontend / API / Webhooks (Vercel):** Next.js (App Router), TypeScript, Tailwind CSS, Zod, Lucide Icons
- **Banco, Auth e Realtime:** Supabase (PostgreSQL, Auth, Realtime, RLS)
- **Telegram:** `grammY` via webhook em `/api/telegram/[communityId]`
- **Discord Worker (Railway / Fly.io):** Serviço Node.js separado com `discord.js` em `/worker`

---

## 1. Configurar o Supabase

1. Crie um projeto no [Supabase](https://supabase.com).
2. Execute as migrations em ordem no **SQL Editor** (ou via Supabase CLI):
   - `supabase/migrations/0001_initial_schema.sql`
   - `supabase/migrations/0002_rls_policies.sql`
   - `supabase/migrations/0003_workspace_invites.sql`
   - `supabase/migrations/0004_user_identities.sql`
   - `supabase/migrations/0005_inbox_reads.sql`
   - `supabase/migrations/0006_events_and_webhooks.sql`
   - `supabase/migrations/0007_api_keys.sql`
   - `supabase/migrations/0008_pix_access.sql`
   - `supabase/migrations/0009_automations_and_tickets.sql`
   - `supabase/migrations/0010_ai_anthropic.sql` (tabelas base de configurações/consumo de IA, posteriormente migradas para BYOK multi-provedor)
   - `supabase/migrations/0011_mcp_and_approvals.sql`
   - `supabase/migrations/0012_onboarding_completed.sql`
   - `supabase/migrations/0013_bloco1_telegram_discord_gaps.sql` (inclui bucket privado `community-media` no Storage para mídias do Telegram)
   - `supabase/migrations/0014_bloco2_health_notifications.sql`
   - `supabase/migrations/0015_bloco3_rbac_invites_audit.sql`
   - `supabase/migrations/0016_bloco4_search_retention_lgpd.sql`
   - `supabase/migrations/0017_bloco6_saas_billing.sql`
   - `supabase/migrations/0018_bloco7_super_admin_errors.sql`
   - `supabase/migrations/0019_parte_a_outbox_atomic_lifecycle.sql`
   - `supabase/migrations/0020_parte_b_telegram_storage_threads_ratelimit.sql`
   - `supabase/migrations/0021_remove_saas_trial.sql`
   - *(Opcional após validar sem tabelas Pix)* `supabase/migrations/0022_drop_pix_sales_tables.sql`
   - `supabase/migrations/0023_server_builder.sql`
   - `supabase/migrations/0024_server_builder_telegram_and_ai.sql`
   - `supabase/migrations/0025_normalize_automation_actions.sql`
   - `supabase/migrations/0026_flows_engine.sql`
   - `supabase/migrations/0027_byok_ai_neutralize_flows.sql`
   - `supabase/migrations/0028_secrets_at_rest.sql`
   - `supabase/migrations/0029_lgpd_hmac_and_webhook_prefix.sql`
   - `supabase/migrations/0030_drop_legacy_webhook_secret.sql` *(somente após rodar `scripts/migrate-webhook-secrets.mjs`, veja ordem obrigatória na Seção 7)*
3. Em **Authentication → Providers**:
   - Mantenha **Email** habilitado.
   - Habilite **Discord** e informe o `Client ID` e `Client Secret` do Discord Developer Portal.
   - Adicione a URL de callback em **Redirect URLs**:
     - Local: `http://localhost:3000/auth/callback`
     - Produção: `https://seu-dominio.vercel.app/auth/callback`

---

## 2. Criar o App e Bot no Discord Developer Portal

1. Acesse o [Discord Developer Portal](https://discord.com/developers/applications) e clique em **New Application**.
2. Em **OAuth2 → Redirects**, adicione:
   - Callback do Supabase Auth: `https://<seu-projeto>.supabase.co/auth/v1/callback`
   - **IMPORTANTE — Callback de convite do bot (`/api/discord/callback`):** cadastre **um por ambiente** nos Redirects do Discord Developer Portal:
     - Local: `http://localhost:3000/api/discord/callback`
     - Produção: `https://seu-dominio.vercel.app/api/discord/callback`
3. Copie o **Client ID** e o **Client Secret** para `.env.local` (`DISCORD_CLIENT_ID` e `DISCORD_CLIENT_SECRET`).
4. Vá na aba **Bot**:
   - Clique em **Reset Token** e salve com segurança (`DISCORD_BOT_TOKEN`, apenas no servidor e no `/worker`).
   - Em **Privileged Gateway Intents**, ative **obrigatoriamente**:
     - **Message Content Intent** (necessário para ler o texto das mensagens)
     - **Server Members Intent** (necessário para moderação e perfil dos membros)
5. O painel gera automaticamente o link oficial de convite em `/onboarding` com as permissões necessárias (`View Channels`, `Send Messages`, `Read Message History`, `Manage Messages`, `Kick Members`, `Ban Members`, `Moderate Members`, `Manage Roles`).

---

## 3. Criar os Bots no Telegram (BotFather)

### Bot da comunidade (para grupos/canais dos clientes)
1. Abra o [@BotFather](https://t.me/BotFather) no Telegram.
2. Envie `/newbot`, escolha um nome e um username terminado em `bot`.
3. Copie o token gerado e cole no painel em `/onboarding` (o sistema valida com `getMe`, criptografa o token no banco em `community_secrets` e registra o webhook `/api/telegram/[communityId]` com `secret_token` automaticamente).
4. Para o bot ler todas as mensagens de grupos, envie `/setprivacy` ao `@BotFather` e selecione **Disable**. Em seguida, promova o bot a administrador no grupo para permitir apagar mensagens e moderar membros.

### Bot de Login da Plataforma (Telegram Login Widget)
1. Crie um **bot separado** no `@BotFather` exclusivo para o login dos usuários no painel (não misture com os bots de comunidades dos clientes).
2. Envie `/setdomain` ao `@BotFather`, selecione o bot de login e informe o domínio **HTTPS** exato do site (ex.: `seu-painel.vercel.app`).
3. Preencha `TELEGRAM_LOGIN_BOT_TOKEN` (apenas no servidor) e `NEXT_PUBLIC_TELEGRAM_LOGIN_BOT_USERNAME` (sem `@`) nas variáveis de ambiente.
4. **Aviso importante:** o Telegram Login Widget **NÃO funciona em `localhost`** nem em URLs HTTP. Para testar localmente, use um túnel HTTPS (como `ngrok`) configurado com `/setdomain` no `@BotFather`, ou teste diretamente no deploy da Vercel.

---

## 4. Variáveis de Ambiente

Copie `.env.example` para `.env.local` na raiz e `worker/.env.example` para `worker/.env`:

```bash
cp .env.example .env.local
cp worker/.env.example worker/.env
```

Principais variáveis da raiz:
- `NEXT_PUBLIC_APP_URL` — URL pública do painel (ex.: `https://seu-painel.vercel.app`)
- `NEXT_PUBLIC_SUPABASE_URL` — URL do projeto Supabase
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Chave pública `anon`
- `SUPABASE_SERVICE_ROLE_KEY` — Chave privada `service_role` (apenas servidor)
- `BOT_TOKENS_ENCRYPTION_KEY` — Chave de 32 bytes em hex (`openssl rand -hex 32`)
- `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` / `DISCORD_BOT_TOKEN`
- `TELEGRAM_LOGIN_BOT_TOKEN` / `NEXT_PUBLIC_TELEGRAM_LOGIN_BOT_USERNAME`
- `CRON_SECRET` — Token opcional para proteger `POST /api/cron/telegram-outbox`

Principais variáveis do `/worker`:
- `DISCORD_BOT_TOKEN`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `BOT_TOKENS_ENCRYPTION_KEY` — Opcional (mesma chave do painel) para o worker processar a fila `outbox` do Telegram diretamente (ou use `APP_BASE_URL` + `CRON_SECRET`)

---

## 5. Requisitos de Node e Rodar Localmente

- **Node.js mínimo exigido:** `>= 22.18.0` (definido em `engines.node` no `package.json` e no `worker/package.json`, além dos arquivos `.nvmrc` e `.node-version`, necessário para executar TypeScript diretamente nos testes `node --test tests/*.test.ts` e nos scripts de rotação/migração).
- **Lembrete de deploy:** configure explicitamente a versão do Node (`22.x` ou `>= 22.18.0`) nas configurações de projeto da **Vercel** e do **Railway / Fly.io** antes de subir em produção.

Terminal 1 (Painel Next.js):
```bash
npm install
npm run dev
```

Terminal 2 (Worker do Discord):
```bash
cd worker
npm install
npm run dev
```

Acesse `http://localhost:3000`.

---

## 6. Deploy (Vercel + Railway / Fly) e URLs Legais (Discord & Telegram)

- **Painel e Webhooks (Vercel):** faça deploy da raiz na **Vercel** com as variáveis do `.env.example` (nunca exponha segredos com `NEXT_PUBLIC_`). Defina `NEXT_PUBLIC_APP_URL` com `https://seu-dominio.com`.
- **Worker Discord & Filas (Railway / Fly.io):** faça deploy da pasta `/worker` como serviço contínuo (`npm install && npm run build && npm start`). Configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DISCORD_BOT_TOKEN` e, opcionalmente, `BOT_TOKENS_ENCRYPTION_KEY`, `RESEND_API_KEY` e `SENTRY_DSN`.
- **URLs oficiais para Discord Developer Portal & BotFather:**
  - **Terms of Service URL (Discord):** `https://seu-dominio.com/termos`
  - **Privacy Policy URL (Discord):** `https://seu-dominio.com/privacidade`
  - **Portal do Titular LGPD:** `https://seu-dominio.com/privacidade/solicitacoes`
  - **BotFather (`/setdescription` e `/setabouttext`):** inclua o link `https://seu-dominio.com/privacidade` e `https://seu-dominio.com/termos`.

---

## 7. Backups e Restauração (Checklist de Produção)

1. **Estratégia recomendada:** habilite **Point-in-Time Recovery (PITR)** no projeto Supabase (ou agende dump diário criptografado com `pg_dump --format=custom --no-owner "$SUPABASE_DB_URL"`).
2. **Versionamento:** todas as alterações de banco seguem ordenação sequencial em `supabase/migrations/0001_*.sql` até `0030_*.sql`.
3. **Verificação automática de RLS (`scripts/verify-rls.mjs`):**
   - `npm run test:rls` executa a auditoria estática + auditoria de catálogo (`public.rls_audit()`) + teste **ao vivo** (cria 2 usuários e 2 workspaces isolados num projeto Supabase de **DESENVOLVIMENTO**, verifica controle positivo do dono A, tentativas de leitura e escrita `INSERT`/`UPDATE`/`DELETE` de B e integridade via `service_role`, buckets privados `community-media`/`message-media`, chamadas cruzadas em `/api/*` e remove toda a massa de teste no `finally`).
   - Variáveis exigidas pelo modo ao vivo:
     - `ALLOW_LIVE_RLS_TEST=1` (trava obrigatória contra execução em produção; além disso o script recusa rodar se a URL coincidir com `PRODUCTION_SUPABASE_URL` ou se o hostname / `SUPABASE_PROJECT_NAME` contiver `"prod"`)
     - `NEXT_PUBLIC_SUPABASE_URL` (ou `SUPABASE_URL`)
     - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
     - `SUPABASE_SERVICE_ROLE_KEY`
     - Opcional: `APP_BASE_URL`, `PRODUCTION_SUPABASE_URL`, `SUPABASE_PROJECT_NAME`. Se faltar variável obrigatória, o script falha (`exit 1`).
   - Para rodar offline apenas a checagem das migrations SQL, use `npm run test:rls:static` (`node scripts/verify-rls.mjs --static-only`).
4. **Checklist de restauração (teste trimestral):**
   - Criar projeto/branch de homologação no Supabase.
   - Restaurar o snapshot PITR ou `pg_restore` mais recente.
   - Aplicar eventuais migrations pendentes e conferir RLS (`npm run test:rls`).
   - Validar `/api/status`, descriptografia com `BOT_TOKENS_ENCRYPTION_KEY` e buckets privados `community-media` e `message-media`.

### Publicação Legal (`lib/legal-config.ts` e `prebuild`)
- O script `scripts/check-legal-placeholders.mjs` (executado em `prebuild`) bloqueia o build de produção (`VERCEL_ENV=production` ou `CI=true` + `NODE_ENV=production`) se ainda existir `{{...}}` em `lib/legal-config.ts`.
- Ao publicar ou alterar qualquer documento jurídico, atualize `termsEffectiveDate`, `privacyEffectiveDate` e `cookiesEffectiveDate` para a data real de vigência e **incremente** a versão correspondente (`termsVersion`, `privacyVersion`, `cookiesVersion`) para acionar o re-aceite no `TermsAcceptanceGate`.

### Rotação de Segredos (`BOT_TOKENS_ENCRYPTION_KEY`, `CRON_SECRET` e Webhook Telegram)
- **`BOT_TOKENS_ENCRYPTION_KEY`** (cobre o registro único `lib/security/encrypted-columns.ts`: `community_secrets`, `ai_connections`, `flow_sessions`, `workspace_flow_settings` e `webhook_endpoints`):
  1. **Antes da rotação**, certifique-se de rodar o job de purga/retenção (`flow_sessions`) para minimizar dados temporários cifrados (a rotação não altera timestamps de expiração/retenção).
  2. Configure `BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS=<chave-antiga>`, `BOT_TOKENS_ENCRYPTION_KEY=<chave-nova>` e `BOT_TOKENS_KEY_VERSION=v2` nos ambientes durante a transição.
  3. Faça um ensaio sem gravar com `node scripts/rotate-encryption-key.mjs --dry-run`.
  4. Execute `node scripts/rotate-encryption-key.mjs` (o script pagina em lotes de 500 linhas e, ao final, verifica todas as linhas tentando descriptografar **somente** com a chave nova).
  5. **Somente depois** que a verificação final passar 100%, remova `BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS`.
- **Ordem obrigatória de implantação das migrations `0028` → `0030` (segredos em repouso):**
  1. Faça **backup** completo do banco antes de qualquer alteração.
  2. Aplique `supabase/migrations/0028_secrets_at_rest.sql` e faça **deploy imediato** do código novo (preferencialmente sem tráfego real / em janela de manutenção).
  3. Execute `node scripts/migrate-webhook-secrets.mjs --dry-run` e, em seguida, `node scripts/migrate-webhook-secrets.mjs` para cifrar os segredos legados de `webhook_endpoints`.
  4. Aplique `supabase/migrations/0029_lgpd_hmac_and_webhook_prefix.sql`.
  5. **Somente após** confirmar tudo migrado, aplique `supabase/migrations/0030_drop_legacy_webhook_secret.sql` (ela aborta automaticamente se ainda existir qualquer linha com `webhook_endpoints.secret` não nulo).
- **`CRON_SECRET`**: atualize simultaneamente nas variáveis da Vercel (painel) e do `/worker` (Railway/Fly).
- **`webhook_secret_hash` do Telegram**: use o botão **Atualizar webhook** em Comunidades ou **Atualizar webhooks Telegram (lote)** em `/admin` (`POST /api/admin/telegram/refresh-webhooks`).

---

## 8. API Pública, Assinatura SaaS, IA e Servidor MCP

- **Documentação OpenAPI / API v1 / Central de Ajuda:** `/docs` e `/api/v1/openapi.json` (autenticados com `Authorization: Bearer pk_live_...`).
- **Assinatura SaaS do Painefy (Asaas):** gerencie plano atual (Grátis, Criador ou Pro), faturas e cancelamento em `/painel/configuracoes/plano` (webhook `/api/billing/webhooks/asaas`). Os limites pagos são liberados após confirmação do pagamento.
- **Equipe, Auditoria, Privacidade e 2FA:** acesse `/painel/configuracoes/equipe`, `/painel/configuracoes/auditoria`, `/painel/configuracoes/privacidade` e `/painel/configuracoes/seguranca`.
- **Super Admin interno:** adicione o `user_id` na tabela `app_admins` no Supabase e acesse `/admin`.
