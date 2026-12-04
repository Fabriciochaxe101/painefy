import crypto from "node:crypto";
import { InlineKeyboard, InputFile } from "grammy";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getTelegramBotForCommunity,
  parseTelegramChannelRef,
  parseTelegramNumericMessageId,
  withTelegramRetry,
} from "@/lib/adapters/telegram";
import { timingSafeEqualStr } from "@/lib/security/crypto";
import {
  advanceFlowSession,
  startFlowSession,
  type FlowEffect,
  type FlowSessionRow,
} from "@/lib/flows/engine";

function getDeepLinkSigningKey(): string {
  const key =
    process.env.BOT_TOKENS_ENCRYPTION_KEY?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    "painefy-flow-deeplink-fallback";
  return crypto.createHash("sha256").update(key).digest("hex");
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Gera payload curto assinado HMAC (até 64 chars exigidos pelo parâmetro ?start= do Telegram)
 * usando apenas [A-Za-z0-9_-] (sem ponto ".", pois o Telegram rejeita pontos em ?start=).
 * Formato: fl_<flowId_32hex>_<exp_base36>_<sig_12> (~55 chars, expira em 15 min).
 */
export function createTelegramFlowStartParam(
  flowId: string,
  expiresInSec = 900
): string {
  const compactFlow = flowId.replace(/-/g, "").toLowerCase();
  const exp = Math.floor(Date.now() / 1000) + expiresInSec;
  const body = `${compactFlow}_${exp.toString(36)}`;
  const sig = crypto
    .createHmac("sha256", getDeepLinkSigningKey())
    .update(body)
    .digest("base64url")
    .slice(0, 12);
  return `fl_${body}_${sig}`;
}

export function verifyTelegramFlowStartParam(
  param: string
): { valid: true; flowId: string } | { valid: false } {
  const match = param.match(
    /^fl_([0-9a-f]{32})[._]([0-9a-z]+)_([A-Za-z0-9_-]{8,24})$/i
  );
  if (!match) return { valid: false };

  const compactFlow = match[1].toLowerCase();
  const expB36 = match[2].toLowerCase();
  const sig = match[3];
  const sep = param.includes(".") ? "." : "_";
  const body = `${compactFlow}${sep}${expB36}`;

  const expectedSig = crypto
    .createHmac("sha256", getDeepLinkSigningKey())
    .update(body)
    .digest("base64url")
    .slice(0, 12);

  if (!timingSafeEqualStr(sig, expectedSig)) return { valid: false };

  const exp = parseInt(expB36, 36);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return { valid: false };
  }

  const flowId = [
    compactFlow.slice(0, 8),
    compactFlow.slice(8, 12),
    compactFlow.slice(12, 16),
    compactFlow.slice(16, 20),
    compactFlow.slice(20),
  ].join("-");

  return { valid: true, flowId };
}

export async function getTelegramStartUrlForFlow(
  admin: SupabaseClient,
  communityId: string,
  flowId: string
): Promise<string | null> {
  try {
    const bot = await getTelegramBotForCommunity(admin, communityId);
    const me = await bot.api.getMe();
    if (!me.username) return null;
    const param = createTelegramFlowStartParam(flowId);
    return `https://t.me/${me.username}?start=${param}`;
  } catch {
    return null;
  }
}

export async function deliverTelegramFlowEffects(
  admin: SupabaseClient,
  communityId: string,
  telegramUserId: string,
  effects: FlowEffect[],
  sessionId?: string
): Promise<void> {
  if (effects.length === 0) return;
  const bot = await getTelegramBotForCommunity(admin, communityId);

  for (const eff of effects) {
    if (eff.type === "show_privacy_consent") {
      const kb = new InlineKeyboard()
        .text("Aceito e quero continuar", `flc:${eff.sessionId}`)
        .row()
        .text("Cancelar", `flx:${eff.sessionId}`);

      await withTelegramRetry(
        () =>
          bot.api.sendMessage(
            telegramUserId,
            `Aviso de Privacidade\n\n${eff.aviso}`,
            { reply_markup: kb }
          ),
        { rateLimitKey: telegramUserId, isGroup: false }
      );
      continue;
    }

    if (eff.type === "send_message") {
      let kb: InlineKeyboard | undefined;
      if ((eff.botoes.length > 0 || eff.allowBack) && sessionId) {
        kb = new InlineKeyboard();
        const cols = Math.max(1, Math.min(3, Number(eff.colunas ?? 1)));
        eff.botoes.forEach((b, i) => {
          if (i > 0 && i % cols === 0) kb!.row();
          kb!.text(b.label, `flb:${sessionId}:${b.index}`);
        });
        if (eff.allowBack) {
          if (eff.botoes.length > 0) kb.row();
          kb.text("← Voltar", `flk:${sessionId}`);
        }
      }

      if (eff.imagemUrl) {
        await withTelegramRetry(
          () =>
            bot.api.sendPhoto(telegramUserId, eff.imagemUrl!, {
              caption: eff.texto.slice(0, 1024),
              ...(kb ? { reply_markup: kb } : {}),
            }),
          { rateLimitKey: telegramUserId, isGroup: false }
        ).catch(() =>
          bot.api.sendMessage(telegramUserId, eff.texto, {
            ...(kb ? { reply_markup: kb } : {}),
          })
        );
      } else {
        await withTelegramRetry(
          () =>
            bot.api.sendMessage(telegramUserId, eff.texto, {
              ...(kb ? { reply_markup: kb } : {}),
            }),
          { rateLimitKey: telegramUserId, isGroup: false }
        );
      }
      continue;
    }

    if (eff.type === "ask_input") {
      const errPrefix = eff.erro ? `⚠️ ${eff.erro}\n\n` : "";
      const cols = Math.max(1, Math.min(3, Number(eff.colunas ?? 1)));
      if (
        (eff.subtipo === "escolha" || eff.subtipo === "multi_escolha") &&
        eff.opcoes.length > 0 &&
        sessionId
      ) {
        const selectedSet = new Set(eff.selectedValues ?? []);
        const kb = new InlineKeyboard();
        eff.opcoes.forEach((opt, idx) => {
          if (idx > 0 && idx % cols === 0) kb.row();
          if (eff.subtipo === "multi_escolha") {
            const prefix = selectedSet.has(opt.valor) ? "✓ " : "";
            kb.text(`${prefix}${opt.label}`.slice(0, 64), `flm:${sessionId}:${idx}`);
          } else {
            kb.text(opt.label.slice(0, 64), `flo:${sessionId}:${idx}`);
          }
        });
        if (eff.subtipo === "multi_escolha") {
          kb.row().text(
            `Confirmar (${selectedSet.size})`,
            `flmd:${sessionId}`
          );
        }
        kb.row();
        if (eff.allowBack) kb.text("← Voltar", `flk:${sessionId}`);
        if (eff.allowSkip) kb.text("Pular", `fls:${sessionId}`);
        kb.text("Cancelar", `flx:${sessionId}`);

        const hint =
          eff.subtipo === "multi_escolha"
            ? "\n\n(Toque nas opções para marcar/desmarcar e depois clique em Confirmar)"
            : "";

        await withTelegramRetry(
          () =>
            bot.api.sendMessage(telegramUserId, `${errPrefix}${eff.rotulo}${hint}`, {
              reply_markup: kb,
            }),
          { rateLimitKey: telegramUserId, isGroup: false }
        );
      } else if (eff.subtipo === "sim_nao" && sessionId) {
        const kb = new InlineKeyboard()
          .text("Sim", `fla:${sessionId}:sim`)
          .text("Não", `fla:${sessionId}:nao`)
          .row();
        if (eff.allowBack) kb.text("← Voltar", `flk:${sessionId}`);
        if (eff.allowSkip) kb.text("Pular", `fls:${sessionId}`);
        kb.text("Cancelar", `flx:${sessionId}`);
        await withTelegramRetry(
          () =>
            bot.api.sendMessage(telegramUserId, `${errPrefix}${eff.rotulo}`, {
              reply_markup: kb,
            }),
          { rateLimitKey: telegramUserId, isGroup: false }
        );
      } else {
        const kb = sessionId ? new InlineKeyboard() : undefined;
        if (kb && sessionId) {
          if (eff.allowBack) kb.text("← Voltar", `flk:${sessionId}`);
          if (eff.allowSkip) kb.text("Pular", `fls:${sessionId}`);
          kb.text("Cancelar", `flx:${sessionId}`);
        }
        const defaultNote = eff.valorPadrao
          ? `\n(Opcional — padrão: ${eff.valorPadrao})`
          : eff.allowSkip
            ? "\n(Opcional — você pode pular)"
            : "";
        await withTelegramRetry(
          () =>
            bot.api.sendMessage(
              telegramUserId,
              `${errPrefix}${eff.rotulo}${defaultNote}\n\n(Comandos: /voltar, /reiniciar, /cancelar)`,
              ...(kb ? [{ reply_markup: kb }] : [])
            ),
          { rateLimitKey: telegramUserId, isGroup: false }
        );
      }
      continue;
    }

    if (eff.type === "show_external_charge") {
      const kb = new InlineKeyboard();
      let hasButtons = false;
      if (eff.checkoutUrl) {
        kb.url("Abrir checkout externo", eff.checkoutUrl);
        hasButtons = true;
      }
      if (eff.mostrarBotaoJaPaguei && sessionId) {
        if (hasButtons) kb.row();
        kb.text("Já paguei", `flp:${sessionId}`);
        hasButtons = true;
      }

      const lines = [
        `<b>${escapeHtml(eff.titulo)}</b>`,
        eff.texto ? escapeHtml(eff.texto) : "",
        eff.expiresAt ? `Validade: ${escapeHtml(eff.expiresAt)}` : "",
        eff.pixCode
          ? `\n<b>Pix Copia e Cola:</b>\n<code>${escapeHtml(eff.pixCode)}</code>`
          : "",
      ]
        .filter(Boolean)
        .join("\n");

      if (eff.qrPngBase64) {
        const buf = Buffer.from(eff.qrPngBase64, "base64");
        await withTelegramRetry(
          () =>
            bot.api.sendPhoto(
              telegramUserId,
              new InputFile(buf, "qrcode-pix.png"),
              {
                caption: lines.slice(0, 1024),
                parse_mode: "HTML",
                ...(hasButtons ? { reply_markup: kb } : {}),
              }
            ),
          { rateLimitKey: telegramUserId, isGroup: false }
        );
      } else {
        await withTelegramRetry(
          () =>
            bot.api.sendMessage(telegramUserId, lines, {
              parse_mode: "HTML",
              ...(hasButtons ? { reply_markup: kb } : {}),
            }),
          { rateLimitKey: telegramUserId, isGroup: false }
        );
      }
      continue;
    }

    if (eff.type === "waiting_event") {
      if (eff.mensagem) {
        await withTelegramRetry(
          () => bot.api.sendMessage(telegramUserId, eff.mensagem!),
          { rateLimitKey: telegramUserId, isGroup: false }
        );
      }
      continue;
    }

    if (eff.type === "side_effect") {
      if (eff.actionType === "create_invite_link" && eff.detail?.invite_link) {
        await withTelegramRetry(
          () =>
            bot.api.sendMessage(
              telegramUserId,
              `Link de acesso gerado: ${String(eff.detail!.invite_link)}`
            ),
          { rateLimitKey: telegramUserId, isGroup: false }
        );
      }
      continue;
    }

    if (eff.type === "flow_finished" && eff.texto) {
      await withTelegramRetry(
        () => bot.api.sendMessage(telegramUserId, eff.texto!),
        { rateLimitKey: telegramUserId, isGroup: false }
      );
    }
  }
}

async function findMatchingTelegramFlow(
  admin: SupabaseClient,
  community: { id: string; workspace_id: string },
  rawText: string
): Promise<{
  id: string;
  nome: string;
  community_id: string | null;
  gatilho: { tipo?: string; comando?: string; palavra_chave?: string; label_botao?: string };
} | null> {
  const clean = rawText.trim().toLowerCase();
  if (!clean) return null;

  const firstTokenRaw = clean.split(/\s+/)[0] ?? "";
  const firstTokenNoBot = firstTokenRaw.includes("@")
    ? firstTokenRaw.split("@")[0]
    : firstTokenRaw;

  const { data: activeFlows } = await admin
    .from("flows")
    .select("id, nome, community_id, gatilho")
    .eq("workspace_id", community.workspace_id)
    .eq("status", "ativo")
    .or(`community_id.eq.${community.id},community_id.is.null`);

  const candidates = (activeFlows ?? []).filter((f) => {
    const g = (f.gatilho ?? {}) as {
      tipo?: string;
      comando?: string;
      palavra_chave?: string;
    };
    if (g.tipo === "comando" && g.comando) {
      const trigger = `/${g.comando.replace(/^\/+/, "").trim().toLowerCase()}`;
      return firstTokenNoBot === trigger;
    }
    if (g.tipo === "palavra_chave" && g.palavra_chave) {
      return clean.includes(g.palavra_chave.trim().toLowerCase());
    }
    return false;
  });

  if (candidates.length === 0) return null;
  const exactComm = candidates.find((c) => c.community_id === community.id);
  return (exactComm ?? candidates[0]) as {
    id: string;
    nome: string;
    community_id: string | null;
    gatilho: { tipo?: string; comando?: string; palavra_chave?: string; label_botao?: string };
  };
}

/**
 * Trata mensagens privadas de fluxo NO PRIVADO DO BOT (nunca salva no inbox).
 * Retorna true quando a mensagem foi consumida por fluxo/deep-link.
 */
export async function handleTelegramPrivateFlowMessage(
  admin: SupabaseClient,
  community: { id: string; workspace_id: string },
  msg: {
    chatId: string;
    userId: string;
    username?: string | null;
    text?: string;
  }
): Promise<boolean> {
  const text = (msg.text ?? "").trim();

  // 1. Deep-link /start fl_... vindo do grupo
  if (text.startsWith("/start")) {
    const param = text.slice(6).trim();
    if (!param) return false;
    const verified = verifyTelegramFlowStartParam(param);
    if (!verified.valid) {
      const bot = await getTelegramBotForCommunity(admin, community.id);
      await bot.api
        .sendMessage(
          msg.chatId,
          "Este link de atendimento expirou ou é inválido. Clique novamente no botão dentro do grupo."
        )
        .catch(() => undefined);
      return true;
    }

    const res = await startFlowSession(admin, {
      workspaceId: community.workspace_id,
      flowId: verified.flowId,
      communityId: community.id,
      platform: "telegram",
      externalUserId: msg.userId,
      username: msg.username,
    });

    if (!res.ok) {
      const bot = await getTelegramBotForCommunity(admin, community.id);
      await bot.api
        .sendMessage(
          msg.chatId,
          res.error || "Não foi possível iniciar o fluxo no momento."
        )
        .catch(() => undefined);
      return true;
    }

    await deliverTelegramFlowEffects(
      admin,
      community.id,
      msg.chatId,
      res.effects,
      res.session?.id
    );
    return true;
  }

  // 2. Verifica se existe sessão em aberto no privado
  const { data: openSession } = await admin
    .from("flow_sessions")
    .select("*")
    .eq("community_id", community.id)
    .eq("plataforma", "telegram")
    .eq("usuario_externo_id", msg.userId)
    .in("estado", ["ativa", "aguardando_evento"])
    .maybeSingle();

  if (!openSession) {
    if (text.toLowerCase() === "/cancelar") {
      const bot = await getTelegramBotForCommunity(admin, community.id);
      await bot.api
        .sendMessage(msg.chatId, "Você não possui nenhum atendimento ativo no momento.")
        .catch(() => undefined);
      return true;
    }

    // 2b. Se enviou /comando ou palavra-chave de fluxo ativo direto no privado, inicia o fluxo agora
    const matchedFlow = await findMatchingTelegramFlow(admin, community, text);
    if (!matchedFlow) return false;

    const res = await startFlowSession(admin, {
      workspaceId: community.workspace_id,
      flowId: matchedFlow.id,
      communityId: community.id,
      platform: "telegram",
      externalUserId: msg.userId,
      username: msg.username,
    });

    if (!res.ok) {
      const bot = await getTelegramBotForCommunity(admin, community.id);
      await bot.api
        .sendMessage(
          msg.chatId,
          res.error || "Não foi possível iniciar o fluxo no momento."
        )
        .catch(() => undefined);
      return true;
    }

    await deliverTelegramFlowEffects(
      admin,
      community.id,
      msg.chatId,
      res.effects,
      res.session?.id
    );
    return true;
  }

  const adv = await advanceFlowSession(admin, {
    sessionId: openSession.id,
    inputText: text,
    cancelRequested: text.toLowerCase() === "/cancelar",
    username: msg.username,
  });

  if (adv.ok) {
    await deliverTelegramFlowEffects(
      admin,
      community.id,
      msg.chatId,
      adv.effects,
      adv.session?.id ?? openSession.id
    );
  }
  return true;
}

/**
 * Trata callback queries dos botões inline de fluxo no Telegram (prefixo fl*).
 */
export async function handleTelegramFlowCallback(
  admin: SupabaseClient,
  community: { id: string; workspace_id: string },
  cq: {
    id: string;
    data: string;
    fromUserId: number;
    username?: string | null;
  }
): Promise<boolean> {
  const data = cq.data;
  if (
    !data.startsWith("flc:") &&
    !data.startsWith("flx:") &&
    !data.startsWith("flb:") &&
    !data.startsWith("flo:") &&
    !data.startsWith("fla:") &&
    !data.startsWith("flp:") &&
    !data.startsWith("flk:") &&
    !data.startsWith("fls:") &&
    !data.startsWith("flm:") &&
    !data.startsWith("flmd:")
  ) {
    return false;
  }

  const bot = await getTelegramBotForCommunity(admin, community.id);
  await bot.api.answerCallbackQuery(cq.id).catch(() => undefined);

  const parts = data.split(":");
  const prefix = parts[0];
  const sessionId = parts[1];
  const extra = parts[2];

  if (!sessionId) return true;

  const { data: session } = await admin
    .from("flow_sessions")
    .select("*")
    .eq("id", sessionId)
    .eq("community_id", community.id)
    .maybeSingle();

  if (!session) return true;
  const row = session as FlowSessionRow;
  if (row.usuario_externo_id !== String(cq.fromUserId)) return true;

  let advInput: Parameters<typeof advanceFlowSession>[1] = {
    sessionId: row.id,
    username: cq.username,
  };

  if (prefix === "flc") {
    advInput.consentAccepted = true;
  } else if (prefix === "flx") {
    advInput.cancelRequested = true;
  } else if (prefix === "flk") {
    advInput.backRequested = true;
  } else if (prefix === "fls") {
    advInput.skipRequested = true;
  } else if (prefix === "flmd") {
    advInput.multiConfirm = true;
  } else if (prefix === "flp") {
    advInput.jaPagueiClicked = true;
  } else if (prefix === "flb") {
    advInput.buttonIndex = Number(extra ?? 0);
  } else if (prefix === "fla") {
    advInput.inputText = extra === "sim" ? "sim" : "nao";
  } else if (prefix === "flo" || prefix === "flm") {
    // Mapeia índice da opção escolhida a partir da definição da versão (ou fallback na tabela flows)
    const { data: versionRow } = await admin
      .from("flow_versions")
      .select("definicao")
      .eq("flow_id", row.flow_id)
      .eq("versao", row.flow_versao)
      .maybeSingle();
    let passos =
      (versionRow?.definicao as {
        passos?: Array<{ id: string; opcoes?: Array<{ valor: string }> }>;
      })?.passos ?? null;
    if (!passos) {
      const { data: flowFallback } = await admin
        .from("flows")
        .select("passos")
        .eq("id", row.flow_id)
        .maybeSingle();
      passos =
        (flowFallback?.passos as Array<{
          id: string;
          opcoes?: Array<{ valor: string }>;
        }>) ?? [];
    }
    const cur = passos.find((p) => p.id === row.passo_atual);
    const chosenOpt = cur?.opcoes?.[Number(extra ?? 0)];
    if (prefix === "flm") {
      advInput = {
        ...advInput,
        multiToggleValue: chosenOpt?.valor ?? "",
      };
    } else {
      advInput = {
        ...advInput,
        inputText: chosenOpt?.valor ?? "",
      };
    }
  }

  const adv = await advanceFlowSession(admin, advInput);
  if (adv.ok) {
    await deliverTelegramFlowEffects(
      admin,
      community.id,
      String(cq.fromUserId),
      adv.effects,
      row.id
    );
  }
  return true;
}

/**
 * Detecta palavra-chave ou comando em grupo Telegram e posta botão t.me/bot?start=...
 * para iniciar a conversa em privacidade no privado do bot.
 */
export async function maybeSendTelegramGroupFlowTrigger(
  admin: SupabaseClient,
  community: { id: string; workspace_id: string },
  input: {
    chatExternalId: string;
    messageExternalId: string;
    content: string;
  }
): Promise<boolean> {
  const matched = await findMatchingTelegramFlow(
    admin,
    community,
    input.content
  );

  if (!matched) return false;

  const startUrl = await getTelegramStartUrlForFlow(
    admin,
    community.id,
    matched.id
  );
  if (!startUrl) return false;

  const g = matched.gatilho ?? {};
  const btnLabel = g.label_botao || "Continuar no privado";
  const kb = new InlineKeyboard().url(btnLabel, startUrl);
  const { chatId, threadId } = parseTelegramChannelRef(input.chatExternalId);
  const bot = await getTelegramBotForCommunity(admin, community.id);

  const flowReplyNumId = parseTelegramNumericMessageId(input.messageExternalId);
  await withTelegramRetry(
    () =>
      bot.api.sendMessage(
        chatId,
        `Para proteger seus dados, este atendimento continua no privado com o bot:`,
        {
          ...(threadId ? { message_thread_id: threadId } : {}),
          ...(flowReplyNumId !== undefined
            ? { reply_parameters: { message_id: flowReplyNumId } }
            : {}),
          reply_markup: kb,
        }
      ),
    { rateLimitKey: chatId, isGroup: true }
  );

  return true;
}
