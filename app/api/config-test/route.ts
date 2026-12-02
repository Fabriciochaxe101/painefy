import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspaceRole,
} from "@/lib/workspaces/server";
import { resolveDiscordBotForCommunity } from "@/lib/discord/bot-token";
import {
  createCorrelationId,
  recordBotMonitoringEvent,
  summarizeSafeError,
} from "@/lib/discord/bot-manager";
import {
  executeTelegramOutbox,
  getTelegramBotForCommunity,
} from "@/lib/adapters/telegram";
import { sendDiscordMessageRest } from "@/lib/adapters/discord-send";
import { recordAuditLog, extractRequestIp } from "@/lib/audit";
import { matchContextualErrorHelp } from "@/lib/tutorials/error-map";
import {
  simulateConfigTest,
  type ConfigSimulationInput,
  type ConfigTestReport,
} from "@/lib/config-tests/simulator";

const configTestSchema = z.object({
  mode: z.enum(["dry_run", "real"]),
  targetType: z.enum([
    "command",
    "automation",
    "flow",
    "ticket",
    "webhook",
    "ai",
    "bot",
    "permissions",
  ]),
  communityId: z.string().uuid().optional().nullable(),
  channelId: z.string().uuid().optional().nullable(),
  confirmReal: z.boolean().optional(),
  sampleMessage: z.string().max(500).optional(),
  payload: z.record(z.unknown()).optional(),
});

export async function GET() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: communities } = await admin
    .from("communities")
    .select("id, name, platform, bot_status, discord_bot_mode")
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: true });

  const commIds = (communities ?? []).map((c) => c.id as string);
  const { data: channels } =
    commIds.length > 0
      ? await admin
          .from("channels")
          .select("id, community_id, name, type, external_id")
          .in("community_id", commIds)
          .order("name", { ascending: true })
      : { data: [] };

  return NextResponse.json({
    communities: communities ?? [],
    channels: channels ?? [],
  });
}

export async function POST(request: Request) {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = configTestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Parâmetros de teste inválidos." },
      { status: 400 }
    );
  }

  const req = parsed.data;
  const minRole =
    req.targetType === "webhook" ||
    req.targetType === "permissions" ||
    req.targetType === "bot" ||
    req.targetType === "ai"
      ? "admin"
      : "moderator";

  const role = await verifyWorkspaceRole(ctx.workspace.id, ctx.userId, minRole);
  if (!role) {
    return NextResponse.json(
      { error: "Sem permissão para executar teste neste papel." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const correlationId = createCorrelationId("tst");
  const startedAt = Date.now();

  let communityMeta: ConfigSimulationInput["community"] = null;
  if (req.communityId) {
    const { data: comm } = await admin
      .from("communities")
      .select("id, name, platform, discord_bot_mode, bot_status")
      .eq("id", req.communityId)
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle();

    if (!comm) {
      return NextResponse.json(
        { error: "Comunidade não encontrada neste workspace." },
        { status: 404 }
      );
    }

    const { data: secretRow } = await admin
      .from("community_secrets")
      .select("community_id")
      .eq("community_id", comm.id)
      .maybeSingle();

    communityMeta = {
      id: comm.id,
      name: comm.name,
      platform: comm.platform as "discord" | "telegram",
      botMode:
        comm.discord_bot_mode === "custom" ? "custom" : "official",
      botStatus: comm.bot_status,
      hasSecret: Boolean(secretRow),
    };
  }

  // =========================================================================
  // MODO 1: Simulação Segura (Dry-Run — 0 efeitos colaterais reais)
  // =========================================================================
  if (req.mode === "dry_run") {
    const p = (req.payload ?? {}) as Record<string, unknown>;
    const report = await simulateConfigTest({
      targetType: req.targetType,
      community: communityMeta,
      sampleMessage: req.sampleMessage,
      command: p.command as ConfigSimulationInput["command"],
      automation: p.automation as ConfigSimulationInput["automation"],
      flow: p.flow as ConfigSimulationInput["flow"],
      webhook: p.webhook as ConfigSimulationInput["webhook"],
      ticket: p.ticket as ConfigSimulationInput["ticket"],
      ai: p.ai as ConfigSimulationInput["ai"],
      permissions: p.permissions as ConfigSimulationInput["permissions"],
    });
    report.correlationId = correlationId;

    await recordBotMonitoringEvent(admin, {
      workspaceId: ctx.workspace.id,
      communityId: communityMeta?.id ?? null,
      botMode: communityMeta?.botMode ?? "official",
      eventType: `config_test.dry_run.${req.targetType}`,
      status: report.ok ? "success" : "warning",
      durationMs: report.durationMs,
      errorCode: report.issues[0]?.code ?? null,
      errorSummary: report.summary,
      correlationId,
    });

    return NextResponse.json({ report });
  }

  // =========================================================================
  // MODO 2: Teste Real Controlado (exige confirmação explícita)
  // =========================================================================
  if (!req.confirmReal) {
    return NextResponse.json(
      {
        error:
          "Confirmação explícita obrigatória (confirmReal: true) para executar o teste real controlado.",
      },
      { status: 400 }
    );
  }

  if (!communityMeta) {
    return NextResponse.json(
      { error: "Selecione uma comunidade autorizada para executar o teste real." },
      { status: 400 }
    );
  }

  const buildErrorReport = async (
    code: string,
    whatFailed: string,
    probableCause: string,
    howToFix: string
  ): Promise<ConfigTestReport> => {
    const matched = matchContextualErrorHelp(`${code} ${whatFailed} ${howToFix}`);
    const durationMs = Date.now() - startedAt;

    await recordBotMonitoringEvent(admin, {
      workspaceId: ctx.workspace.id,
      communityId: communityMeta!.id,
      botMode: communityMeta!.botMode ?? "official",
      eventType: `config_test.real.${req.targetType}`,
      status: "error",
      durationMs,
      errorCode: code,
      errorSummary: whatFailed,
      correlationId,
    });

    return {
      ok: false,
      mode: "real",
      targetType: req.targetType,
      summary: `Teste real falhou: ${whatFailed}`,
      conditionsChecked: [
        {
          label: "Execução real controlada",
          passed: false,
          detail: whatFailed,
        },
      ],
      simulatedActions: [],
      issues: [
        {
          severity: "error",
          code,
          whatFailed,
          probableCause,
          howToFix,
          tutorialId: matched?.tutorialId,
          stepIndex: matched?.stepIndex ?? 0,
        },
      ],
      sideEffectsExecuted: false,
      durationMs,
      correlationId,
    };
  };

  let targetChannel: { id: string; external_id: string; name: string } | null = null;
  if (req.channelId) {
    const { data: ch } = await admin
      .from("channels")
      .select("id, external_id, name")
      .eq("id", req.channelId)
      .eq("community_id", communityMeta.id)
      .maybeSingle();

    if (!ch) {
      return NextResponse.json(
        { error: "Canal selecionado não pertence a esta comunidade." },
        { status: 403 }
      );
    }
    targetChannel = ch;
  }

  if (communityMeta.platform === "discord") {
    const resolved = await resolveDiscordBotForCommunity(
      admin,
      communityMeta.id,
      ctx.workspace.id
    );
    if (!resolved.ok) {
      const rep = await buildErrorReport(
        resolved.code,
        resolved.error,
        "O token do bot selecionado não pôde ser resolvido.",
        "Reconecte ou atualize o token do bot em Comunidades."
      );
      return NextResponse.json({ report: rep }, { status: 422 });
    }

    // 1. Verifica autenticação real e acesso ao servidor
    const guildRes = await fetch(
      `https://discord.com/api/v10/guilds/${resolved.externalId}`,
      {
        headers: { Authorization: `Bot ${resolved.token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      }
    );

    if (!guildRes.ok) {
      const rep = await buildErrorReport(
        guildRes.status === 401 ? "401" : `http_${guildRes.status}`,
        `Discord recusou o acesso ao servidor (HTTP ${guildRes.status}).`,
        guildRes.status === 401
          ? "Token inválido ou revogado."
          : "O bot foi removido ou perdeu acesso ao servidor.",
        "Verifique o token ou convide o bot novamente em Comunidades."
      );
      return NextResponse.json({ report: rep }, { status: 422 });
    }

    let actionDetail = `Conexão e permissões validadas como ${resolved.mode === "custom" ? "Bot próprio" : "Bot oficial"}.`;
    if (targetChannel) {
      const testText = `[Painefy · Teste de Configuração] Validado com sucesso pelo ${
        resolved.mode === "custom" ? "bot próprio" : "bot oficial"
      } (ID: ${correlationId}).`;
      const sendRes = await sendDiscordMessageRest(admin, {
        workspaceId: ctx.workspace.id,
        communityId: communityMeta.id,
        channelId: targetChannel.id,
        channelExternalId: targetChannel.external_id,
        content: testText,
        attachments: [],
        botToken: resolved.token,
      });

      if (!sendRes.ok) {
        const rep = await buildErrorReport(
          "50013",
          sendRes.error || "Falha ao enviar mensagem de teste no canal.",
          "O bot pode não ter permissão Enviar Mensagens/Ver Canal no canal escolhido.",
          "Confira as permissões do bot neste canal em Permissões & Segurança."
        );
        return NextResponse.json({ report: rep }, { status: 422 });
      }
      actionDetail = `Mensagem de teste entregue com sucesso em #${targetChannel.name} (mensagem Discord ID: ${sendRes.externalMessageId ?? "ok"}).`;
    }

    await Promise.all([
      recordBotMonitoringEvent(admin, {
        workspaceId: ctx.workspace.id,
        communityId: communityMeta.id,
        botName: resolved.botUsername,
        botMode: resolved.mode,
        eventType: `config_test.real.${req.targetType}`,
        status: "success",
        durationMs: Date.now() - startedAt,
        correlationId,
        metadata: { channel_id: targetChannel?.id ?? null },
      }),
      recordAuditLog(admin, {
        workspaceId: ctx.workspace.id,
        actorId: ctx.userId,
        actorType: "user",
        action: "config_test.real_executed",
        targetType: "community",
        targetId: communityMeta.id,
        metadata: {
          target_type: req.targetType,
          channel_id: targetChannel?.id ?? null,
          correlation_id: correlationId,
        },
        ip: extractRequestIp(request),
      }),
    ]);

    return NextResponse.json({
      report: {
        ok: true,
        mode: "real",
        targetType: req.targetType,
        summary: "Teste real controlado concluído com sucesso.",
        conditionsChecked: [
          {
            label: "Autenticação do bot Discord",
            passed: true,
            detail: `Modo ${resolved.mode === "custom" ? "Bot próprio" : "Bot oficial"} validado.`,
          },
          {
            label: "Acesso ao servidor",
            passed: true,
            detail: communityMeta.name,
          },
        ],
        simulatedActions: [
          {
            action: "Teste real não-destrutivo",
            target: targetChannel ? `#${targetChannel.name}` : communityMeta.name,
            detail: actionDetail,
          },
        ],
        issues: [],
        sideEffectsExecuted: Boolean(targetChannel),
        durationMs: Date.now() - startedAt,
        correlationId,
      } satisfies ConfigTestReport,
    });
  }

  // Telegram controlled real test
  try {
    const bot = await getTelegramBotForCommunity(admin, communityMeta.id);
    const me = await bot.api.getMe();
    let detail = `Bot @${me.username ?? "telegram"} autenticado via Telegram Bot API.`;

    if (targetChannel) {
      const testMsg = `[Painefy · Teste de Configuração] Entrega validada (ID: ${correlationId}).`;
      const outRes = await executeTelegramOutbox(admin, {
        id: correlationId,
        community_id: communityMeta.id,
        channel_id: targetChannel.id,
        kind: "send",
        payload: {
          channel_external_id: targetChannel.external_id,
          content: testMsg,
        },
        status: "processing",
        error: null,
        created_by: ctx.userId,
        created_at: new Date().toISOString(),
      });
      if (!outRes.success) {
        const rep = await buildErrorReport(
          "telegram_send_failed",
          outRes.error || "Falha ao enviar mensagem de teste no Telegram.",
          "O bot pode ter sido removido do grupo ou estar sem direito de envio.",
          "Adicione o bot ao grupo como administrador com envio habilitado."
        );
        return NextResponse.json({ report: rep }, { status: 422 });
      }
      detail = `Mensagem de teste entregue em ${targetChannel.name}.`;
    }

    await recordBotMonitoringEvent(admin, {
      workspaceId: ctx.workspace.id,
      communityId: communityMeta.id,
      botName: me.username ?? null,
      botMode: "custom",
      eventType: `config_test.real.${req.targetType}`,
      status: "success",
      durationMs: Date.now() - startedAt,
      correlationId,
    });

    return NextResponse.json({
      report: {
        ok: true,
        mode: "real",
        targetType: req.targetType,
        summary: "Teste real controlado concluído no Telegram.",
        conditionsChecked: [
          {
            label: "Autenticação @BotFather",
            passed: true,
            detail: `@${me.username ?? "bot"}`,
          },
        ],
        simulatedActions: [
          {
            action: "Teste real não-destrutivo",
            target: targetChannel?.name ?? communityMeta.name,
            detail,
          },
        ],
        issues: [],
        sideEffectsExecuted: Boolean(targetChannel),
        durationMs: Date.now() - startedAt,
        correlationId,
      } satisfies ConfigTestReport,
    });
  } catch (err) {
    const rep = await buildErrorReport(
      "telegram_error",
      summarizeSafeError(err),
      "Não foi possível autenticar ou enviar pelo bot Telegram.",
      "Confira o token no @BotFather e revalide em Comunidades."
    );
    return NextResponse.json({ report: rep }, { status: 422 });
  }
}
