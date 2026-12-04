import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { timingSafeEqualStr } from "@/lib/security/crypto";
import { advanceFlowSession, startFlowSession } from "@/lib/flows/engine";

export const dynamic = "force-dynamic";

const internalFlowRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    workspaceId: z.string().uuid(),
    flowId: z.string().uuid(),
    communityId: z.string().uuid(),
    platform: z.enum(["discord", "telegram"]),
    externalUserId: z.string().trim().min(1),
    identityId: z.string().uuid().nullable().optional(),
    username: z.string().nullable().optional(),
    channelExternalId: z.string().nullable().optional(),
    roleIds: z.array(z.string()).optional(),
  }),
  z.object({
    action: z.literal("advance"),
    sessionId: z.string().uuid(),
    inputText: z.string().optional(),
    modalAnswers: z.record(z.string()).optional(),
    buttonIndex: z.number().int().min(0).max(20).optional(),
    consentAccepted: z.boolean().optional(),
    cancelRequested: z.boolean().optional(),
    backRequested: z.boolean().optional(),
    skipRequested: z.boolean().optional(),
    restartRequested: z.boolean().optional(),
    multiToggleValue: z.string().optional(),
    multiConfirm: z.boolean().optional(),
    jaPagueiClicked: z.boolean().optional(),
    username: z.string().nullable().optional(),
  }),
  z.object({
    action: z.literal("match_slash"),
    communityId: z.string().uuid(),
    commandName: z.string().trim().min(1).max(32),
    externalUserId: z.string().trim().min(1),
    identityId: z.string().uuid().nullable().optional(),
    username: z.string().nullable().optional(),
    channelExternalId: z.string().nullable().optional(),
    roleIds: z.array(z.string()).optional(),
  }),
]);

export async function POST(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!cronSecret || !token || !timingSafeEqualStr(token, cronSecret)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = internalFlowRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Payload inválido." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const reqData = parsed.data;

  try {
    if (reqData.action === "start") {
      const res = await startFlowSession(admin, {
        workspaceId: reqData.workspaceId,
        flowId: reqData.flowId,
        communityId: reqData.communityId,
        platform: reqData.platform,
        externalUserId: reqData.externalUserId,
        identityId: reqData.identityId,
        username: reqData.username,
        channelExternalId: reqData.channelExternalId,
        roleIds: reqData.roleIds,
      });
      return NextResponse.json(res);
    }

    if (reqData.action === "advance") {
      const res = await advanceFlowSession(admin, {
        sessionId: reqData.sessionId,
        inputText: reqData.inputText,
        modalAnswers: reqData.modalAnswers,
        buttonIndex: reqData.buttonIndex,
        consentAccepted: reqData.consentAccepted,
        cancelRequested: reqData.cancelRequested,
        backRequested: reqData.backRequested,
        skipRequested: reqData.skipRequested,
        restartRequested: reqData.restartRequested,
        multiToggleValue: reqData.multiToggleValue,
        multiConfirm: reqData.multiConfirm,
        jaPagueiClicked: reqData.jaPagueiClicked,
        username: reqData.username,
      });
      return NextResponse.json(res);
    }

    // match_slash: procura fluxo ativo com gatilho.tipo === 'comando' para a comunidade
    const { data: community } = await admin
      .from("communities")
      .select("id, workspace_id, platform")
      .eq("id", reqData.communityId)
      .maybeSingle();

    if (!community) {
      return NextResponse.json(
        { ok: false, effects: [], error: "Comunidade não encontrada." },
        { status: 404 }
      );
    }

    const { data: candidateFlows } = await admin
      .from("flows")
      .select("id, community_id, gatilho")
      .eq("workspace_id", community.workspace_id)
      .eq("status", "ativo")
      .or(`community_id.eq.${community.id},community_id.is.null`);

    const cleanCmd = reqData.commandName.replace(/^\/+/, "").toLowerCase();
    const matched = (candidateFlows ?? []).find((f) => {
      const g = (f.gatilho ?? {}) as { tipo?: string; comando?: string };
      return (
        g.tipo === "comando" &&
        typeof g.comando === "string" &&
        g.comando.replace(/^\/+/, "").trim().toLowerCase() === cleanCmd
      );
    });

    if (!matched) {
      return NextResponse.json({
        ok: false,
        notFound: true,
        effects: [],
        error: "Nenhum fluxo ativo para este comando.",
      });
    }

    const res = await startFlowSession(admin, {
      workspaceId: community.workspace_id,
      flowId: matched.id,
      communityId: community.id,
      platform: community.platform === "telegram" ? "telegram" : "discord",
      externalUserId: reqData.externalUserId,
      identityId: reqData.identityId,
      username: reqData.username,
      channelExternalId: reqData.channelExternalId,
      roleIds: reqData.roleIds,
    });
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        effects: [],
        error: err instanceof Error ? err.message : "Erro ao processar fluxo.",
      },
      { status: 500 }
    );
  }
}
