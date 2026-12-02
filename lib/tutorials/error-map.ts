export interface ContextualErrorHelp {
  code: string;
  title: string;
  explanation: string;
  tutorialId: string;
  stepIndex: number;
  actionLabel: string;
}

const ERROR_PATTERNS: Array<{
  pattern: RegExp;
  help: ContextualErrorHelp;
}> = [
  {
    pattern: /role_hierarchy|hierarquia|acima do cargo|role is higher/i,
    help: {
      code: "role_hierarchy",
      title: "Cargo acima da hierarquia do bot",
      explanation:
        "O Discord impede que qualquer bot gerencie ou atribua cargos que estejam na mesma posição ou acima do cargo mais alto do próprio bot.",
      tutorialId: "discord-fix-role-hierarchy",
      stepIndex: 0,
      actionLabel: "Como corrigir hierarquia",
    },
  },
  {
    pattern: /50013|missing permissions|discord_missing_permissions|sem permiss[aã]o neste servidor|anexos neste canal/i,
    help: {
      code: "missing_permissions",
      title: "Permissões insuficientes (Missing Permissions)",
      explanation:
        "O bot não possui uma ou mais permissões necessárias no servidor ou no canal específico (como Enviar Mensagens, Gerenciar Mensagens ou Gerenciar Cargos).",
      tutorialId: "discord-permissions-diagnose",
      stepIndex: 1,
      actionLabel: "Ver como resolver",
    },
  },
  {
    pattern: /50001|missing access|sem acesso a este canal|discord_guild_unreachable/i,
    help: {
      code: "missing_access",
      title: "Sem acesso ao recurso (Missing Access)",
      explanation:
        "O bot foi impedido de enxergar o canal ou categoria (Ver Canal negado) ou não faz mais parte do servidor selecionado.",
      tutorialId: "discord-channel-overwrites",
      stepIndex: 0,
      actionLabel: "Liberar acesso ao canal",
    },
  },
  {
    pattern: /discord_auth_failed|401|token.*inv[aá]lido|rejeitado pelo telegram|invalid token/i,
    help: {
      code: "invalid_token",
      title: "Token de bot inválido ou revogado",
      explanation:
        "A plataforma recusou a autenticação do bot. Gere ou copie o novo token com segurança sem expô-lo publicamente.",
      tutorialId: "discord-connect-custom-bot",
      stepIndex: 4,
      actionLabel: "Como atualizar token",
    },
  },
  {
    pattern: /setprivacy|privacy|bot n[aã]o l[eê] mensagens|not enough rights|administrator rights|bot_removed/i,
    help: {
      code: "telegram_rights",
      title: "Permissões ou Privacy Mode no Telegram",
      explanation:
        "Para ler e moderar grupos do Telegram, o bot precisa estar com Privacy Mode desativado no @BotFather (/setprivacy → Disable) e promovido a administrador no grupo.",
      tutorialId: "telegram-connect-bot",
      stepIndex: 2,
      actionLabel: "Ver guia do Telegram",
    },
  },
  {
    pattern: /webhook|hmac|ssrf|url.*bloqueada|assinatura/i,
    help: {
      code: "webhook_error",
      title: "Falha na configuração ou entrega de Webhook",
      explanation:
        "Endereços privados/locais são bloqueados por proteção SSRF. Use uma URL HTTPS pública e valide a assinatura HMAC-SHA256.",
      tutorialId: "integrations-webhooks",
      stepIndex: 0,
      actionLabel: "Ver tutorial de Webhooks",
    },
  },
  {
    pattern: /4014|disallowed.*intent|privileged intent|message content intent|server members intent/i,
    help: {
      code: "discord_intents_disabled",
      title: "Intents privilegiados desativados no Discord",
      explanation:
        "Para ler mensagens no Inbox e sincronizar membros no bot próprio, ative Server Members Intent e Message Content Intent no Discord Developer Portal → Bot.",
      tutorialId: "discord-intents-setup",
      stepIndex: 0,
      actionLabel: "Como ativar Intents",
    },
  },
  {
    pattern: /bot.*desconectado|guild_unreachable|offline|conflito de sess/i,
    help: {
      code: "bot_reconnect_needed",
      title: "Bot offline ou desconectado do Gateway",
      explanation:
        "Revalide a conexão em Comunidades → Verificar de novo ou acompanhe a causa exata na Central de Monitoramento.",
      tutorialId: "bots-reconnect-recovery",
      stepIndex: 0,
      actionLabel: "Como reconectar bot",
    },
  },
  {
    pattern: /chave de ia|api key.*provedor|insufficient_credits|invalid_key|byok/i,
    help: {
      code: "ai_key_error",
      title: "Chave de IA BYOK ausente ou recusada",
      explanation:
        "Conecte uma chave ativa da Anthropic, OpenAI ou Google Gemini em Configurações → IA e confirme saldo/limite no provedor.",
      tutorialId: "integrations-byok-ai",
      stepIndex: 0,
      actionLabel: "Configurar chave de IA",
    },
  },
];

export function matchContextualErrorHelp(
  input: string | null | undefined
): ContextualErrorHelp | null {
  if (!input || !input.trim()) return null;
  for (const entry of ERROR_PATTERNS) {
    if (entry.pattern.test(input)) {
      return entry.help;
    }
  }
  return null;
}
