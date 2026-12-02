import { validateSafeWebhookUrl } from "../security/ssrf.ts";
import { matchContextualErrorHelp } from "../tutorials/error-map.ts";

export type ConfigTestTargetType =
  | "command"
  | "automation"
  | "flow"
  | "ticket"
  | "webhook"
  | "ai"
  | "bot"
  | "permissions";

export interface ConfigSimulationInput {
  targetType: ConfigTestTargetType;
  community?: {
    id: string;
    name: string;
    platform: "discord" | "telegram";
    botMode?: "official" | "custom";
    botStatus?: string;
    hasSecret?: boolean;
  } | null;
  command?: {
    trigger: string;
    responseText: string;
    platformScope?: "all" | "discord" | "telegram";
    enabled?: boolean;
  };
  automation?: {
    name: string;
    triggerEvent: string;
    conditions?: Record<string, unknown>;
    actions?: Array<Record<string, unknown>>;
    enabled?: boolean;
  };
  flow?: {
    nome: string;
    gatilho?: { tipo?: string; comando?: string; palavra?: string };
    passos?: Array<{
      id: string;
      tipo: string;
      proximo?: string | null;
      config?: Record<string, unknown>;
    }>;
  };
  webhook?: {
    url: string;
    eventTypes?: string[];
    enabled?: boolean;
  };
  ticket?: {
    title?: string;
    channelId?: string | null;
  };
  ai?: {
    configured: boolean;
    provider?: string | null;
    status?: string | null;
    monthlyLimitCalls?: number;
    callsCount?: number;
  };
  permissions?: {
    botHighestPosition: number;
    targetRolePosition?: number;
    targetRoleName?: string;
    hasManageRoles?: boolean;
  };
  sampleMessage?: string;
}

export interface ConfigTestReport {
  ok: boolean;
  mode: "dry_run" | "real";
  targetType: ConfigTestTargetType;
  summary: string;
  conditionsChecked: Array<{ label: string; passed: boolean; detail: string }>;
  simulatedActions: Array<{ action: string; target: string; detail: string }>;
  issues: Array<{
    severity: "warning" | "error";
    code: string;
    whatFailed: string;
    probableCause: string;
    howToFix: string;
    tutorialId?: string;
    stepIndex?: number;
  }>;
  sideEffectsExecuted: boolean;
  durationMs: number;
  correlationId?: string;
}

/**
 * Executa simulação 100% segura (DRY-RUN) da configuração sem enviar mensagens reais,
 * alterar cargos, disparar webhooks externos ou gerar cobranças.
 */
export async function simulateConfigTest(
  input: ConfigSimulationInput
): Promise<ConfigTestReport> {
  const startedAt = Date.now();
  const conditionsChecked: ConfigTestReport["conditionsChecked"] = [];
  const simulatedActions: ConfigTestReport["simulatedActions"] = [];
  const issues: ConfigTestReport["issues"] = [];

  const attachErrorHelp = (
    rawCode: string,
    whatFailed: string,
    probableCause: string,
    howToFix: string,
    severity: "warning" | "error" = "error"
  ) => {
    const matched = matchContextualErrorHelp(`${rawCode} ${whatFailed} ${howToFix}`);
    issues.push({
      severity,
      code: rawCode,
      whatFailed,
      probableCause,
      howToFix,
      tutorialId: matched?.tutorialId,
      stepIndex: matched?.stepIndex ?? 0,
    });
  };

  if (input.targetType === "command") {
    const trig = input.command?.trigger.trim() ?? "";
    const resp = input.command?.responseText.trim() ?? "";
    const scope = input.command?.platformScope ?? "all";

    conditionsChecked.push({
      label: "Gatilho preenchido",
      passed: trig.length >= 2,
      detail: trig ? `Gatilho simulado: "${trig}"` : "Nenhum gatilho informado.",
    });

    if (!trig || trig.length < 2) {
      attachErrorHelp(
        "invalid_trigger",
        "Gatilho de comando muito curto ou vazio",
        "Comandos exigem pelo menos 2 caracteres (ex.: /regras ou !vip).",
        "Defina um gatilho começando com / ou ! e ao menos 2 caracteres.",
        "error"
      );
    }

    if (trig.startsWith("/")) {
      const slashName = trig.slice(1).toLowerCase();
      const validSlash = /^[a-z0-9_-]{1,32}$/.test(slashName);
      conditionsChecked.push({
        label: "Formato Slash Command Discord (/comando)",
        passed: validSlash,
        detail: validSlash
          ? `Será registrado como /${slashName}`
          : "Contém espaços, acentos ou maiúsculas não aceitos no Discord/Telegram.",
      });
      if (!validSlash) {
        attachErrorHelp(
          "slash_format",
          "Nome inválido para Slash Command",
          "O Discord/Telegram aceita apenas letras minúsculas, números, _ e - sem espaços até 32 caracteres.",
          "Ajuste o gatilho para letras minúsculas sem acentos ou espaços (ex.: /boas_vindas)."
        );
      }
    }

    const discordTooLong = (scope === "all" || scope === "discord") && resp.length > 2000;
    conditionsChecked.push({
      label: "Limite de caracteres da resposta",
      passed: resp.length > 0 && !discordTooLong,
      detail: `${resp.length} caracteres (Discord máx. 2.000 · Telegram máx. 4.096)`,
    });
    if (discordTooLong) {
      attachErrorHelp(
        "message_too_long",
        "Resposta excede 2.000 caracteres do Discord",
        "O texto configurado ultrapassa o limite máximo por mensagem do Discord.",
        "Reduza a resposta para até 2.000 caracteres quando o escopo incluir Discord."
      );
    }

    if (resp) {
      simulatedActions.push({
        action: "Responder ao comando",
        target: scope === "all" ? "Discord + Telegram" : scope,
        detail: `Prévia simulada (${resp.slice(0, 80)}${resp.length > 80 ? "..." : ""})`,
      });
    }
  } else if (input.targetType === "automation") {
    const auto = input.automation;
    const conds = auto?.conditions ?? {};
    const actions = Array.isArray(auto?.actions) ? auto.actions : [];
    const syntheticSample =
      input.sampleMessage?.trim() || "Olá equipe! Preciso de ajuda com https://exemplo.com";

    conditionsChecked.push({
      label: "Evento sintético gerado",
      passed: true,
      detail: `Gatilho "${auto?.triggerEvent ?? "member.joined"}" simulado para @membro_teste`,
    });

    if (Array.isArray(conds.keywords) && conds.keywords.length > 0) {
      const kws = conds.keywords.map((k) => String(k).toLowerCase());
      const hit = kws.some((k) => syntheticSample.toLowerCase().includes(k));
      conditionsChecked.push({
        label: "Filtro de palavras-chave",
        passed: hit,
        detail: hit
          ? `Palavra correspondente encontrada na mensagem simulada.`
          : `Nenhuma palavra (${kws.join(", ")}) apareceu na mensagem de teste "${syntheticSample.slice(0, 40)}".`,
      });
    }

    if (conds.block_links) {
      const hasUrl = /https?:\/\//i.test(syntheticSample);
      conditionsChecked.push({
        label: "Detector de links externos",
        passed: hasUrl,
        detail: hasUrl
          ? "Link simulado detectado corretamente."
          : "Nenhum link na mensagem de teste para acionar o bloqueio.",
      });
    }

    if (actions.length === 0) {
      attachErrorHelp(
        "missing_actions",
        "Automação sem ações configuradas",
        "A regra não possui nenhuma ação na fila de execução.",
        "Adicione pelo menos uma ação (enviar mensagem, cargo, timeout ou webhook).",
        "warning"
      );
    }

    for (const act of actions) {
      const type = String(act.type ?? "");
      if (type === "call_webhook" || type === "send_webhook") {
        const url = String(act.url ?? "");
        const ssrf = url ? await validateSafeWebhookUrl(url) : { safe: false, reason: "URL vazia" };
        conditionsChecked.push({
          label: "Validação SSRF do Webhook da automação",
          passed: ssrf.safe,
          detail: ssrf.safe ? "URL pública segura" : ssrf.reason ?? "URL bloqueada",
        });
        if (!ssrf.safe) {
          attachErrorHelp(
            "webhook_ssrf",
            "URL de webhook rejeitada pela proteção SSRF",
            ssrf.reason ?? "Endereços locais ou privados não são permitidos.",
            "Informe uma URL HTTPS pública acessível na internet."
          );
        }
      }
      if ((type === "add_role" || type === "remove_role") && !act.role_id) {
        attachErrorHelp(
          "role_hierarchy",
          "Ação de cargo sem ID de cargo definido",
          "Não há um role_id vinculado à ação de atribuir/remover cargo.",
          "Selecione um cargo válido abaixo da posição do bot."
        );
      }
      simulatedActions.push({
        action: `Simulação: ${type || "ação"}`,
        target: String(act.channel_id ?? act.role_id ?? act.url ?? "comunidade"),
        detail: "Nenhuma alteração real executada (modo simulação segura).",
      });
    }
  } else if (input.targetType === "webhook") {
    const rawUrl = input.webhook?.url.trim() ?? "";
    const ssrf = rawUrl
      ? await validateSafeWebhookUrl(rawUrl)
      : { safe: false, reason: "Informe a URL de destino." };

    conditionsChecked.push({
      label: "Proteção SSRF & HTTPS",
      passed: ssrf.safe,
      detail: ssrf.safe
        ? `Destino validado (${rawUrl})`
        : ssrf.reason ?? "URL bloqueada",
    });

    if (!ssrf.safe) {
      attachErrorHelp(
        "webhook_ssrf_blocked",
        "URL do Webhook inválida ou bloqueada por segurança SSRF",
        ssrf.reason ?? "Endereços internos, localhost ou inválidos são bloqueados.",
        "Use um endpoint HTTPS público válido. Não chamamos URLs privadas."
      );
    }

    const evCount = input.webhook?.eventTypes?.length ?? 0;
    conditionsChecked.push({
      label: "Eventos assinados",
      passed: evCount > 0,
      detail: `${evCount} tipo(s) de evento selecionado(s).`,
    });
    if (evCount === 0) {
      attachErrorHelp(
        "webhook_no_events",
        "Nenhum evento marcado no Webhook",
        "Sem eventos selecionados o endpoint nunca receberá notificações.",
        "Marque ao menos um evento (ex.: message.created ou member.joined).",
        "warning"
      );
    }

    simulatedActions.push({
      action: "Assinar payload HMAC-SHA256 sintético",
      target: rawUrl || "(sem URL)",
      detail: "Cabeçalho X-Painefy-Signature simulado sem realizar requisição HTTP externa.",
    });
  } else if (input.targetType === "flow") {
    const steps = input.flow?.passos ?? [];
    const triggerType = input.flow?.gatilho?.tipo ?? "comando";

    conditionsChecked.push({
      label: `Gatilho (${triggerType})`,
      passed: Boolean(input.flow?.gatilho),
      detail: `Início simulado por ${triggerType}`,
    });
    conditionsChecked.push({
      label: "Passos do fluxo",
      passed: steps.length > 0 && steps.length <= 30,
      detail: `${steps.length} passo(s) configurado(s)`,
    });

    if (steps.length === 0) {
      attachErrorHelp(
        "flow_empty",
        "Fluxo sem nenhum passo",
        "Não há etapas para executar na conversa.",
        "Adicione pelo menos um passo de Mensagem ou Pergunta."
      );
    }

    const stepIds = new Set(steps.map((s) => s.id));
    for (const st of steps) {
      if (st.proximo && !stepIds.has(st.proximo)) {
        attachErrorHelp(
          "flow_broken_link",
          `Passo "${st.id}" aponta para destino inexistente ("${st.proximo}")`,
          "Um passo foi removido sem reconectar a saída.",
          "Selecione um próximo passo válido ou deixe como fim do fluxo."
        );
      }
      simulatedActions.push({
        action: `Passo ${st.tipo}`,
        target: st.id,
        detail: "Simulado em memória sem enviar mensagens reais.",
      });
    }
  } else if (input.targetType === "ticket") {
    conditionsChecked.push({
      label: "Comunidade vinculada",
      passed: Boolean(input.community),
      detail: input.community
        ? `${input.community.name} (${input.community.platform})`
        : "Selecione uma comunidade.",
    });
    if (!input.community) {
      attachErrorHelp(
        "ticket_no_community",
        "Nenhuma comunidade selecionada para o ticket",
        "O atendimento precisa pertencer a um servidor Discord ou grupo Telegram.",
        "Escolha uma comunidade conectada."
      );
    } else {
      simulatedActions.push({
        action: "Criar canal privado de atendimento (simulado)",
        target: input.community.name,
        detail: "Overwrites simulados: @everyone negado Ver Canal; autor e equipe liberados.",
      });
    }
  } else if (input.targetType === "ai") {
    const ok = Boolean(input.ai?.configured && input.ai?.status === "conectada");
    conditionsChecked.push({
      label: "Conexão BYOK ativa",
      passed: ok,
      detail: ok
        ? `Provedor ${input.ai?.provider ?? "BYOK"} pronto`
        : "Nenhuma chave BYOK validada no workspace.",
    });
    const underBudget =
      (input.ai?.callsCount ?? 0) < (input.ai?.monthlyLimitCalls ?? 500);
    conditionsChecked.push({
      label: "Limite mensal de segurança",
      passed: underBudget,
      detail: `${input.ai?.callsCount ?? 0}/${input.ai?.monthlyLimitCalls ?? 500} chamadas no mês`,
    });
    if (!ok) {
      attachErrorHelp(
        "byok_missing",
        "Chave de API de IA (BYOK) não conectada ou inválida",
        "O Painefy exige sua própria chave Anthropic, OpenAI ou Gemini.",
        "Acesse Configurações → IA e valide sua chave."
      );
    }
    simulatedActions.push({
      action: "Simular chamada de resumo/sugestão",
      target: input.ai?.provider ?? "BYOK",
      detail: "Simulação concluída sem consumir créditos de tokens.",
    });
  } else if (input.targetType === "permissions") {
    const botPos = input.permissions?.botHighestPosition ?? 0;
    const targetPos = input.permissions?.targetRolePosition ?? 0;
    const canManage = input.permissions?.hasManageRoles ?? false;
    const aboveTarget = botPos > targetPos;

    conditionsChecked.push({
      label: "Permissão Gerenciar Cargos",
      passed: canManage,
      detail: canManage ? "Ativa no servidor" : "Ausente no cargo do bot",
    });
    conditionsChecked.push({
      label: "Hierarquia de cargos",
      passed: aboveTarget,
      detail: `Posição bot: ${botPos} vs Cargo alvo (${input.permissions?.targetRoleName ?? "alvo"}): ${targetPos}`,
    });

    if (!canManage) {
      attachErrorHelp(
        "50013",
        "Bot sem permissão Gerenciar Cargos",
        "O cargo do bot não possui Manage Roles.",
        "Habilite Gerenciar Cargos nas configurações do servidor."
      );
    } else if (!aboveTarget) {
      attachErrorHelp(
        "role_hierarchy",
        "Hierarquia bloqueia gestão do cargo",
        `O cargo "${input.permissions?.targetRoleName ?? "selecionado"}" está acima ou na mesma posição do bot.`,
        "Mova o cargo do bot acima desse cargo na hierarquia do Discord."
      );
    }

    simulatedActions.push({
      action: "Validar alocação de cargo",
      target: input.permissions?.targetRoleName ?? "Cargo",
      detail: "Cálculo simulado localmente sem editar cargos reais.",
    });
  } else {
    // targetType === "bot"
    const comm = input.community;
    const isCustom = comm?.botMode === "custom";
    const hasSecret = comm?.hasSecret ?? false;

    conditionsChecked.push({
      label: "Modo do bot identificado",
      passed: Boolean(comm),
      detail: comm
        ? `${comm.platform.toUpperCase()} · ${isCustom ? "Bot próprio" : "Bot oficial"}`
        : "Comunidade não informada",
    });

    if (isCustom && !hasSecret) {
      attachErrorHelp(
        "custom_bot_token_missing",
        "Bot próprio selecionado sem token salvo",
        "O modo Bot próprio exige token cifrado válido e nunca usa fallback silencioso.",
        "Atualize o token do bot próprio em Comunidades."
      );
    }

    simulatedActions.push({
      action: "Pré-checagem de identidade e envio",
      target: comm?.name ?? "Comunidade",
      detail: "Pronto para executar teste controlado caso confirme em um canal autorizado.",
    });
  }

  const hasError = issues.some((i) => i.severity === "error");
  return {
    ok: !hasError,
    mode: "dry_run",
    targetType: input.targetType,
    summary: hasError
      ? `Simulação encontrou ${issues.filter((i) => i.severity === "error").length} problema(s) impeditivo(s).`
      : issues.length > 0
        ? "Simulação aprovada com avisos preventivos. Nenhuma ação real foi executada."
        : "Simulação concluída com sucesso. Todas as condições foram validadas sem efeitos reais.",
    conditionsChecked,
    simulatedActions,
    issues,
    sideEffectsExecuted: false,
    durationMs: Date.now() - startedAt,
  };
}
