# Worker Multi-Bot do Discord (`/worker`)

Serviço Node.js separado (`discord.js`) responsável pelas conexões permanentes com o Gateway do Discord (bot oficial + bots próprios dos workspaces):
- Mantém **1 sessão Gateway por token único** (`ManagedDiscordBotPool`), evitando conexões redundantes quando o mesmo bot administra múltiplos servidores
- Coordena múltiplas instâncias via leases distribuídos (`acquire_worker_lease` / `release_worker_lease`)
- Atualiza `communities.bot_status`, `bot_health_metrics` e `bot_monitoring_events`
- Sincroniza canais, threads, membros e Slash Commands por comunidade utilizando o token correto (sem fallback silencioso em bots próprios)
- Executa fila `outbox`, automações reativas, fluxos, Montador de Servidor e dispatcher de webhooks com backoff exponencial, jitter e deduplicação

## Rodar local

```bash
cp .env.example .env
npm install
npm run dev
```

## Build e produção (Docker / Railway / Fly.io / PM2)

```bash
npm run build
npm start
```

Ou via container utilizando [`Dockerfile`](./Dockerfile).

## Runbook Operacional

- **Health check do worker**: verificar `/api/status` (painel web) ou `public.worker_heartbeats` (`id = 'discord-main'`). Intervalo esperado: 30s (`offline` se > 5 min).
- **Chave de criptografia**: `BOT_TOKENS_ENCRYPTION_KEY` deve ser idêntica entre Next.js e `/worker`. Durante rotação de chave, defina `BOT_TOKENS_ENCRYPTION_KEY_PREVIOUS`.
- **Bot próprio travado após corrigir Intents (4014)**: clicar em **Verificar de novo** no painel muda `bot_status` para `connecting` e faz o pool resetar `authFatal` automaticamente na próxima reconciliação (~30s ou via Realtime).
- **Conflito de sessão externa**: múltiplas quedas `ShardDisconnect` em 5 minutos sinalizam `conflict_detected = true` em `bot_health_metrics`; garanta que nenhum outro servidor/bot script esteja conectado simultaneamente com o mesmo token.
