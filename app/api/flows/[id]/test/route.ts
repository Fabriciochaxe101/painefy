import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  getActiveWorkspaceContext,
  verifyWorkspacePermission,
} from "@/lib/workspaces/server";
import { startFlowSession } from "@/lib/flows/engine";
import {
  deliverTelegramFlowEffects,
  getTelegramStartUrlForFlow,
} from "@/lib/flows/telegram";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";

const paramsSchema = z.object({ id: z.string().uuid() });
const testSchema = z.object({
  communityId: z.string().uuid(),
  externalUserId: z.string().trim().min(1).max(64).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const canTest = await verifyWorkspacePermission(
    ctx.workspace.id,
    ctx.userId,
    "flows:test"
  );
  if (!canTest) {
    return NextResponse.json({ error: "Sem permissão para testar fluxos." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = testSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }

  const admin = createAdminClient();
  const [{ data: flow }, { data: comm }] = await Promise.all([
    admin
      .from("flows")
      .select("id, nome, status, versao, gatilho, passos, config")
      .eq("id", parsedParams.data.id)
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle(),
    admin
      .from("communities")
      .select("id, name, platform")
      .eq("id", parsed.data.communityId)
      .eq("workspace_id", ctx.workspace.id)
      .maybeSingle(),
  ]);

  if (!flow) {
    return NextResponse.json({ error: "Fluxo não encontrado." }, { status: 404 });
  }
  if (!comm) {
    return NextResponse.json({ error: "Comunidade não encontrada." }, { status: 404 });
  }

  if (comm.platform === "telegram") {
    const startUrl = await getTelegramStartUrlForFlow(admin, comm.id, flow.id);
    if (parsed.data.externalUserId) {
      if (flow.status !== "ativo") {
        return NextResponse.json(
          {
            error: "Ative ou publique o fluxo antes de iniciar uma sessão real no bot.",
            startUrl,
          },
          { status: 400 }
        );
      }
      const res = await startFlowSession(admin, {
        workspaceId: ctx.workspace.id,
        flowId: flow.id,
        communityId: comm.id,
        platform: "telegram",
        externalUserId: parsed.data.externalUserId,
      });
      if (!res.ok) {
        return NextResponse.json(
          { error: res.error || "Falha ao iniciar teste no Telegram.", startUrl },
          { status: 400 }
        );
      }
      await deliverTelegramFlowEffects(
        admin,
        comm.id,
        parsed.data.externalUserId,
        res.effects,
        res.session?.id
      );
      await recordAuditLog(admin, {
        workspaceId: ctx.workspace.id,
        actorId: ctx.userId,
        actorType: "user",
        action: "flow.tested",
        targetType: "flow",
        targetId: flow.id,
        metadata: { community_id: comm.id, platform: "telegram" },
        ip: extractRequestIp(request),
      });
      return NextResponse.json({
        ok: true,
        mode: "telegram_dm",
        sessionId: res.session?.id ?? null,
        startUrl,
      });
    }

    return NextResponse.json({
      ok: true,
      mode: "telegram_deeplink",
      startUrl,
      message: startUrl
        ? "Abra o link no Telegram e toque em Iniciar para testar o fluxo no privado com o bot."
        : "Configure o token do bot Telegram para gerar o link de teste.",
    });
  }

  // Discord: informa comando / botão para testar diretamente como membro real
  const g = (flow.gatilho ?? {}) as { tipo?: string; comando?: string; palavra_chave?: string };
  return NextResponse.json({
    ok: true,
    mode: "discord_instructions",
    instructions:
      g.tipo === "comando" && g.comando
        ? `No servidor ${comm.name}, execute o slash command /${g.comando.replace(/^\/+/, "")} (efêmero).`
        : g.tipo === "palavra_chave" && g.palavra_chave
          ? `Envie "${g.palavra_chave}" em um canal de ${comm.name} ou publique o botão de gatilho.`
          : `Use "Publicar botão no canal" para enviar o botão inicial em ${comm.name} e clique nele como membro.`,
  });
}
