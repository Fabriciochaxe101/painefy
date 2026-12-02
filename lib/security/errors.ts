/**
 * Traduz erros técnicos de APIs do Discord e Telegram para mensagens claras em PT-BR,
 * destacando problemas de permissão do bot e limites de taxa.
 */
export function formatPlatformError(
  platform: "discord" | "telegram",
  err: unknown
): string {
  const rawMessage =
    err instanceof Error ? err.message : typeof err === "string" ? err : String(err);
  const lower = rawMessage.toLowerCase();

  if (platform === "telegram") {
    if (
      lower.includes("not enough rights") ||
      lower.includes("have no rights") ||
      lower.includes("administrator rights") ||
      lower.includes("can't remove chat owner")
    ) {
      return "Bot sem permissão no grupo do Telegram. Promova o bot a administrador com permissões de mensagens e moderação.";
    }
    if (lower.includes("bot was kicked") || lower.includes("forbidden")) {
      return "O bot foi removido deste grupo ou bloqueado pelo usuário no Telegram.";
    }
    if (lower.includes("chat not found")) {
      return "Grupo ou conversa do Telegram não encontrado. Verifique se o bot ainda está no chat.";
    }
    if (lower.includes("message to delete not found") || lower.includes("message can't be deleted")) {
      return "Não foi possível apagar esta mensagem no Telegram (ela já foi removida ou passou do prazo).";
    }
    if (lower.includes("user is an administrator")) {
      return "Não é possível moderar um administrador do grupo no Telegram.";
    }
    if (lower.includes("too many requests") || lower.includes("429")) {
      return "Limite de requisições do Telegram atingido. Tente novamente em alguns segundos.";
    }
  }

  if (platform === "discord") {
    if (
      lower.includes("missing permissions") ||
      lower.includes("50013")
    ) {
      return "Bot sem permissão neste servidor/canal do Discord. Verifique o cargo do bot e suas permissões.";
    }
    if (lower.includes("missing access") || lower.includes("50001")) {
      return "Bot sem acesso a este canal do Discord. Libere a visualização do canal para o cargo do bot.";
    }
    if (lower.includes("hierarchy") || lower.includes("role is higher")) {
      return "O cargo do bot no Discord está abaixo do membro alvo. Mova o cargo do bot para cima na lista de cargos.";
    }
    if (lower.includes("unknown message") || lower.includes("10008")) {
      return "A mensagem já foi apagada no Discord.";
    }
    if (lower.includes("unknown member") || lower.includes("10007")) {
      return "Este membro não faz mais parte do servidor do Discord.";
    }
    if (lower.includes("rate limit") || lower.includes("429")) {
      return "Limite de envio do Discord atingido. A ação será reprocessada automaticamente.";
    }
  }

  return rawMessage || "Erro desconhecido ao comunicar com a plataforma.";
}
