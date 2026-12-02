import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChatPermissions } from "grammy/types";
import {
  getTelegramBotForCommunity,
  reserveTelegramRateSlot,
  syncTelegramBotCommands,
  withTelegramRetry,
} from "@/lib/adapters/telegram";
import { recordAuditLog } from "@/lib/audit";
import { emitEvent } from "@/lib/events";
import { reportError } from "@/lib/observability/sentry";
import type { BlueprintPreset } from "@/lib/server-builder/presets";

interface TgRunRow {
  id: string;
  blueprint_id: string;
  workspace_id: string;
  community_id: string;
  status: string;
  aprovado_por: string | null;
  desfeito_por?: string | null;
}

interface TgRunItemRow {
  id: string;
  run_id: string;
  seq: number;
  op: string;
  target_key: string;
  external_id: string | null;
  payload: Record<string, unknown>;
  status: "pendente" | "concluido" | "ignorado" | "falhou" | "desfeito";
  erro: string | null;
}

export function presetToTelegramChatPermissions(
  preset: BlueprintPreset
): ChatPermissions {
  if (preset === "somente_leitura" || preset === "verificacao") {
    return {
      can_send_messages: false,
      can_send_audios: false,
      can_send_documents: false,
      can_send_photos: false,
      can_send_videos: false,
      can_send_video_notes: false,
      can_send_voice_notes: false,
      can_send_polls: false,
      can_send_other_messages: false,
      can_add_web_page_previews: false,
      can_invite_users: false,
      can_pin_messages: false,
      can_manage_topics: false,
      can_change_info: false,
    };
  }

  return {
    can_send_messages: true,
    can_send_audios: true,
    can_send_documents: true,
    can_send_photos: true,
    can_send_videos: true,
    can_send_video_notes: true,
    can_send_voice_notes: true,
    can_send_polls: true,
    can_send_other_messages: true,
    can_add_web_page_previews: true,
    can_invite_users: true,
    can_pin_messages: false,
    can_manage_topics: false,
    can_change_info: false,
  };
}

async function paceTelegramCall(
  admin: SupabaseClient,
  communityId: string,
  chatId: string
) {
  const slot = await reserveTelegramRateSlot(admin, communityId, chatId, true);
  if (!slot.allowed) {
    const waitMs = Math.max(
      250,
      Math.min(3500, new Date(slot.nextAvailableAt).getTime() - Date.now())
    );
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

export async function applyTelegramRun(
  admin: SupabaseClient,
  runId: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  const { data: claimed } = await admin
    .from("blueprint_runs")
    .update({
      status: "aplicando",
      iniciado_em: nowIso,
      erro: null,
    })
    .eq("id", runId)
    .eq("platform", "telegram")
    .eq("status", "pendente")
    .select("*")
    .maybeSingle();

  if (!claimed) return;
  const run = claimed as TgRunRow;

  try {
    await admin
      .from("server_blueprints")
      .update({ status: "aplicando", updated_at: nowIso })
      .eq("id", run.blueprint_id);

    const { data: community } = await admin
      .from("communities")
      .select("id, workspace_id, platform, external_id, name")
      .eq("id", run.community_id)
      .maybeSingle();

    if (!community || community.platform !== "telegram") {
      throw new Error("Comunidade Telegram não encontrada para execução.");
    }

    const chatId = community.external_id;
    const isGroup = chatId.startsWith("-");
    const bot = await getTelegramBotForCommunity(admin, community.id);

    // Captura snapshot prévio caso ainda não exista
    const { data: existingSnap } = await admin
      .from("community_snapshots")
      .select("id")
      .eq("run_id", run.id)
      .limit(1)
      .maybeSingle();

    const chatInfo = (await bot.api.getChat(chatId)) as {
      title?: string;
      description?: string;
      permissions?: ChatPermissions;
      is_forum?: boolean;
    };

    if (!existingSnap) {
      await admin.from("community_snapshots").insert({
        workspace_id: run.workspace_id,
        community_id: community.id,
        run_id: run.id,
        snapshot: {
          platform: "telegram",
          title: chatInfo.title ?? community.name,
          description: chatInfo.description ?? "",
          permissions: chatInfo.permissions ?? null,
          is_forum: Boolean(chatInfo.is_forum),
          captured_at: nowIso,
        },
      });
    }

    const { data: rawItems } = await admin
      .from("blueprint_run_items")
      .select("*")
      .eq("run_id", run.id)
      .order("seq", { ascending: true });

    const items = (rawItems ?? []) as TgRunItemRow[];
    const total = items.length || 1;
    let doneCount = items.filter(
      (i) => i.status === "concluido" || i.status === "ignorado"
    ).length;
    let shouldSyncCommands = false;

    for (const item of items) {
      if (item.status === "concluido" || item.status === "ignorado") {
        continue;
      }

      let itemStatus: "concluido" | "ignorado" = "concluido";
      let externalId: string | null = item.external_id;

      try {
        await paceTelegramCall(admin, community.id, chatId);

        if (item.op === "tg.chat.set_title") {
          const titulo = String(item.payload.titulo ?? "").trim();
          if (titulo && titulo !== (chatInfo.title ?? "").trim()) {
            await withTelegramRetry(
              () => bot.api.setChatTitle(chatId, titulo.slice(0, 128)),
              { rateLimitKey: chatId, isGroup }
            );
            await admin
              .from("communities")
              .update({ name: titulo.slice(0, 128) })
              .eq("id", community.id);
          } else {
            itemStatus = "ignorado";
          }
        } else if (item.op === "tg.chat.set_description") {
          const desc = String(item.payload.descricao ?? "").slice(0, 255);
          if (desc !== (chatInfo.description ?? "")) {
            await withTelegramRetry(
              () => bot.api.setChatDescription(chatId, desc),
              { rateLimitKey: chatId, isGroup }
            );
          } else {
            itemStatus = "ignorado";
          }
        } else if (item.op === "tg.chat.set_permissions") {
          const preset = String(item.payload.preset ?? "membros") as BlueprintPreset;
          await withTelegramRetry(
            () =>
              bot.api.setChatPermissions(
                chatId,
                presetToTelegramChatPermissions(preset)
              ),
            { rateLimitKey: chatId, isGroup }
          );
        } else if (item.op === "tg.topic.skip") {
          itemStatus = "ignorado";
        } else if (item.op === "tg.topic.create") {
          if (!chatInfo.is_forum) {
            itemStatus = "ignorado";
          } else {
            const topicName = String(item.payload.nome ?? "").slice(0, 128);
            const topic = await withTelegramRetry(
              () => bot.api.createForumTopic(chatId, topicName),
              { rateLimitKey: chatId, isGroup }
            );
            externalId = String(topic.message_thread_id);

            await admin.from("channels").upsert(
              {
                community_id: community.id,
                external_id: `${chatId}:${topic.message_thread_id}`,
                name: topic.name || topicName,
                type: "forum_topic",
              },
              { onConflict: "community_id,external_id" }
            );
          }
        } else if (item.op === "tg.message.rules") {
          const conteudo = String(item.payload.conteudo ?? "").trim();
          if (conteudo) {
            const sent = await withTelegramRetry(
              () => bot.api.sendMessage(chatId, conteudo),
              { rateLimitKey: chatId, isGroup }
            );
            externalId = String(sent.message_id);
          } else {
            itemStatus = "ignorado";
          }
        } else if (item.op === "tg.message.pin") {
          const conteudo = String(item.payload.conteudo ?? "").trim();
          if (conteudo) {
            const sent = await withTelegramRetry(
              () => bot.api.sendMessage(chatId, conteudo),
              { rateLimitKey: chatId, isGroup }
            );
            externalId = String(sent.message_id);
            await withTelegramRetry(
              () =>
                bot.api.pinChatMessage(chatId, sent.message_id, {
                  disable_notification: true,
                }),
              { rateLimitKey: chatId, isGroup }
            ).catch(() => undefined);
          } else {
            itemStatus = "ignorado";
          }
        } else if (item.op === "tg.welcome.configure") {
          const texto = String(item.payload.texto ?? "").trim();
          const captcha = Boolean(item.payload.captcha);
          const actions: Array<Record<string, unknown>> = [];
          if (captcha) {
            actions.push({ type: "telegram_captcha" });
          }
          if (texto) {
            actions.push({ type: "send_message", text: texto });
          }
          if (actions.length > 0) {
            const { data: createdAuto, error: autoErr } = await admin
              .from("automations")
              .insert({
                workspace_id: run.workspace_id,
                community_id: community.id,
                name: `Montador: Boas-vindas Telegram${captcha ? " + Captcha" : ""}`.slice(
                  0,
                  100
                ),
                trigger_event: "member.joined",
                conditions: {},
                actions,
                enabled: true,
              })
              .select("id")
              .single();
            if (autoErr) throw new Error(autoErr.message);
            externalId = createdAuto?.id ?? null;
          } else {
            itemStatus = "ignorado";
          }
        } else if (item.op === "tg.command.create") {
          const trigger = String(item.payload.gatilho ?? "")
            .replace(/^\/+/, "")
            .toLowerCase();
          const responseText = String(item.payload.resposta ?? "");
          if (trigger && responseText) {
            const { data: existingCmd } = await admin
              .from("commands")
              .select("id")
              .eq("community_id", community.id)
              .eq("trigger", trigger)
              .maybeSingle();

            if (existingCmd) {
              externalId = existingCmd.id;
              itemStatus = "ignorado";
            } else {
              const { data: createdCmd, error: cmdErr } = await admin
                .from("commands")
                .insert({
                  community_id: community.id,
                  trigger,
                  response_text: responseText,
                  platform_scope: "telegram",
                  enabled: true,
                })
                .select("id")
                .single();
              if (cmdErr) throw new Error(cmdErr.message);
              externalId = createdCmd?.id ?? null;
              shouldSyncCommands = true;
            }
          }
        }

        await admin
          .from("blueprint_run_items")
          .update({
            status: itemStatus,
            external_id: externalId,
            erro: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", item.id);

        doneCount += 1;
        const pct = Math.min(100, Math.round((doneCount / total) * 100));
        await admin
          .from("blueprint_runs")
          .update({ progresso: pct, concluidos: doneCount })
          .eq("id", run.id);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Erro ao executar item no Telegram.";
        await admin
          .from("blueprint_run_items")
          .update({
            status: "falhou",
            erro: msg.slice(0, 450),
            updated_at: new Date().toISOString(),
          })
          .eq("id", item.id);
        throw new Error(`Etapa #${item.seq} (${item.op}): ${msg}`);
      }
    }

    if (shouldSyncCommands) {
      await syncTelegramBotCommands(admin, community.id).catch(() => undefined);
    }

    const finishedIso = new Date().toISOString();
    await Promise.all([
      admin
        .from("blueprint_runs")
        .update({
          status: "aplicado",
          progresso: 100,
          concluidos: items.length,
          finalizado_em: finishedIso,
          erro: null,
        })
        .eq("id", run.id),
      admin
        .from("server_blueprints")
        .update({ status: "aplicado", updated_at: finishedIso })
        .eq("id", run.blueprint_id),
    ]);

    await emitEvent(admin, {
      workspaceId: run.workspace_id,
      communityId: community.id,
      type: "automation.ran",
      payload: {
        kind: "server_builder_applied",
        platform: "telegram",
        blueprint_id: run.blueprint_id,
        run_id: run.id,
        total_items: items.length,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await Promise.all([
      admin
        .from("blueprint_runs")
        .update({
          status: "falhou",
          erro: msg.slice(0, 450),
        })
        .eq("id", run.id),
      admin
        .from("server_blueprints")
        .update({ status: "falhou", updated_at: new Date().toISOString() })
        .eq("id", run.blueprint_id),
    ]);
    await reportError(
      {
        source: "web",
        message: `Falha ao aplicar blueprint Telegram ${run.id}`,
        error: err,
        workspaceId: run.workspace_id,
        communityId: run.community_id,
      },
      admin
    );
  }
}

export async function undoTelegramRun(
  admin: SupabaseClient,
  runId: string
): Promise<void> {
  const { data: run } = await admin
    .from("blueprint_runs")
    .select("*")
    .eq("id", runId)
    .eq("platform", "telegram")
    .eq("status", "desfazendo")
    .maybeSingle();

  if (!run) return;
  const r = run as TgRunRow;

  try {
    const { data: community } = await admin
      .from("communities")
      .select("id, external_id, platform")
      .eq("id", r.community_id)
      .maybeSingle();

    if (!community || community.platform !== "telegram") {
      throw new Error("Comunidade Telegram não encontrada para desfazer.");
    }

    const chatId = community.external_id;
    const isGroup = chatId.startsWith("-");
    const bot = await getTelegramBotForCommunity(admin, community.id);

    const [{ data: snapRow }, { data: items }] = await Promise.all([
      admin
        .from("community_snapshots")
        .select("snapshot")
        .eq("run_id", r.id)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle(),
      admin
        .from("blueprint_run_items")
        .select("*")
        .eq("run_id", r.id)
        .eq("status", "concluido")
        .order("seq", { ascending: false }),
    ]);

    const snap = (snapRow?.snapshot ?? {}) as {
      title?: string;
      description?: string;
      permissions?: ChatPermissions | null;
    };

    const createdItems = (items ?? []) as TgRunItemRow[];
    let syncCmdsAfter = false;

    for (const item of createdItems) {
      try {
        await paceTelegramCall(admin, community.id, chatId);

        if (item.op === "tg.chat.set_title" && snap.title) {
          await bot.api
            .setChatTitle(chatId, snap.title.slice(0, 128))
            .catch(() => undefined);
          await admin
            .from("communities")
            .update({ name: snap.title.slice(0, 128) })
            .eq("id", community.id);
        } else if (
          item.op === "tg.chat.set_description" &&
          typeof snap.description === "string"
        ) {
          await bot.api
            .setChatDescription(chatId, snap.description.slice(0, 255))
            .catch(() => undefined);
        } else if (item.op === "tg.chat.set_permissions" && snap.permissions) {
          await bot.api
            .setChatPermissions(chatId, snap.permissions)
            .catch(() => undefined);
        } else if (item.op === "tg.topic.create" && item.external_id) {
          const threadId = Number(item.external_id);
          if (Number.isFinite(threadId)) {
            await bot.api
              .deleteForumTopic(chatId, threadId)
              .catch(() => bot.api.closeForumTopic(chatId, threadId).catch(() => undefined));
            await admin
              .from("channels")
              .delete()
              .eq("community_id", community.id)
              .eq("external_id", `${chatId}:${threadId}`);
          }
        } else if (item.op === "tg.message.pin" && item.external_id) {
          const msgId = Number(item.external_id);
          if (Number.isFinite(msgId)) {
            await withTelegramRetry(
              () => bot.api.unpinChatMessage(chatId, msgId),
              { rateLimitKey: chatId, isGroup }
            ).catch(() => undefined);
            await bot.api.deleteMessage(chatId, msgId).catch(() => undefined);
          }
        } else if (item.op === "tg.message.rules" && item.external_id) {
          const msgId = Number(item.external_id);
          if (Number.isFinite(msgId)) {
            await bot.api.deleteMessage(chatId, msgId).catch(() => undefined);
          }
        } else if (item.op === "tg.welcome.configure" && item.external_id) {
          await admin.from("automations").delete().eq("id", item.external_id);
        } else if (item.op === "tg.command.create" && item.external_id) {
          await admin.from("commands").delete().eq("id", item.external_id);
          syncCmdsAfter = true;
        }

        await admin
          .from("blueprint_run_items")
          .update({ status: "desfeito", updated_at: new Date().toISOString() })
          .eq("id", item.id);
      } catch (err) {
        console.warn("[Telegram ServerBuilder Undo Item]", err);
      }
    }

    if (syncCmdsAfter) {
      await syncTelegramBotCommands(admin, community.id).catch(() => undefined);
    }

    const doneIso = new Date().toISOString();
    await Promise.all([
      admin
        .from("blueprint_runs")
        .update({ status: "desfeito", finalizado_em: doneIso })
        .eq("id", r.id),
      admin
        .from("server_blueprints")
        .update({ status: "desfeito", updated_at: doneIso })
        .eq("id", r.blueprint_id),
    ]);

    await recordAuditLog(admin, {
      workspaceId: r.workspace_id,
      actorId: r.desfeito_por ?? r.aprovado_por,
      actorType: "user",
      action: "server_builder.undone",
      targetType: "blueprint_run",
      targetId: r.id,
      metadata: {
        platform: "telegram",
        blueprint_id: r.blueprint_id,
        items_reverted: createdItems.length,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await admin
      .from("blueprint_runs")
      .update({ status: "falhou", erro: `Erro ao desfazer: ${msg.slice(0, 450)}` })
      .eq("id", r.id);
    await reportError(
      {
        source: "web",
        message: `Falha ao desfazer blueprint Telegram ${r.id}`,
        error: err,
        workspaceId: r.workspace_id,
        communityId: r.community_id,
      },
      admin
    );
  }
}
