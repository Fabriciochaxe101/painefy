import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emitEvent } from "@/lib/events";
import { enforcePlanQuota } from "@/lib/billing/saas";
import { decryptSecret, encryptSecret } from "@/lib/security/crypto";
import { validateSafeWebhookUrl } from "@/lib/security/ssrf";
import { getTelegramBotForCommunity } from "@/lib/adapters/telegram";
import {
  executeFlowHttpRequest,
  generatePixQrPngBuffer,
} from "@/lib/flows/http-client";
import {
  FLOW_LIMITS,
  evaluateFlowCondition,
  interpolateFlowTemplate,
  looksLikePaymentCardNumber,
  validateAnswerForQuestion,
  type FlowActionItem,
  type FlowDefinition,
  type FlowStep,
  type PerguntarSubtype,
} from "@/lib/flows/pure";

export {
  evaluateFlowCondition,
  interpolateFlowTemplate,
  looksLikePaymentCardNumber,
  validateAnswerForQuestion,
};

export type FlowSessionEstado =
  | "ativa"
  | "aguardando_evento"
  | "concluida"
  | "expirada"
  | "cancelada"
  | "falhou";

export interface FlowSessionRow {
  id: string;
  workspace_id: string;
  flow_id: string;
  flow_versao: number;
  community_id: string;
  plataforma: "discord" | "telegram";
  usuario_externo_id: string;
  identity_id: string | null;
  estado: FlowSessionEstado;
  passo_atual: string;
  transicoes_count: number;
  tentativas_passo: number;
  vars_cifradas: string | null;
  aguardando_referencia: string | null;
  locked_at: string | null;
  lock_token: string | null;
  expira_em: string;
  vars_expira_em: string | null;
  criado_em: string;
  atualizado_em: string;
  concluido_em: string | null;
}

export type FlowEffect =
  | {
      type: "show_privacy_consent";
      sessionId: string;
      flowId: string;
      versaoAviso: number;
      aviso: string;
    }
  | {
      type: "send_message";
      passoId: string;
      texto: string;
      imagemUrl?: string;
      colunas?: number;
      allowBack?: boolean;
      botoes: Array<{ label: string; nextPasso?: string; index: number }>;
    }
  | {
      type: "ask_input";
      passoId: string;
      chave: string;
      rotulo: string;
      subtipo: PerguntarSubtype;
      erro?: string;
      colunas?: number;
      obrigatorio?: boolean;
      valorPadrao?: string;
      allowBack?: boolean;
      allowSkip?: boolean;
      selectedValues?: string[];
      opcoes: Array<{ label: string; valor: string }>;
      modalGroup?: Array<{
        passoId: string;
        chave: string;
        rotulo: string;
        subtipo: PerguntarSubtype;
        obrigatorio: boolean;
      }>;
    }
  | {
      type: "show_external_charge";
      passoId: string;
      titulo: string;
      texto?: string;
      pixCode?: string;
      qrPngBase64?: string;
      checkoutUrl?: string;
      expiresAt?: string;
      mostrarBotaoJaPaguei: boolean;
    }
  | {
      type: "waiting_event";
      passoId: string;
      evento: string;
      referencia?: string;
      mensagem?: string;
    }
  | {
      type: "side_effect";
      passoId: string;
      actionType: string;
      detail?: Record<string, unknown>;
    }
  | {
      type: "flow_finished";
      status: Exclude<FlowSessionEstado, "ativa" | "aguardando_evento">;
      texto?: string;
    };

export function hashFlowUser(
  workspaceId: string,
  platform: "discord" | "telegram",
  externalUserId: string
): string {
  return crypto
    .createHash("sha256")
    .update(`${workspaceId}:${platform}:${externalUserId}`)
    .digest("hex");
}

export function encryptFlowVars(vars: Record<string, unknown>): string {
  return encryptSecret(JSON.stringify(vars));
}

export function decryptFlowVars(
  cipher: string | null | undefined
): Record<string, unknown> {
  if (!cipher) return {};
  try {
    const raw = decryptSecret(cipher);
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function interpolateObjectTemplate(
  obj: Record<string, unknown>,
  vars: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string") {
      out[k] = interpolateFlowTemplate(v, vars);
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = interpolateObjectTemplate(v as Record<string, unknown>, vars);
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function logFlowStep(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    sessionId: string;
    passo: string;
    tipo: string;
    status:
      | "ok"
      | "erro_validacao"
      | "executado"
      | "aguardando"
      | "expirado"
      | "cancelado"
      | "falhou";
    idempotencyKey?: string | null;
  }
): Promise<boolean> {
  const { error } = await admin.from("flow_session_log").insert({
    workspace_id: input.workspaceId,
    session_id: input.sessionId,
    passo: input.passo,
    tipo: input.tipo,
    status: input.status,
    idempotency_key: input.idempotencyKey ?? null,
  });
  return !error;
}

async function acquireSessionLock(
  admin: SupabaseClient,
  sessionId: string,
  lockToken: string
): Promise<FlowSessionRow | null> {
  const nowIso = new Date().toISOString();
  const staleIso = new Date(Date.now() - 30 * 1000).toISOString();

  const { data } = await admin
    .from("flow_sessions")
    .update({ locked_at: nowIso, lock_token: lockToken })
    .eq("id", sessionId)
    .or(`locked_at.is.null,locked_at.lt.${staleIso}`)
    .select("*")
    .maybeSingle();

  return (data as FlowSessionRow | null) ?? null;
}

async function releaseSessionLock(
  admin: SupabaseClient,
  sessionId: string,
  lockToken: string
): Promise<void> {
  await admin
    .from("flow_sessions")
    .update({ locked_at: null, lock_token: null })
    .eq("id", sessionId)
    .eq("lock_token", lockToken);
}

async function resolveWorkspaceFlowRuntimeSettings(
  admin: SupabaseClient,
  workspaceId: string,
  flowAllowedDomains: string[]
): Promise<{ allowedDomains: string[]; signingSecret: string }> {
  const { data: settings } = await admin
    .from("workspace_flow_settings")
    .select("dominios_permitidos, encrypted_signing_secret")
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  const mergedDomains = Array.from(
    new Set(
      [
        ...((settings?.dominios_permitidos as string[] | undefined) ?? []),
        ...flowAllowedDomains,
      ]
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean)
    )
  );

  let signingSecret = "";
  if (settings?.encrypted_signing_secret) {
    try {
      signingSecret = decryptSecret(String(settings.encrypted_signing_secret));
    } catch {
      signingSecret = "";
    }
  }

  if (!signingSecret) {
    signingSecret = `flsec_${crypto.randomBytes(24).toString("hex")}`;
    await admin.from("workspace_flow_settings").upsert(
      {
        workspace_id: workspaceId,
        dominios_permitidos: mergedDomains,
        encrypted_signing_secret: encryptSecret(signingSecret),
        secret_prefix: signingSecret.slice(0, 12),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "workspace_id" }
    );
  }

  return { allowedDomains: mergedDomains, signingSecret };
}

async function executeSideEffectAction(
  admin: SupabaseClient,
  session: FlowSessionRow,
  passoId: string,
  action: FlowActionItem,
  vars: Record<string, unknown>
): Promise<FlowEffect> {
  if (action.type === "add_role" || action.type === "remove_role") {
    if (session.plataforma === "discord" && action.role_id) {
      const { data: outboxItem } = await admin
        .from("outbox")
        .insert({
          community_id: session.community_id,
          channel_id: null,
          kind: action.type === "add_role" ? "role_add" : "role_remove",
          payload: {
            identity_id: session.identity_id,
            external_user_id: session.usuario_externo_id,
            role_id: action.role_id,
            reason: `Fluxo de conversa (${passoId})`,
          },
          status: "pending",
        })
        .select("id")
        .single();
      return {
        type: "side_effect",
        passoId,
        actionType: action.type,
        detail: { outbox_id: outboxItem?.id ?? null, role_id: action.role_id },
      };
    }
  }

  if (action.type === "send_dm" && action.text) {
    const rendered = interpolateFlowTemplate(action.text, vars);
    if (session.plataforma === "telegram") {
      const { data: outboxItem } = await admin
        .from("outbox")
        .insert({
          community_id: session.community_id,
          channel_id: null,
          kind: "send",
          payload: {
            channel_external_id: session.usuario_externo_id,
            content: rendered.slice(0, 2000),
          },
          status: "pending",
        })
        .select("id")
        .single();
      return {
        type: "side_effect",
        passoId,
        actionType: "send_dm",
        detail: { outbox_id: outboxItem?.id ?? null },
      };
    }
    return {
      type: "side_effect",
      passoId,
      actionType: "send_dm",
      detail: {
        external_user_id: session.usuario_externo_id,
        text: rendered.slice(0, 1900),
      },
    };
  }

  if (action.type === "create_invite_link") {
    if (session.plataforma === "telegram") {
      const { data: comm } = await admin
        .from("communities")
        .select("external_id")
        .eq("id", session.community_id)
        .single();
      if (comm?.external_id) {
        const bot = await getTelegramBotForCommunity(admin, session.community_id);
        const link = await bot.api.createChatInviteLink(comm.external_id, {
          member_limit: 1,
        });
        return {
          type: "side_effect",
          passoId,
          actionType: "create_invite_link",
          detail: { invite_link: link.invite_link },
        };
      }
    } else {
      const { resolveDiscordBotForCommunity } = await import(
        "@/lib/discord/bot-token"
      );
      const resolvedBot = await resolveDiscordBotForCommunity(
        admin,
        session.community_id,
        session.workspace_id
      );
      const { data: ch } = await admin
        .from("channels")
        .select("external_id")
        .eq("community_id", session.community_id)
        .limit(1)
        .maybeSingle();
      if (resolvedBot.ok && ch?.external_id) {
        const invRes = await fetch(
          `https://discord.com/api/v10/channels/${ch.external_id}/invites`,
          {
            method: "POST",
            headers: {
              Authorization: `Bot ${resolvedBot.token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ max_uses: 1, max_age: 86400 }),
          }
        );
        if (invRes.ok) {
          const invJson = (await invRes.json()) as { code?: string };
          return {
            type: "side_effect",
            passoId,
            actionType: "create_invite_link",
            detail: {
              invite_link: invJson.code
                ? `https://discord.gg/${invJson.code}`
                : null,
            },
          };
        }
      }
    }
  }

  if (action.type === "emit_event") {
    await emitEvent(admin, {
      workspaceId: session.workspace_id,
      communityId: session.community_id,
      type: "automation.ran",
      payload: {
        kind: "flow_action",
        flow_id: session.flow_id,
        session_id: session.id,
        passo: passoId,
      },
    });
    return { type: "side_effect", passoId, actionType: "emit_event" };
  }

  if (action.type === "call_webhook" && action.url) {
    const safeCheck = await validateSafeWebhookUrl(action.url);
    if (safeCheck.safe) {
      await fetch(safeCheck.url.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: session.id,
          flow_id: session.flow_id,
          platform: session.plataforma,
          passo: passoId,
        }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => undefined);
    }
    return { type: "side_effect", passoId, actionType: "call_webhook" };
  }

  if (action.type === "create_ticket") {
    const title = action.titulo
      ? interpolateFlowTemplate(action.titulo, vars).slice(0, 140)
      : "Atendimento via Fluxo";
    const { data: ticketRow } = await admin
      .from("tickets")
      .insert({
        workspace_id: session.workspace_id,
        community_id: session.community_id,
        opener_identity_id: session.identity_id,
        title,
        status: "open",
      })
      .select("id")
      .single();

    return {
      type: "side_effect",
      passoId,
      actionType: "create_ticket",
      detail: {
        ticket_id: ticketRow?.id ?? null,
        external_user_id: session.usuario_externo_id,
        title,
      },
    };
  }

  return { type: "side_effect", passoId, actionType: action.type };
}

function resolveDefaultNextStepId(
  def: FlowDefinition,
  currentStepId: string
): string | null {
  const idx = def.passos.findIndex((p) => p.id === currentStepId);
  if (idx < 0 || idx + 1 >= def.passos.length) return null;
  return def.passos[idx + 1].id;
}

function collectModalGroup(
  def: FlowDefinition,
  firstStep: Extract<FlowStep, { tipo: "perguntar" }>
): Array<{
  passoId: string;
  chave: string;
  rotulo: string;
  subtipo: PerguntarSubtype;
  obrigatorio: boolean;
}> | undefined {
  const modalEligible = (s: FlowStep): s is Extract<FlowStep, { tipo: "perguntar" }> =>
    s.tipo === "perguntar" &&
    (s.subtipo === "texto" ||
      s.subtipo === "numero" ||
      s.subtipo === "inteiro" ||
      s.subtipo === "telefone_br" ||
      s.subtipo === "email");

  if (!modalEligible(firstStep)) return undefined;

  const group = [
    {
      passoId: firstStep.id,
      chave: firstStep.chave,
      rotulo: firstStep.rotulo,
      subtipo: firstStep.subtipo,
      obrigatorio: firstStep.obrigatorio,
    },
  ];

  let cur: Extract<FlowStep, { tipo: "perguntar" }> = firstStep;
  while (group.length < 5) {
    const nextId = cur.next_passo ?? resolveDefaultNextStepId(def, cur.id);
    if (!nextId) break;
    const nextStep = def.passos.find((p) => p.id === nextId);
    if (!nextStep || !modalEligible(nextStep)) break;
    group.push({
      passoId: nextStep.id,
      chave: nextStep.chave,
      rotulo: nextStep.rotulo,
      subtipo: nextStep.subtipo,
      obrigatorio: nextStep.obrigatorio,
    });
    cur = nextStep;
  }

  return group.length > 1 ? group : undefined;
}

export async function startFlowSession(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    flowId: string;
    communityId: string;
    platform: "discord" | "telegram";
    externalUserId: string;
    identityId?: string | null;
    username?: string | null;
    channelExternalId?: string | null;
    roleIds?: string[];
  }
): Promise<{
  ok: boolean;
  session?: FlowSessionRow;
  effects: FlowEffect[];
  error?: string;
}> {
  const quota = await enforcePlanQuota(admin, input.workspaceId, "flow_session");
  if (!quota.allowed) {
    return { ok: false, effects: [], error: quota.error };
  }

  const { data: flow } = await admin
    .from("flows")
    .select("*")
    .eq("id", input.flowId)
    .eq("workspace_id", input.workspaceId)
    .maybeSingle();

  if (!flow || flow.status !== "ativo") {
    return {
      ok: false,
      effects: [],
      error: "Fluxo não encontrado ou pausado no momento.",
    };
  }

  const { data: versionRow } = await admin
    .from("flow_versions")
    .select("definicao, versao")
    .eq("flow_id", flow.id)
    .eq("versao", flow.versao)
    .maybeSingle();

  const definition = (versionRow?.definicao ?? {
    nome: flow.nome,
    descricao: flow.descricao,
    gatilho: flow.gatilho,
    passos: flow.passos,
    config: flow.config,
  }) as FlowDefinition;

  if (!definition.passos || definition.passos.length === 0) {
    return { ok: false, effects: [], error: "Fluxo sem passos configurados." };
  }

  // Validação de escopo (plataforma, canal, cargo)
  const cfgPlatforms = definition.config?.plataformas ?? [];
  if (cfgPlatforms.length > 0 && !cfgPlatforms.includes(input.platform)) {
    return {
      ok: false,
      effects: [],
      error: `Este fluxo está restrito à(s) plataforma(s): ${cfgPlatforms.join(", ")}.`,
    };
  }
  const cfgChannels = definition.config?.canais_permitidos ?? [];
  if (cfgChannels.length > 0 && input.channelExternalId) {
    if (!cfgChannels.includes(input.channelExternalId)) {
      return {
        ok: false,
        effects: [],
        error: "Este fluxo não está liberado neste canal.",
      };
    }
  }
  const cfgRoles = definition.config?.cargos_permitidos ?? [];
  if (cfgRoles.length > 0 && input.platform === "discord" && input.roleIds) {
    if (!input.roleIds.some((r) => cfgRoles.includes(r))) {
      return {
        ok: false,
        effects: [],
        error: "Você não possui o cargo necessário para iniciar este fluxo.",
      };
    }
  }

  // Expira sessões vencidas desse usuário antes de validar unicidade/taxa
  const nowIso = new Date().toISOString();
  await admin
    .from("flow_sessions")
    .update({
      estado: "expirada",
      vars_cifradas: null,
      concluido_em: nowIso,
      atualizado_em: nowIso,
    })
    .eq("community_id", input.communityId)
    .eq("usuario_externo_id", input.externalUserId)
    .in("estado", ["ativa", "aguardando_evento"])
    .lte("expira_em", nowIso);

  // Checa limite por hora por usuário
  const maxPerHour = Number(
    definition.config?.max_inicios_por_usuario_hora ??
      FLOW_LIMITS.defaultMaxStartsPerHour
  );
  const oneHourAgoIso = new Date(Date.now() - 3600 * 1000).toISOString();
  const { count: recentStarts } = await admin
    .from("flow_sessions")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", input.workspaceId)
    .eq("flow_id", flow.id)
    .eq("usuario_externo_id", input.externalUserId)
    .gte("criado_em", oneHourAgoIso);

  if ((recentStarts ?? 0) >= maxPerHour) {
    return {
      ok: false,
      effects: [],
      error:
        "Você atingiu o limite temporário de tentativas para este fluxo. Aguarde antes de iniciar novamente.",
    };
  }

  // Verifica sessão já em aberto
  const { data: openSession } = await admin
    .from("flow_sessions")
    .select("*")
    .eq("community_id", input.communityId)
    .eq("usuario_externo_id", input.externalUserId)
    .in("estado", ["ativa", "aguardando_evento"])
    .maybeSingle();

  if (openSession) {
    if (definition.config?.permitir_multiplas_sessoes) {
      await admin
        .from("flow_sessions")
        .update({
          estado: "cancelada",
          vars_cifradas: null,
          concluido_em: nowIso,
          atualizado_em: nowIso,
        })
        .eq("id", (openSession as FlowSessionRow).id);
    } else {
      return {
        ok: false,
        session: openSession as FlowSessionRow,
        effects: [],
        error:
          "Você já tem um atendimento em andamento. Responda a etapa atual ou envie /cancelar para recomeçar.",
      };
    }
  }

  const timeoutMin = Number(
    definition.config?.timeout_minutos ?? FLOW_LIMITS.defaultTimeoutMinutes
  );
  const retentionHours = Number(
    definition.config?.retencao_horas ?? FLOW_LIMITS.defaultRetentionHours
  );
  const expiraEm = new Date(Date.now() + timeoutMin * 60 * 1000).toISOString();
  const varsExpiraEm = new Date(
    Date.now() + retentionHours * 3600 * 1000
  ).toISOString();

  // Verifica consentimento de privacidade caso obrigatório
  const consentRequired = definition.config?.consentimento_obrigatorio !== false;
  const userHash = hashFlowUser(
    input.workspaceId,
    input.platform,
    input.externalUserId
  );
  let hasConsent = !consentRequired;
  if (consentRequired) {
    const { data: consentRow } = await admin
      .from("flow_consents")
      .select("id")
      .eq("workspace_id", input.workspaceId)
      .eq("flow_id", flow.id)
      .eq("usuario_hash", userHash)
      .eq("versao_aviso", flow.versao)
      .maybeSingle();
    hasConsent = Boolean(consentRow);
  }

  const firstStepId = hasConsent ? definition.passos[0].id : "__consent__";

  const { data: created, error: createErr } = await admin
    .from("flow_sessions")
    .insert({
      workspace_id: input.workspaceId,
      flow_id: flow.id,
      flow_versao: flow.versao,
      community_id: input.communityId,
      plataforma: input.platform,
      usuario_externo_id: input.externalUserId,
      identity_id: input.identityId ?? null,
      estado: "ativa",
      passo_atual: firstStepId,
      transicoes_count: 0,
      tentativas_passo: 0,
      vars_cifradas: encryptFlowVars({}),
      expira_em: expiraEm,
      vars_expira_em: varsExpiraEm,
    })
    .select("*")
    .single();

  if (createErr || !created) {
    return {
      ok: false,
      effects: [],
      error: "Não foi possível iniciar o fluxo no momento.",
    };
  }

  await emitEvent(admin, {
    workspaceId: input.workspaceId,
    communityId: input.communityId,
    type: "flow.started",
    payload: {
      flow_id: flow.id,
      flow_versao: flow.versao,
      session_id: created.id,
      platform: input.platform,
    },
  });

  if (!hasConsent) {
    return {
      ok: true,
      session: created as FlowSessionRow,
      effects: [
        {
          type: "show_privacy_consent",
          sessionId: created.id,
          flowId: flow.id,
          versaoAviso: flow.versao,
          aviso:
            definition.config?.aviso_privacidade ||
            "Ao continuar, você concorda com o uso dos seus dados exclusivamente para processar este fluxo.",
        },
      ],
    };
  }

  // Avança automaticamente pelos primeiros passos até precisar de entrada humana
  return advanceFlowSession(admin, {
    sessionId: created.id,
    username: input.username,
    initialStart: true,
  });
}

export async function advanceFlowSession(
  admin: SupabaseClient,
  input: {
    sessionId: string;
    inputText?: string;
    modalAnswers?: Record<string, string>;
    buttonIndex?: number;
    consentAccepted?: boolean;
    cancelRequested?: boolean;
    backRequested?: boolean;
    skipRequested?: boolean;
    restartRequested?: boolean;
    multiToggleValue?: string;
    multiConfirm?: boolean;
    jaPagueiClicked?: boolean;
    username?: string | null;
    initialStart?: boolean;
  }
): Promise<{
  ok: boolean;
  busy?: boolean;
  session?: FlowSessionRow;
  effects: FlowEffect[];
  error?: string;
}> {
  const lockToken = crypto.randomUUID();
  const session = await acquireSessionLock(admin, input.sessionId, lockToken);
  if (!session) {
    return {
      ok: false,
      busy: true,
      effects: [],
      error: "Sessão em processamento simultâneo. Tente novamente em instantes.",
    };
  }

  try {
    const nowIso = new Date().toISOString();

    if (
      session.estado !== "ativa" &&
      session.estado !== "aguardando_evento"
    ) {
      return {
        ok: true,
        session,
        effects: [
          {
            type: "flow_finished",
            status: session.estado,
          },
        ],
      };
    }

    // Cancelamento imediato pelo usuário
    if (
      input.cancelRequested ||
      input.inputText?.trim().toLowerCase() === "/cancelar"
    ) {
      const { data: canceled } = await admin
        .from("flow_sessions")
        .update({
          estado: "cancelada",
          vars_cifradas: null,
          concluido_em: nowIso,
          atualizado_em: nowIso,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      await logFlowStep(admin, {
        workspaceId: session.workspace_id,
        sessionId: session.id,
        passo: session.passo_atual,
        tipo: "cancelamento",
        status: "cancelado",
      });

      return {
        ok: true,
        session: (canceled as FlowSessionRow | null) ?? session,
        effects: [
          {
            type: "flow_finished",
            status: "cancelada",
            texto: "Fluxo cancelado e respostas descartadas.",
          },
        ],
      };
    }

    // Timeout de sessão
    if (new Date(session.expira_em).getTime() <= Date.now()) {
      const { data: expired } = await admin
        .from("flow_sessions")
        .update({
          estado: "expirada",
          vars_cifradas: null,
          concluido_em: nowIso,
          atualizado_em: nowIso,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      await logFlowStep(admin, {
        workspaceId: session.workspace_id,
        sessionId: session.id,
        passo: session.passo_atual,
        tipo: "timeout",
        status: "expirado",
      });
      await emitEvent(admin, {
        workspaceId: session.workspace_id,
        communityId: session.community_id,
        type: "flow.expired",
        payload: {
          flow_id: session.flow_id,
          session_id: session.id,
          platform: session.plataforma,
        },
      });

      return {
        ok: true,
        session: (expired as FlowSessionRow | null) ?? session,
        effects: [
          {
            type: "flow_finished",
            status: "expirada",
            texto: "Este fluxo expirou por inatividade.",
          },
        ],
      };
    }

    // Carrega versão imutável publicada (com fallback auto-reparador caso flow_versions tenha falhado antes)
    const { data: versionRow } = await admin
      .from("flow_versions")
      .select("definicao")
      .eq("flow_id", session.flow_id)
      .eq("versao", session.flow_versao)
      .maybeSingle();

    let definition = versionRow?.definicao as FlowDefinition | undefined;
    if (!definition?.passos?.length) {
      const { data: fallbackFlow } = await admin
        .from("flows")
        .select("*")
        .eq("id", session.flow_id)
        .eq("workspace_id", session.workspace_id)
        .maybeSingle();

      if (fallbackFlow && Array.isArray(fallbackFlow.passos) && fallbackFlow.passos.length > 0) {
        definition = {
          nome: fallbackFlow.nome,
          descricao: fallbackFlow.descricao ?? "",
          gatilho: fallbackFlow.gatilho,
          passos: fallbackFlow.passos,
          config: fallbackFlow.config,
        } as FlowDefinition;

        // Auto-repara flow_versions para execuções e callbacks futuros
        try {
          await admin.from("flow_versions").upsert(
            {
              flow_id: fallbackFlow.id,
              workspace_id: fallbackFlow.workspace_id,
              versao: session.flow_versao,
              definicao: definition,
            },
            { onConflict: "flow_id,versao" }
          );
        } catch {
          // Segue execução mesmo se auto-reparo falhar
        }
      }
    }

    if (!definition?.passos?.length) {
      throw new Error("Definição publicada do fluxo não encontrada.");
    }

    const vars = decryptFlowVars(session.vars_cifradas);
    const effects: FlowEffect[] = [];
    let currentPassoId = session.passo_atual;
    let transitions = session.transicoes_count;
    let tentativas = session.tentativas_passo;
    let waitingState: FlowSessionEstado = session.estado;
    let aguardandoRef = session.aguardando_referencia;
    let nextTimeoutAt = session.expira_em;

    const getHistory = (): string[] =>
      Array.isArray(vars.__history) ? (vars.__history as string[]) : [];
    const pushHistory = (stepId: string) => {
      const h = getHistory();
      if (h[h.length - 1] !== stepId) {
        vars.__history = [...h.slice(-29), stepId];
      }
    };
    const popHistory = (): string | undefined => {
      const h = [...getHistory()];
      const prev = h.pop();
      vars.__history = h;
      return prev;
    };
    const canGoBack = () =>
      definition.config?.permitir_voltar !== false && getHistory().length > 0;

    const trimmedCmd = input.inputText?.trim().toLowerCase() ?? "";
    const isRestartCmd =
      Boolean(input.restartRequested) || trimmedCmd === "/reiniciar";
    const isBackCmd = Boolean(input.backRequested) || trimmedCmd === "/voltar";
    const isSkipCmd = Boolean(input.skipRequested) || trimmedCmd === "/pular";

    // 1. Tratamento de consentimento de privacidade
    if (currentPassoId === "__consent__") {
      if (!input.consentAccepted) {
        return {
          ok: true,
          session,
          effects: [
            {
              type: "show_privacy_consent",
              sessionId: session.id,
              flowId: session.flow_id,
              versaoAviso: session.flow_versao,
              aviso:
                definition.config?.aviso_privacidade ||
                "Confirme para continuar.",
            },
          ],
        };
      }

      const userHash = hashFlowUser(
        session.workspace_id,
        session.plataforma,
        session.usuario_externo_id
      );
      await admin.from("flow_consents").insert({
        workspace_id: session.workspace_id,
        flow_id: session.flow_id,
        usuario_hash: userHash,
        versao_aviso: session.flow_versao,
      });
      await logFlowStep(admin, {
        workspaceId: session.workspace_id,
        sessionId: session.id,
        passo: "__consent__",
        tipo: "consentimento",
        status: "ok",
      });

      currentPassoId = definition.passos[0].id;
    } else if (!input.initialStart && isRestartCmd) {
      if (definition.config?.permitir_reiniciar === false) {
        effects.push({
          type: "send_message",
          passoId: currentPassoId,
          texto: "Não é permitido reiniciar este fluxo no meio do atendimento.",
          botoes: [],
        });
        return { ok: true, session, effects };
      }
      for (const k of Object.keys(vars)) {
        delete vars[k];
      }
      tentativas = 0;
      currentPassoId = definition.passos[0].id;
    } else if (!input.initialStart && isBackCmd) {
      const prevId =
        definition.config?.permitir_voltar !== false ? popHistory() : undefined;
      if (!prevId) {
        const curStep = definition.passos.find((p) => p.id === currentPassoId);
        if (curStep?.tipo === "perguntar") {
          effects.push({
            type: "ask_input",
            passoId: curStep.id,
            chave: curStep.chave,
            rotulo: interpolateFlowTemplate(curStep.rotulo, vars),
            subtipo: curStep.subtipo,
            colunas: curStep.colunas ?? 1,
            obrigatorio: curStep.obrigatorio,
            valorPadrao: curStep.valor_padrao,
            allowBack: false,
            allowSkip: !curStep.obrigatorio,
            selectedValues: Array.isArray(vars[`__sel_${curStep.id}`])
              ? (vars[`__sel_${curStep.id}`] as string[])
              : [],
            erro: "Você já está na primeira etapa (ou voltar está desabilitado).",
            opcoes: curStep.opcoes,
            modalGroup: collectModalGroup(definition, curStep),
          });
        } else {
          effects.push({
            type: "send_message",
            passoId: currentPassoId,
            texto: "Não há etapa anterior para voltar.",
            botoes: [],
          });
        }
        return { ok: true, session, effects };
      }
      tentativas = 0;
      currentPassoId = prevId;
    } else if (!input.initialStart) {
      // 2. Processa entrada do usuário para o passo que estava aguardando
      const waitingStep = definition.passos.find((p) => p.id === currentPassoId);
      if (!waitingStep) {
        throw new Error(`Passo atual "${currentPassoId}" não encontrado.`);
      }

      if (waitingStep.tipo === "perguntar") {
        // Pular pergunta opcional (/pular ou botão Pular)
        if (isSkipCmd) {
          if (waitingStep.obrigatorio) {
            effects.push({
              type: "ask_input",
              passoId: waitingStep.id,
              chave: waitingStep.chave,
              rotulo: interpolateFlowTemplate(waitingStep.rotulo, vars),
              subtipo: waitingStep.subtipo,
              colunas: waitingStep.colunas ?? 1,
              obrigatorio: true,
              valorPadrao: waitingStep.valor_padrao,
              allowBack: canGoBack(),
              allowSkip: false,
              erro: "Esta pergunta é obrigatória e não pode ser pulada.",
              opcoes: waitingStep.opcoes,
              modalGroup: collectModalGroup(definition, waitingStep),
            });
            return { ok: true, session, effects };
          }
          vars[waitingStep.chave] = waitingStep.valor_padrao?.trim() ?? "";
          delete vars[`__sel_${waitingStep.id}`];
          pushHistory(waitingStep.id);
          tentativas = 0;
          await logFlowStep(admin, {
            workspaceId: session.workspace_id,
            sessionId: session.id,
            passo: waitingStep.id,
            tipo: "perguntar",
            status: "ok",
          });
          currentPassoId =
            waitingStep.next_passo ??
            resolveDefaultNextStepId(definition, waitingStep.id) ??
            "__end__";
        } else if (
          waitingStep.subtipo === "multi_escolha" &&
          (input.multiToggleValue !== undefined || input.multiConfirm)
        ) {
          const selKey = `__sel_${waitingStep.id}`;
          let selected = Array.isArray(vars[selKey])
            ? [...(vars[selKey] as string[])]
            : [];
          if (input.multiToggleValue !== undefined) {
            const val = input.multiToggleValue;
            if (selected.includes(val)) {
              selected = selected.filter((v) => v !== val);
            } else {
              selected.push(val);
            }
            vars[selKey] = selected;
            await admin
              .from("flow_sessions")
              .update({
                vars_cifradas: encryptFlowVars(vars),
                atualizado_em: nowIso,
              })
              .eq("id", session.id);
            effects.push({
              type: "ask_input",
              passoId: waitingStep.id,
              chave: waitingStep.chave,
              rotulo: interpolateFlowTemplate(waitingStep.rotulo, vars),
              subtipo: waitingStep.subtipo,
              colunas: waitingStep.colunas ?? 1,
              obrigatorio: waitingStep.obrigatorio,
              valorPadrao: waitingStep.valor_padrao,
              allowBack: canGoBack(),
              allowSkip: !waitingStep.obrigatorio,
              selectedValues: selected,
              opcoes: waitingStep.opcoes,
            });
            return { ok: true, session, effects };
          }

          // Confirmação da seleção múltipla
          if (selected.length === 0 && waitingStep.obrigatorio) {
            effects.push({
              type: "ask_input",
              passoId: waitingStep.id,
              chave: waitingStep.chave,
              rotulo: interpolateFlowTemplate(waitingStep.rotulo, vars),
              subtipo: waitingStep.subtipo,
              colunas: waitingStep.colunas ?? 1,
              obrigatorio: waitingStep.obrigatorio,
              valorPadrao: waitingStep.valor_padrao,
              allowBack: canGoBack(),
              allowSkip: false,
              selectedValues: [],
              erro: "Selecione pelo menos uma opção antes de confirmar.",
              opcoes: waitingStep.opcoes,
            });
            return { ok: true, session, effects };
          }
          vars[waitingStep.chave] =
            selected.length > 0
              ? selected.join(",")
              : (waitingStep.valor_padrao?.trim() ?? "");
          delete vars[selKey];
          pushHistory(waitingStep.id);
          tentativas = 0;
          await logFlowStep(admin, {
            workspaceId: session.workspace_id,
            sessionId: session.id,
            passo: waitingStep.id,
            tipo: "perguntar",
            status: "ok",
          });
          currentPassoId =
            waitingStep.next_passo ??
            resolveDefaultNextStepId(definition, waitingStep.id) ??
            "__end__";
        } else if (input.modalAnswers && Object.keys(input.modalAnswers).length > 0) {
          let cursorStep: FlowStep | undefined = waitingStep;
          while (cursorStep && cursorStep.tipo === "perguntar") {
            const rawVal = input.modalAnswers[cursorStep.chave];
            if (rawVal === undefined) break;
            const check = validateAnswerForQuestion(cursorStep, rawVal);
            if (!check.ok) {
              tentativas += 1;
              await logFlowStep(admin, {
                workspaceId: session.workspace_id,
                sessionId: session.id,
                passo: cursorStep.id,
                tipo: "perguntar",
                status: "erro_validacao",
              });
              if (tentativas >= cursorStep.max_tentativas) {
                await admin
                  .from("flow_sessions")
                  .update({
                    estado: "falhou",
                    vars_cifradas: null,
                    tentativas_passo: tentativas,
                    concluido_em: nowIso,
                    atualizado_em: nowIso,
                  })
                  .eq("id", session.id);
                return {
                  ok: true,
                  effects: [
                    {
                      type: "flow_finished",
                      status: "falhou",
                      texto:
                        "Número máximo de tentativas excedido neste passo. Tente iniciar novamente.",
                    },
                  ],
                };
              }
              await admin
                .from("flow_sessions")
                .update({ tentativas_passo: tentativas, atualizado_em: nowIso })
                .eq("id", session.id);
              effects.push({
                type: "ask_input",
                passoId: cursorStep.id,
                chave: cursorStep.chave,
                rotulo: cursorStep.rotulo,
                subtipo: cursorStep.subtipo,
                erro: check.error,
                opcoes: cursorStep.opcoes,
                modalGroup: collectModalGroup(definition, cursorStep),
              });
              return { ok: true, session, effects };
            }

            vars[cursorStep.chave] = check.value;
            await logFlowStep(admin, {
              workspaceId: session.workspace_id,
              sessionId: session.id,
              passo: cursorStep.id,
              tipo: "perguntar",
              status: "ok",
            });
            const nextId: string | null =
              cursorStep.next_passo ??
              resolveDefaultNextStepId(definition, cursorStep.id);
            tentativas = 0;
            if (!nextId) {
              currentPassoId = "__end__";
              break;
            }
            currentPassoId = nextId;
            cursorStep = definition.passos.find((p) => p.id === nextId);
          }
        } else if (input.inputText !== undefined) {
          const check = validateAnswerForQuestion(waitingStep, input.inputText);
          if (!check.ok) {
            tentativas += 1;
            await logFlowStep(admin, {
              workspaceId: session.workspace_id,
              sessionId: session.id,
              passo: waitingStep.id,
              tipo: "perguntar",
              status: "erro_validacao",
            });
            if (tentativas >= waitingStep.max_tentativas) {
              await admin
                .from("flow_sessions")
                .update({
                  estado: "falhou",
                  vars_cifradas: null,
                  tentativas_passo: tentativas,
                  concluido_em: nowIso,
                  atualizado_em: nowIso,
                })
                .eq("id", session.id);
              return {
                ok: true,
                effects: [
                  {
                    type: "flow_finished",
                    status: "falhou",
                    texto:
                      "Número máximo de tentativas excedido. Inicie o fluxo novamente se precisar.",
                  },
                ],
              };
            }
            await admin
              .from("flow_sessions")
              .update({ tentativas_passo: tentativas, atualizado_em: nowIso })
              .eq("id", session.id);
            effects.push({
              type: "ask_input",
              passoId: waitingStep.id,
              chave: waitingStep.chave,
              rotulo: interpolateFlowTemplate(waitingStep.rotulo, vars),
              subtipo: waitingStep.subtipo,
              erro: check.error,
              colunas: waitingStep.colunas ?? 1,
              obrigatorio: waitingStep.obrigatorio,
              valorPadrao: waitingStep.valor_padrao,
              allowBack: canGoBack(),
              allowSkip: !waitingStep.obrigatorio,
              selectedValues: Array.isArray(vars[`__sel_${waitingStep.id}`])
                ? (vars[`__sel_${waitingStep.id}`] as string[])
                : [],
              opcoes: waitingStep.opcoes,
              modalGroup: collectModalGroup(definition, waitingStep),
            });
            return { ok: true, session, effects };
          }

          vars[waitingStep.chave] = check.value;
          delete vars[`__sel_${waitingStep.id}`];
          pushHistory(waitingStep.id);
          tentativas = 0;
          await logFlowStep(admin, {
            workspaceId: session.workspace_id,
            sessionId: session.id,
            passo: waitingStep.id,
            tipo: "perguntar",
            status: "ok",
          });
          currentPassoId =
            waitingStep.next_passo ??
            resolveDefaultNextStepId(definition, waitingStep.id) ??
            "__end__";
        } else {
          effects.push({
            type: "ask_input",
            passoId: waitingStep.id,
            chave: waitingStep.chave,
            rotulo: interpolateFlowTemplate(waitingStep.rotulo, vars),
            subtipo: waitingStep.subtipo,
            colunas: waitingStep.colunas ?? 1,
            obrigatorio: waitingStep.obrigatorio,
            valorPadrao: waitingStep.valor_padrao,
            allowBack: canGoBack(),
            allowSkip: !waitingStep.obrigatorio,
            selectedValues: Array.isArray(vars[`__sel_${waitingStep.id}`])
              ? (vars[`__sel_${waitingStep.id}`] as string[])
              : [],
            opcoes: waitingStep.opcoes,
            modalGroup: collectModalGroup(definition, waitingStep),
          });
          return { ok: true, session, effects };
        }
      } else if (waitingStep.tipo === "mensagem" && waitingStep.botoes.length > 0) {
        const chosen =
          input.buttonIndex !== undefined
            ? waitingStep.botoes[input.buttonIndex]
            : waitingStep.botoes[0];
        if (!chosen) {
          effects.push({
            type: "send_message",
            passoId: waitingStep.id,
            texto: interpolateFlowTemplate(waitingStep.texto, vars),
            imagemUrl: waitingStep.imagem_url,
            colunas: waitingStep.colunas ?? 1,
            allowBack: canGoBack(),
            botoes: waitingStep.botoes.map((b, index) => ({
              label: b.label,
              nextPasso: b.next_passo,
              index,
            })),
          });
          return { ok: true, session, effects };
        }
        vars[`btn_${waitingStep.id}`] = chosen.label;
        pushHistory(waitingStep.id);
        currentPassoId =
          chosen.next_passo ??
          waitingStep.next_passo ??
          resolveDefaultNextStepId(definition, waitingStep.id) ??
          "__end__";
      } else if (waitingStep.tipo === "mostrar_cobranca_externa") {
        if (input.jaPagueiClicked) {
          currentPassoId =
            waitingStep.ja_paguei_passo ??
            waitingStep.next_passo ??
            resolveDefaultNextStepId(definition, waitingStep.id) ??
            "__end__";
        } else {
          currentPassoId =
            waitingStep.next_passo ??
            resolveDefaultNextStepId(definition, waitingStep.id) ??
            "__end__";
        }
      } else if (waitingStep.tipo === "aguardar_evento") {
        if (input.jaPagueiClicked) {
          effects.push({
            type: "waiting_event",
            passoId: waitingStep.id,
            evento: waitingStep.evento,
            referencia: aguardandoRef ?? undefined,
            mensagem:
              "Ainda estamos aguardando a confirmação automática do sistema externo. Assim que o pagamento for confirmado, avançaremos automaticamente por aqui.",
          });
          return { ok: true, session, effects };
        }
      }
    }

    // 3. Loop automático da máquina de estados até pausar para o usuário ou encerrar
    while (currentPassoId !== "__end__") {
      transitions += 1;
      if (transitions > FLOW_LIMITS.maxTransitionsPerSession) {
        await admin
          .from("flow_sessions")
          .update({
            estado: "falhou",
            vars_cifradas: null,
            transicoes_count: transitions,
            concluido_em: nowIso,
            atualizado_em: nowIso,
          })
          .eq("id", session.id);
        await logFlowStep(admin, {
          workspaceId: session.workspace_id,
          sessionId: session.id,
          passo: currentPassoId,
          tipo: "anti_loop",
          status: "falhou",
        });
        effects.push({
          type: "flow_finished",
          status: "falhou",
          texto: "Fluxo interrompido por atingir o limite máximo de transições.",
        });
        return { ok: true, effects };
      }

      const step = definition.passos.find((p) => p.id === currentPassoId);
      if (!step) {
        throw new Error(`Passo "${currentPassoId}" inexistente na definição.`);
      }

      if (step.tipo === "mensagem") {
        const rendered = interpolateFlowTemplate(step.texto, vars);
        effects.push({
          type: "send_message",
          passoId: step.id,
          texto: rendered,
          imagemUrl: step.imagem_url,
          colunas: step.colunas ?? 1,
          allowBack: canGoBack(),
          botoes: step.botoes.map((b, index) => ({
            label: b.label,
            nextPasso: b.next_passo,
            index,
          })),
        });
        await logFlowStep(admin, {
          workspaceId: session.workspace_id,
          sessionId: session.id,
          passo: step.id,
          tipo: "mensagem",
          status: "ok",
        });

        if (step.botoes.length > 0) {
          waitingState = "ativa";
          break;
        }
        currentPassoId =
          step.next_passo ??
          resolveDefaultNextStepId(definition, step.id) ??
          "__end__";
        continue;
      }

      if (step.tipo === "perguntar") {
        effects.push({
          type: "ask_input",
          passoId: step.id,
          chave: step.chave,
          rotulo: interpolateFlowTemplate(step.rotulo, vars),
          subtipo: step.subtipo,
          colunas: step.colunas ?? 1,
          obrigatorio: step.obrigatorio,
          valorPadrao: step.valor_padrao,
          allowBack: canGoBack(),
          allowSkip: !step.obrigatorio,
          selectedValues: Array.isArray(vars[`__sel_${step.id}`])
            ? (vars[`__sel_${step.id}`] as string[])
            : [],
          opcoes: step.opcoes,
          modalGroup: collectModalGroup(definition, step),
        });
        waitingState = "ativa";
        break;
      }

      if (step.tipo === "condicao") {
        const result = evaluateFlowCondition(step, vars);
        await logFlowStep(admin, {
          workspaceId: session.workspace_id,
          sessionId: session.id,
          passo: step.id,
          tipo: "condicao",
          status: "ok",
        });
        currentPassoId = result ? step.then_passo : step.else_passo;
        continue;
      }

      if (step.tipo === "requisicao_http") {
        // Idempotência garantida por (session_id, passo, status = 'executado')
        const canRun = await logFlowStep(admin, {
          workspaceId: session.workspace_id,
          sessionId: session.id,
          passo: step.id,
          tipo: "requisicao_http",
          status: "executado",
          idempotencyKey: `http_${session.id}_${step.id}`,
        });

        if (canRun) {
          const { allowedDomains, signingSecret } =
            await resolveWorkspaceFlowRuntimeSettings(
              admin,
              session.workspace_id,
              definition.config?.dominios_permitidos ?? []
            );

          try {
            const resp = await executeFlowHttpRequest({
              url: step.url,
              allowedDomains,
              signingSecret,
              bodyTemplate: interpolateObjectTemplate(step.body_template, vars),
              contract: {
                session_id: session.id,
                flow_id: session.flow_id,
                platform: session.plataforma,
                user: {
                  platform_id: session.usuario_externo_id,
                  username: input.username ?? null,
                },
                answers: vars,
                idempotency_key: `flow_${session.id}_${step.id}`,
              },
            });

            if (!resp.ok) {
              vars.http_error_code = resp.error_code;
              vars.http_user_message = resp.user_message;
              if (step.erro_passo) {
                currentPassoId = step.erro_passo;
                continue;
              }
              effects.push({
                type: "flow_finished",
                status: "falhou",
                texto: resp.user_message,
              });
              await admin
                .from("flow_sessions")
                .update({
                  estado: "falhou",
                  vars_cifradas: null,
                  transicoes_count: transitions,
                  concluido_em: nowIso,
                  atualizado_em: nowIso,
                })
                .eq("id", session.id);
              return { ok: true, effects };
            }

            const map = step.output_map ?? {};
            vars[map.reference || "reference"] = resp.reference;
            if (resp.pix_code) vars[map.pix_code || "pix_code"] = resp.pix_code;
            if (resp.checkout_url) {
              vars[map.checkout_url || "checkout_url"] = resp.checkout_url;
            }
            if (resp.expires_at) {
              vars[map.expires_at || "expires_at"] = resp.expires_at;
            }
            if (resp.message) vars[map.message || "message"] = resp.message;
          } catch (err) {
            vars.http_user_message =
              err instanceof Error
                ? err.message
                : "Erro ao comunicar com sistema externo.";
            if (step.erro_passo) {
              currentPassoId = step.erro_passo;
              continue;
            }
            effects.push({
              type: "flow_finished",
              status: "falhou",
              texto: String(vars.http_user_message),
            });
            await admin
              .from("flow_sessions")
              .update({
                estado: "falhou",
                vars_cifradas: null,
                transicoes_count: transitions,
                concluido_em: nowIso,
                atualizado_em: nowIso,
              })
              .eq("id", session.id);
            return { ok: true, effects };
          }
        }

        currentPassoId =
          step.next_passo ??
          resolveDefaultNextStepId(definition, step.id) ??
          "__end__";
        continue;
      }

      if (step.tipo === "mostrar_cobranca_externa") {
        const pixCode =
          typeof vars[step.pix_code_var || "pix_code"] === "string"
            ? String(vars[step.pix_code_var || "pix_code"])
            : undefined;
        const checkoutUrl =
          typeof vars[step.checkout_url_var || "checkout_url"] === "string"
            ? String(vars[step.checkout_url_var || "checkout_url"])
            : undefined;
        const expiresAt =
          typeof vars[step.expires_at_var || "expires_at"] === "string"
            ? String(vars[step.expires_at_var || "expires_at"])
            : undefined;

        let qrPngBase64: string | undefined;
        if (pixCode) {
          const buf = await generatePixQrPngBuffer(pixCode);
          qrPngBase64 = buf.toString("base64");
        }

        effects.push({
          type: "show_external_charge",
          passoId: step.id,
          titulo: step.titulo || "Pagamento externo",
          texto: step.texto ? interpolateFlowTemplate(step.texto, vars) : undefined,
          pixCode,
          qrPngBase64,
          checkoutUrl,
          expiresAt,
          mostrarBotaoJaPaguei: step.mostrar_botao_ja_paguei !== false,
        });

        await logFlowStep(admin, {
          workspaceId: session.workspace_id,
          sessionId: session.id,
          passo: step.id,
          tipo: "mostrar_cobranca_externa",
          status: "ok",
        });

        const nextId =
          step.next_passo ??
          resolveDefaultNextStepId(definition, step.id);
        const nextStep = nextId
          ? definition.passos.find((p) => p.id === nextId)
          : undefined;

        // Se o próximo passo já for aguardar_evento, entra nele imediatamente
        if (nextStep && nextStep.tipo === "aguardar_evento") {
          currentPassoId = nextStep.id;
          continue;
        }

        if (step.mostrar_botao_ja_paguei !== false && nextId) {
          waitingState = "ativa";
          break;
        }
        currentPassoId = nextId ?? "__end__";
        continue;
      }

      if (step.tipo === "aguardar_evento") {
        const refVal = vars[step.referencia_var || "reference"];
        aguardandoRef = refVal ? String(refVal) : null;
        waitingState = "aguardando_evento";
        nextTimeoutAt = new Date(
          Date.now() + (step.timeout_minutos || 15) * 60 * 1000
        ).toISOString();

        await logFlowStep(admin, {
          workspaceId: session.workspace_id,
          sessionId: session.id,
          passo: step.id,
          tipo: "aguardar_evento",
          status: "aguardando",
        });

        effects.push({
          type: "waiting_event",
          passoId: step.id,
          evento: step.evento || "payment_confirmed",
          referencia: aguardandoRef ?? undefined,
        });
        break;
      }

      if (step.tipo === "acoes") {
        const canRun = await logFlowStep(admin, {
          workspaceId: session.workspace_id,
          sessionId: session.id,
          passo: step.id,
          tipo: "acoes",
          status: "executado",
          idempotencyKey: `actions_${session.id}_${step.id}`,
        });

        if (canRun) {
          for (const act of step.acoes) {
            const eff = await executeSideEffectAction(
              admin,
              session,
              step.id,
              act,
              vars
            );
            effects.push(eff);
          }
        }

        currentPassoId =
          step.next_passo ??
          resolveDefaultNextStepId(definition, step.id) ??
          "__end__";
        continue;
      }

      if (step.tipo === "fim") {
        effects.push({
          type: "flow_finished",
          status: "concluida",
          texto: step.texto ? interpolateFlowTemplate(step.texto, vars) : undefined,
        });
        await logFlowStep(admin, {
          workspaceId: session.workspace_id,
          sessionId: session.id,
          passo: step.id,
          tipo: "fim",
          status: "ok",
        });
        currentPassoId = "__end__";
        break;
      }
    }

    const isDone = currentPassoId === "__end__";
    const { data: updatedSession } = await admin
      .from("flow_sessions")
      .update({
        estado: isDone ? "concluida" : waitingState,
        passo_atual: isDone ? "__end__" : currentPassoId,
        transicoes_count: transitions,
        tentativas_passo: tentativas,
        // Apaga PII imediatamente após concluir o fluxo
        vars_cifradas: isDone ? null : encryptFlowVars(vars),
        aguardando_referencia: isDone ? null : aguardandoRef,
        expira_em: nextTimeoutAt,
        concluido_em: isDone ? nowIso : null,
        atualizado_em: nowIso,
      })
      .eq("id", session.id)
      .select("*")
      .single();

    if (isDone) {
      await emitEvent(admin, {
        workspaceId: session.workspace_id,
        communityId: session.community_id,
        type: "flow.completed",
        payload: {
          flow_id: session.flow_id,
          flow_versao: session.flow_versao,
          session_id: session.id,
          platform: session.plataforma,
        },
      });
      if (!effects.some((e) => e.type === "flow_finished")) {
        effects.push({ type: "flow_finished", status: "concluida" });
      }
    }

    return {
      ok: true,
      session: (updatedSession as FlowSessionRow | null) ?? session,
      effects,
    };
  } finally {
    await releaseSessionLock(admin, input.sessionId, lockToken);
  }
}

export async function resumeFlowSessionByEvent(
  admin: SupabaseClient,
  input: {
    workspaceId: string;
    sessionId: string;
    eventType: string;
    reference?: string | null;
    eventId: string;
    paidAt?: string | null;
  }
): Promise<{
  ok: boolean;
  idempotent?: boolean;
  effects: FlowEffect[];
  session?: FlowSessionRow;
  error?: string;
}> {
  const { data: session } = await admin
    .from("flow_sessions")
    .select("*")
    .eq("id", input.sessionId)
    .eq("workspace_id", input.workspaceId)
    .maybeSingle();

  if (!session) {
    return { ok: false, effects: [], error: "Sessão de fluxo não encontrada." };
  }

  const row = session as FlowSessionRow;

  // Idempotência por (session_id, event_id)
  const { data: already } = await admin
    .from("flow_session_log")
    .select("id")
    .eq("session_id", row.id)
    .eq("idempotency_key", input.eventId)
    .maybeSingle();

  if (already) {
    return { ok: true, idempotent: true, effects: [], session: row };
  }

  if (row.estado !== "aguardando_evento") {
    return {
      ok: false,
      effects: [],
      error: `Sessão não está aguardando evento (estado atual: ${row.estado}).`,
    };
  }

  if (
    row.aguardando_referencia &&
    input.reference &&
    row.aguardando_referencia !== input.reference
  ) {
    return {
      ok: false,
      effects: [],
      error: "Referência do evento não confere com a sessão aguardada.",
    };
  }

  const { data: versionRow } = await admin
    .from("flow_versions")
    .select("definicao")
    .eq("flow_id", row.flow_id)
    .eq("versao", row.flow_versao)
    .maybeSingle();
  const definition = versionRow?.definicao as FlowDefinition | undefined;
  const waitStep = definition?.passos.find((p) => p.id === row.passo_atual);

  if (!definition || !waitStep || waitStep.tipo !== "aguardar_evento") {
    return { ok: false, effects: [], error: "Passo de espera inválido." };
  }

  if (waitStep.evento && waitStep.evento !== input.eventType) {
    return {
      ok: false,
      effects: [],
      error: `Sessão aguarda evento "${waitStep.evento}", recebido "${input.eventType}".`,
    };
  }

  const vars = decryptFlowVars(row.vars_cifradas);
  if (input.reference) vars.confirmed_reference = input.reference;
  if (input.paidAt) vars.paid_at = input.paidAt;

  const nextPassoId =
    waitStep.next_passo ??
    resolveDefaultNextStepId(definition, waitStep.id) ??
    "__end__";

  await logFlowStep(admin, {
    workspaceId: row.workspace_id,
    sessionId: row.id,
    passo: waitStep.id,
    tipo: "flow_resume",
    status: "ok",
    idempotencyKey: input.eventId,
  });

  await admin
    .from("flow_sessions")
    .update({
      estado: "ativa",
      passo_atual: nextPassoId,
      vars_cifradas: encryptFlowVars(vars),
      aguardando_referencia: null,
      atualizado_em: new Date().toISOString(),
    })
    .eq("id", row.id);

  return advanceFlowSession(admin, {
    sessionId: row.id,
    initialStart: true,
  });
}

/**
 * Purga sessões expiradas (e remove vars_cifradas vencidas por retencao_horas / conclusão).
 */
export async function purgeExpiredFlowSessionsAndVars(
  admin: SupabaseClient
): Promise<{ expiredCount: number; purgedVarsCount: number }> {
  const nowIso = new Date().toISOString();

  const { data: expiredRows } = await admin
    .from("flow_sessions")
    .select("id, workspace_id, community_id, flow_id, plataforma")
    .in("estado", ["ativa", "aguardando_evento"])
    .lte("expira_em", nowIso)
    .limit(200);

  let expiredCount = 0;
  for (const row of expiredRows ?? []) {
    await admin
      .from("flow_sessions")
      .update({
        estado: "expirada",
        vars_cifradas: null,
        concluido_em: nowIso,
        atualizado_em: nowIso,
      })
      .eq("id", row.id);

    await emitEvent(admin, {
      workspaceId: row.workspace_id as string,
      communityId: row.community_id as string,
      type: "flow.expired",
      payload: {
        flow_id: row.flow_id,
        session_id: row.id,
        platform: row.plataforma,
      },
    });
    expiredCount += 1;
  }

  const { data: purgedRows } = await admin
    .from("flow_sessions")
    .update({ vars_cifradas: null, atualizado_em: nowIso })
    .not("vars_cifradas", "is", null)
    .lte("vars_expira_em", nowIso)
    .select("id");

  return {
    expiredCount,
    purgedVarsCount: (purgedRows ?? []).length,
  };
}
