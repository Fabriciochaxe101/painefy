# Painefy — Cloudflare Workers + Queues (Fase 2)

Serviço Cloudflare independente para processamento assíncrono desacoplado de **webhooks de saída** e **background jobs compatíveis**, preservando o Discord Gateway no Worker Node.js persistente e o Supabase como fonte de verdade durável.

## Arquitetura

- **Produtor HTTP (`POST /v1/enqueue`, `POST /v1/enqueue/batch`):** autenticado via HMAC-SHA256 + timestamp (`±300s`) + nonce anti-replay (`X-Painefy-Timestamp`, `X-Painefy-Nonce`, `X-Painefy-Signature`).
- **Filas:**
  - `painefy-webhook-deliveries` (+ DLQ `painefy-webhook-deliveries-dlq`)
  - `painefy-background-jobs` (+ DLQ `painefy-background-jobs-dlq`)
- **Healthcheck (`GET /health`):** retorna status, versão do schema e métricas agregadas sem PII ou segredos.
- **Segurança:** validação SSRF compatível com edge, bloqueio de redirecionamentos (`redirect: "manual"`), verificação de isolamento de `workspace_id` no Supabase antes de entregar, descriptografia AES-256-GCM compatível com `v1:iv.tag.data` via Web Crypto API e redação de dados sensíveis nos logs.

## Desenvolvimento Local

```bash
cd cloudflare
npm install
npm run typecheck
npm run dev
```

Em outro terminal na raiz do projeto, para testar com a fila local habilitada:

```env
PAINEFY_QUEUE_WEBHOOKS_ENABLED=true
CLOUDFLARE_QUEUE_WORKER_URL=http://127.0.0.1:8787
PAINEFY_QUEUE_SHARED_SECRET=chave-local-com-pelo-menos-32-caracteres
```

## Provisionamento de Recursos (Staging / Produção — executar somente com autorização)

### 1. Criar filas e DLQs

```bash
# Staging
npx wrangler queues create painefy-webhook-deliveries-staging
npx wrangler queues create painefy-webhook-deliveries-staging-dlq
npx wrangler queues create painefy-background-jobs-staging
npx wrangler queues create painefy-background-jobs-staging-dlq

# Produção
npx wrangler queues create painefy-webhook-deliveries
npx wrangler queues create painefy-webhook-deliveries-dlq
npx wrangler queues create painefy-background-jobs
npx wrangler queues create painefy-background-jobs-dlq
```

### 2. Configurar Secrets por ambiente (nunca commitar)

```bash
npx wrangler secret put PAINEFY_QUEUE_SHARED_SECRET --env staging
npx wrangler secret put SUPABASE_URL --env staging
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --env staging
npx wrangler secret put BOT_TOKENS_ENCRYPTION_KEY --env staging
npx wrangler secret put CRON_SECRET --env staging
```

Repita com `--env production` usando credenciais isoladas de produção.

### 3. Deploy

```bash
npm run deploy:staging
# Após validação em staging:
npm run deploy:production
```

## Ativação Gradual e Rollback Imediato

| Feature Flag (Vercel + Worker Node.js) | Padrão | Efeito |
|---|---|---|
| `PAINEFY_QUEUE_WEBHOOKS_ENABLED` | `false` | Quando `true`, encaminha entregas persistidas em `webhook_deliveries` para Cloudflare Queues. |
| `PAINEFY_QUEUE_TELEGRAM_ENABLED` | `false` | Mantido `false` até validação completa de webhooks; quando `true`, usa adaptador de fila para acionar drenagem ordenada do Telegram. |
| `PAINEFY_QUEUE_BACKGROUND_ENABLED` | `false` | Habilita encaminhamento de tarefas HTTP/IA compatíveis para `painefy-background-jobs`. |

### Procedimento de Rollback (Zero perda de tarefas)

1. Alterar `PAINEFY_QUEUE_WEBHOOKS_ENABLED=false` na Vercel e no Worker Node.js.
2. Reiniciar o Worker Node.js.
3. Todas as entregas com `status='pending'` continuam persistidas em `webhook_deliveries` no Supabase e voltam a ser processadas automaticamente pelo Worker Node.js sem perda de histórico nem duplicidade (consumidores Cloudflare checam `status === 'pending'` antes de enviar).
