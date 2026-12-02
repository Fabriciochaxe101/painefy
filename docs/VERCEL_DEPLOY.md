# Painefy — Guia de Deploy na Vercel (Aplicação Web)

Este guia cobre exclusivamente o deploy da aplicação **Next.js 15** na Vercel.
O **worker Multi-Bot Discord** (`worker/`) **não** roda nas funções serverless da Vercel — ele deve ser hospedado separadamente usando `worker/Dockerfile` (ex.: Railway, Fly.io ou VPS).

---

## 1. Variáveis de Ambiente na Vercel

Nunca copie valores reais do `.env.local` para o repositório. Cadastre cada chave diretamente em **Vercel → Project Settings → Environment Variables**.

### 1.1 Obrigatórias para iniciar o site
- `NEXT_PUBLIC_APP_URL` — URL HTTPS pública gerada pela Vercel após o primeiro deploy (ex.: `https://painefy-seu-usuario.vercel.app`, sem barra no final).
- `NEXT_PUBLIC_SUPABASE_URL` — URL do seu projeto Supabase (`https://<ref>.supabase.co`).
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — chave pública `anon` do Supabase.
- `SUPABASE_SERVICE_ROLE_KEY` — chave `service_role` do Supabase (usada apenas no servidor para webhooks, outbox, RBAC e leitura de `community_secrets`).
- `BOT_TOKENS_ENCRYPTION_KEY` — chave hex de 64 caracteres (32 bytes) para criptografar tokens de bots e chaves de IA BYOK. **Deve ser idêntica à configurada no host do Worker.**

### 1.2 Obrigatórias para integrações específicas
- **Discord (login OAuth + convite do bot oficial + API):**
  - `DISCORD_CLIENT_ID`
  - `DISCORD_CLIENT_SECRET`
  - `DISCORD_BOT_TOKEN`
- **Telegram (Login Widget + webhooks de comunidades):**
  - `TELEGRAM_LOGIN_BOT_TOKEN`
  - `NEXT_PUBLIC_TELEGRAM_LOGIN_BOT_USERNAME` (ex.: `Painefybot`, sem `@`)
  - `TELEGRAM_WEBHOOK_SECRET_SALT` (salt extra para assinar secrets de webhook Telegram)
- **Rotas internas / Cron / Worker <-> Painel:**
  - `CRON_SECRET` — segredo Bearer que protege `/api/cron/telegram-outbox`, `/api/internal/outbox/drain`, `/api/internal/flows/advance` e `/api/internal/ai/complete`.
- **E-mails transacionais (Resend — convites de workspace, alertas e recibos):**
  - `RESEND_API_KEY`
  - `RESEND_FROM_EMAIL` (ex.: `Painefy <noreply@seu-dominio.com>`)
- **Pagamentos (Beta Gratuito Controlado / SyncPay / Asaas):**
  - `BILLING_BETA_FREE_ONLY=true` — **mantenha `true` durante o beta gratuito** para bloquear assinaturas pagas com HTTP `503`.
  - Quando for liberar planos pagos via **SyncPay** (`SAAS_BILLING_PROVIDER=syncpay`):
    - `SYNCPAY_CLIENT_ID`
    - `SYNCPAY_CLIENT_SECRET`
    - `SYNCPAY_WEBHOOK_SECRET` (apontando para `https://SEU_DOMINIO/api/billing/webhooks/syncpay`)
  - Ou, se usar **Asaas** (`SAAS_BILLING_PROVIDER=asaas`):
    - `ASAAS_SAAS_API_KEY`
    - `ASAAS_SAAS_SANDBOX` (`true` em testes, `false` em produção)
    - `ASAAS_SAAS_WEBHOOK_TOKEN`

### 1.3 Opcionais
- `SENTRY_DSN`, `SENTRY_RELEASE` — monitoramento de erros em runtime.
- `BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS`, `BOT_TOKENS_KEY_VERSION` — rotação gradual da chave de criptografia sem downtime.
- `SUPABASE_URL`, `APP_BASE_URL` — fallbacks opcionais de URL interna caso diferem de `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_APP_URL`.
- `NEXT_PUBLIC_LEGAL_COMPANY_NAME`, `NEXT_PUBLIC_LEGAL_CNPJ`, `NEXT_PUBLIC_LEGAL_ADDRESS`, `NEXT_PUBLIC_LEGAL_CONTACT_EMAIL`, `NEXT_PUBLIC_LEGAL_DPO_EMAIL`, `NEXT_PUBLIC_LEGAL_JURISDICTION` — dados exibidos nas páginas legais (`/termos`, `/privacidade`, `/cookies`, `/contato`).

---

## 2. O que fica fora da Vercel (Exclusivo do Worker)

O diretório `worker/` roda em processo persistente separado (Docker). Configure no host do Worker (Railway / Fly.io / VPS):
- `SUPABASE_URL` (mesmo projeto da Vercel)
- `SUPABASE_SERVICE_ROLE_KEY`
- `BOT_TOKENS_ENCRYPTION_KEY` (**mesmo valor da Vercel**)
- `DISCORD_BOT_TOKEN`
- `APP_BASE_URL` (URL HTTPS da Vercel) e `CRON_SECRET` (mesmo valor da Vercel)
- Opcionais no Worker: `BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `SENTRY_DSN`, `SENTRY_RELEASE`.

---

## 3. Passo a Passo para Importar na Vercel

1. Acesse [https://vercel.com/new](https://vercel.com/new).
2. Conecte sua conta GitHub e selecione o repositório **`Fabriciochaxe101/painefy`**.
3. Mantenha **Root Directory** na raiz (`.`) e confirme **Framework Preset: Next.js**.
4. Cadastre as variáveis das seções **1.1** e **1.2** (inicialmente pode colocar `https://painefy.vercel.app` ou atualizar logo após o primeiro deploy) e mantenha `BILLING_BETA_FREE_ONLY=true`.
5. Clique em **Deploy** e aguarde o build finalizar.
6. Copie a URL HTTPS gerada pela Vercel (ex.: `https://painefy-xxxx.vercel.app`).
7. Atualize **`NEXT_PUBLIC_APP_URL`** na Vercel com essa URL exata (sem barra no final).

---

## 4. Redirecionamentos OAuth e Webhooks após ter a URL HTTPS

1. **Supabase Auth (`Authentication → URL Configuration`):**
   - **Site URL:** `https://SUA-URL-VERCEL.vercel.app`
   - **Redirect URLs:** adicionar `https://SUA-URL-VERCEL.vercel.app/auth/callback`
2. **Discord Developer Portal (`OAuth2 → Redirects`):**
   - Manter a URL de callback do Supabase Auth (`https://<seu-projeto>.supabase.co/auth/v1/callback`) se o login Discord passar pelo Supabase Auth, e adicionar `https://SUA-URL-VERCEL.vercel.app/api/discord/callback` caso use o fluxo de callback do app/bot.
3. Faça **Redeploy** na Vercel (para que `NEXT_PUBLIC_APP_URL` entre no bundle de build).
4. **Smoke test após publicação:**
   - Acesse `https://SUA-URL-VERCEL.vercel.app/api/status` (deve retornar `200`, `database: "online"`).
   - Acesse `/login` e `/precos`.
   - Teste login, criação/seleção de workspace, conexão do bot em `/painel/comunidades` e envio/recebimento no `/painel/inbox`.
