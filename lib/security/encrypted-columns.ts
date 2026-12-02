export interface EncryptedColumnSpec {
  id: string;
  table: string;
  idColumn: string;
  encryptedColumn: string;
  /** Coluna de timestamp na tabela (só atualizada durante rotação se touchTimestamp === true). */
  timestampColumn?: string;
  /**
   * Indica se é seguro atualizar o timestamp na rotação de chave.
   * Padrão: false. Tabelas cujo expurgo/retenção dependam de data (ex.: flow_sessions) DEVEM manter false.
   */
  touchTimestamp?: boolean;
  description: string;
  /**
   * Arquivos (caminhos relativos POSIX a partir da raiz do projeto) autorizados
   * a chamar encryptSecret/decryptSecret para esta tabela/coluna.
   */
  allowedFiles: readonly string[];
}

/**
 * REGISTRO ÚNICO de todas as tabelas/colunas cifradas com BOT_TOKENS_ENCRYPTION_KEY (AES-256-GCM).
 * Toda nova coluna cifrada ou novo chamador de encryptSecret/decryptSecret deve ser registrado aqui
 * para garantir cobertura automática em scripts/rotate-encryption-key.mjs e na trava de CI.
 */
export const ENCRYPTED_COLUMNS: readonly EncryptedColumnSpec[] = [
  {
    id: "community_bot_token",
    table: "community_secrets",
    idColumn: "community_id",
    encryptedColumn: "encrypted_bot_token",
    timestampColumn: "updated_at",
    touchTimestamp: true,
    description: "Token cifrado de bot das comunidades conectadas (Telegram e bot próprio Discord)",
    allowedFiles: [
      "app/api/communities/telegram/route.ts",
      "lib/adapters/telegram.ts",
      "lib/discord/bot-token.ts",
    ],
  },
  {
    id: "workspace_ai_key",
    table: "ai_connections",
    idColumn: "id",
    encryptedColumn: "encrypted_api_key",
    timestampColumn: "updated_at",
    touchTimestamp: true,
    description: "Chave de API BYOK do workspace (Anthropic, OpenAI ou Gemini)",
    allowedFiles: [
      "app/api/server-builder/ai-connection/route.ts",
      "lib/ai/provider.ts",
    ],
  },
  {
    id: "flow_session_vars",
    table: "flow_sessions",
    idColumn: "id",
    encryptedColumn: "vars_cifradas",
    timestampColumn: "atualizado_em",
    touchTimestamp: false,
    description:
      "Variáveis com dados coletados nas sessões ativas/recentes de fluxos (não altera timestamp para preservar retenção)",
    allowedFiles: ["lib/flows/engine.ts"],
  },
  {
    id: "flow_signing_secret",
    table: "workspace_flow_settings",
    idColumn: "workspace_id",
    encryptedColumn: "encrypted_signing_secret",
    timestampColumn: "updated_at",
    touchTimestamp: true,
    description: "Segredo HMAC-SHA256 de assinatura das requisições HTTP dos fluxos",
    allowedFiles: [
      "app/api/flows/settings/route.ts",
      "app/api/hooks/[id]/route.ts",
      "lib/flows/engine.ts",
    ],
  },
  {
    id: "outgoing_webhook_secret",
    table: "webhook_endpoints",
    idColumn: "id",
    encryptedColumn: "encrypted_secret",
    timestampColumn: "updated_at",
    touchTimestamp: true,
    description: "Segredo HMAC-SHA256 de assinatura dos webhooks de saída",
    allowedFiles: [
      "app/api/webhooks/route.ts",
      "app/api/webhooks/[id]/test/route.ts",
    ],
  },
  {
    id: "workspace_api_key_copy",
    table: "api_keys",
    idColumn: "id",
    encryptedColumn: "encrypted_key",
    timestampColumn: "updated_at",
    touchTimestamp: true,
    description:
      "Cópia cifrada AES-256-GCM da chave de API para cópia sob demanda sem exibição na UI",
    allowedFiles: [
      "app/api/developers/keys/route.ts",
      "app/api/developers/keys/[id]/copy/route.ts",
    ],
  },
];

export const ALLOWED_ENCRYPTION_CALLERS: readonly string[] = Array.from(
  new Set(ENCRYPTED_COLUMNS.flatMap((col) => col.allowedFiles))
);

export function isRegisteredEncryptionCaller(posixRelPath: string): boolean {
  return ALLOWED_ENCRYPTION_CALLERS.includes(posixRelPath);
}
