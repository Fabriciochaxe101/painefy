export function formatDiscordError(err: unknown): string {
  const raw =
    err instanceof Error ? err.message : typeof err === "string" ? err : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes("missing permissions") || lower.includes("50013")) {
    return "Bot sem permissão neste servidor/canal do Discord. Verifique o cargo e as permissões do bot.";
  }
  if (lower.includes("missing access") || lower.includes("50001")) {
    return "Bot sem acesso a este canal do Discord. Libere a visualização do canal para o cargo do bot.";
  }
  if (lower.includes("hierarchy") || lower.includes("role is higher")) {
    return "O cargo do bot está abaixo do membro alvo na hierarquia do Discord.";
  }
  if (lower.includes("unknown message") || lower.includes("10008")) {
    return "Mensagem não encontrada (já pode ter sido apagada no Discord).";
  }
  if (lower.includes("unknown member") || lower.includes("10007")) {
    return "Membro não encontrado neste servidor do Discord.";
  }
  if (lower.includes("rate limit") || lower.includes("429")) {
    return "Limite de taxa do Discord atingido. Tente novamente em instantes.";
  }

  return raw || "Erro desconhecido ao executar ação no Discord.";
}
