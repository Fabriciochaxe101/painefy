import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  GuildDefaultMessageNotifications,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type GuildBasedChannel,
  type TextBasedChannel,
  type VoiceState,
} from "discord.js";
import { computeAdaptivePollDelayMs, WORKER_POLL_INTERVALS } from "./consumption.js";
import { invalidateCommandsCache, syncGuildSlashCommands } from "./commands.js";
import { emitEvent } from "./events.js";
import { logWorker, shouldEmitRealtimeStatusLog } from "./logger.js";
import type { CommunityTaskQueue } from "./queue.js";
import {
  computeJitteredDelayMs,
  type WorkerRuntimeState,
} from "./runtime-state.js";
import { reportWorkerError } from "./sentry.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const FORBIDDEN_PERM_BITS =
  PermissionFlagsBits.Administrator |
  PermissionFlagsBits.ManageGuild |
  PermissionFlagsBits.MentionEveryone |
  PermissionFlagsBits.ManageRoles;

type PresetId =
  | "somente_leitura"
  | "membros"
  | "moderacao"
  | "equipe_privado"
  | "voz"
  | "verificacao";

const BASE_READ =
  PermissionFlagsBits.ViewChannel |
  PermissionFlagsBits.ReadMessageHistory |
  PermissionFlagsBits.AddReactions;

const BASE_MEMBER =
  BASE_READ |
  PermissionFlagsBits.SendMessages |
  PermissionFlagsBits.EmbedLinks |
  PermissionFlagsBits.AttachFiles |
  PermissionFlagsBits.UseExternalEmojis |
  PermissionFlagsBits.CreatePublicThreads |
  PermissionFlagsBits.SendMessagesInThreads;

const BASE_VOICE =
  PermissionFlagsBits.ViewChannel |
  PermissionFlagsBits.Connect |
  PermissionFlagsBits.Speak |
  PermissionFlagsBits.UseVAD |
  PermissionFlagsBits.RequestToSpeak;

function presetToRolePermissions(preset: string): bigint {
  let bits = BASE_MEMBER;
  switch (preset as PresetId) {
    case "somente_leitura":
    case "verificacao":
      bits = BASE_READ;
      break;
    case "membros":
      bits = BASE_MEMBER | BASE_VOICE | PermissionFlagsBits.ChangeNickname;
      break;
    case "voz":
      bits = BASE_VOICE;
      break;
    case "equipe_privado":
      bits = BASE_MEMBER | BASE_VOICE;
      break;
    case "moderacao":
      bits =
        BASE_MEMBER |
        BASE_VOICE |
        PermissionFlagsBits.ManageMessages |
        PermissionFlagsBits.KickMembers |
        PermissionFlagsBits.BanMembers |
        PermissionFlagsBits.ModerateMembers |
        PermissionFlagsBits.MuteMembers |
        PermissionFlagsBits.DeafenMembers |
        PermissionFlagsBits.MoveMembers;
      break;
  }
  return bits & ~FORBIDDEN_PERM_BITS;
}

function buildChannelOverwrites(
  preset: string,
  isPrivateCategory: boolean,
  guildId: string,
  teamRoleIds: string[]
): Array<{ id: string; allow: bigint; deny: bigint }> {
  let everyoneAllow = 0n;
  let everyoneDeny = 0n;
  let teamAllow = BASE_MEMBER | BASE_VOICE | PermissionFlagsBits.ManageMessages;

  switch (preset as PresetId) {
    case "somente_leitura":
      everyoneAllow = BASE_READ;
      everyoneDeny =
        PermissionFlagsBits.SendMessages |
        PermissionFlagsBits.CreatePublicThreads |
        PermissionFlagsBits.SendMessagesInThreads;
      break;
    case "verificacao":
      everyoneAllow = BASE_READ;
      everyoneDeny =
        PermissionFlagsBits.SendMessages |
        PermissionFlagsBits.CreatePublicThreads |
        PermissionFlagsBits.SendMessagesInThreads |
        PermissionFlagsBits.AddReactions;
      break;
    case "voz":
      everyoneAllow = BASE_VOICE;
      everyoneDeny = 0n;
      teamAllow =
        BASE_VOICE |
        PermissionFlagsBits.MuteMembers |
        PermissionFlagsBits.DeafenMembers |
        PermissionFlagsBits.MoveMembers;
      break;
    case "equipe_privado":
    case "moderacao":
      everyoneAllow = 0n;
      everyoneDeny = PermissionFlagsBits.ViewChannel;
      break;
    case "membros":
    default:
      everyoneAllow = BASE_MEMBER;
      everyoneDeny = 0n;
      break;
  }

  if (isPrivateCategory) {
    everyoneDeny |= PermissionFlagsBits.ViewChannel;
    everyoneAllow &= ~PermissionFlagsBits.ViewChannel;
  }

  const out: Array<{ id: string; allow: bigint; deny: bigint }> = [];
  if (everyoneAllow !== 0n || everyoneDeny !== 0n) {
    out.push({
      id: guildId,
      allow: everyoneAllow & ~FORBIDDEN_PERM_BITS,
      deny: everyoneDeny,
    });
  }

  if (isPrivateCategory || preset === "equipe_privado" || preset === "moderacao") {
    const safeTeam = teamAllow & ~FORBIDDEN_PERM_BITS;
    for (const rid of teamRoleIds) {
      out.push({ id: rid, allow: safeTeam, deny: 0n });
    }
  }

  return out;
}

function mapChannelType(
  tipo: unknown
):
  | ChannelType.GuildText
  | ChannelType.GuildVoice
  | ChannelType.GuildStageVoice
  | ChannelType.GuildForum
  | ChannelType.GuildAnnouncement {
  switch (tipo) {
    case "voz":
      return ChannelType.GuildVoice;
    case "palco":
      return ChannelType.GuildStageVoice;
    case "forum":
      return ChannelType.GuildForum;
    case "anuncios":
      return ChannelType.GuildAnnouncement;
    default:
      return ChannelType.GuildText;
  }
}

function isTextSendable(
  ch: GuildBasedChannel | null
): ch is GuildBasedChannel & TextBasedChannel {
  return Boolean(ch && ch.isTextBased() && "send" in ch);
}

function sanitizeTempVoiceName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/@everyone|@here/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

interface RunRecord {
  id: string;
  blueprint_id: string;
  workspace_id: string;
  community_id: string;
  idempotency_key: string;
  status: string;
  aprovado_por: string | null;
}

interface RunItemRecord {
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

const activeRunIds = new Set<string>();

async function saveGuildSnapshotIfMissing(
  admin: SupabaseClient,
  run: RunRecord,
  guild: Guild
): Promise<void> {
  const { data: existingSnap } = await admin
    .from("community_snapshots")
    .select("id")
    .eq("run_id", run.id)
    .limit(1)
    .maybeSingle();

  if (existingSnap) return;

  const [channels, roles] = await Promise.all([
    guild.channels.fetch(),
    guild.roles.fetch(),
  ]);

  const structure = {
    guild_id: guild.id,
    guild_name: guild.name,
    verification_level: guild.verificationLevel,
    system_channel_id: guild.systemChannelId,
    captured_at: new Date().toISOString(),
    roles: Array.from(roles.values()).map((r) => ({
      id: r.id,
      name: r.name,
      color: r.hexColor,
      position: r.position,
      managed: r.managed,
    })),
    channels: Array.from(channels.values())
      .filter(Boolean)
      .map((c) => ({
        id: c!.id,
        name: c!.name,
        type: c!.type,
        parent_id: c!.parentId ?? null,
      })),
  };

  await admin.from("community_snapshots").insert({
    workspace_id: run.workspace_id,
    community_id: run.community_id,
    run_id: run.id,
    estrutura: structure,
  });
}

async function applyRun(
  admin: SupabaseClient,
  client: Client,
  queue: CommunityTaskQueue,
  runId: string
): Promise<void> {
  if (activeRunIds.has(runId)) return;
  activeRunIds.add(runId);

  try {
    // Claim atômico (idempotente)
    const nowIso = new Date().toISOString();
    const { data: claimed } = await admin
      .from("blueprint_runs")
      .update({
        status: "aplicando",
        iniciado_em: nowIso,
        erro: null,
      })
      .eq("id", runId)
      .eq("platform", "discord")
      .eq("status", "pendente")
      .select("*")
      .maybeSingle();

    if (!claimed) return;
    const run = claimed as RunRecord;

    await admin
      .from("server_blueprints")
      .update({ status: "aplicando", updated_at: nowIso })
      .eq("id", run.blueprint_id);

    const { data: community } = await admin
      .from("communities")
      .select("id, workspace_id, platform, external_id")
      .eq("id", run.community_id)
      .maybeSingle();

    if (!community || community.platform !== "discord") {
      throw new Error("Comunidade Discord não encontrada para esta execução.");
    }

    const guild = await client.guilds.fetch(community.external_id);
    await saveGuildSnapshotIfMissing(admin, run, guild);

    const { data: rawItems } = await admin
      .from("blueprint_run_items")
      .select("*")
      .eq("run_id", run.id)
      .order("seq", { ascending: true });

    const items = (rawItems ?? []) as RunItemRecord[];
    const total = items.length || 1;

    // Reconstrói mapa key -> ID externo (garante retomada idempotente após falha)
    const roleIdByKey = new Map<string, string>();
    const categoryIdByKey = new Map<string, string>();
    const channelIdByKey = new Map<string, string>();
    const teamRoleIds = new Set<string>();

    await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);

    for (const item of items) {
      if (item.external_id && (item.status === "concluido" || item.status === "ignorado")) {
        if (item.op.startsWith("role.")) {
          roleIdByKey.set(item.target_key, item.external_id);
          const p = String(item.payload.preset ?? "");
          if (p === "moderacao" || p === "equipe_privado") {
            teamRoleIds.add(item.external_id);
          }
        } else if (item.op.startsWith("category.")) {
          categoryIdByKey.set(item.target_key, item.external_id);
        } else if (item.op.startsWith("channel.")) {
          channelIdByKey.set(item.target_key, item.external_id);
        }
      }
    }

    let doneCount = items.filter(
      (i) => i.status === "concluido" || i.status === "ignorado"
    ).length;

    for (const item of items) {
      if (item.status === "concluido" || item.status === "ignorado") {
        continue;
      }

      try {
        let externalId: string | null = item.external_id;
        let finalStatus: "concluido" | "ignorado" = "concluido";

        await queue.enqueue(community.id, async () => {
          if (item.op === "role.skip") {
            finalStatus = "ignorado";
            if (externalId) {
              roleIdByKey.set(item.target_key, externalId);
              const p = String(item.payload.preset ?? "");
              if (p === "moderacao" || p === "equipe_privado") {
                teamRoleIds.add(externalId);
              }
            }
            return;
          }

          if (item.op === "role.create") {
            const roleName = String(item.payload.nome ?? "Cargo");
            const existing = guild.roles.cache.find(
              (r) => r.name.trim().toLowerCase() === roleName.trim().toLowerCase()
            );
            if (existing) {
              externalId = existing.id;
              finalStatus = "ignorado";
            } else {
              const preset = String(item.payload.preset ?? "membros");
              const created = await guild.roles.create({
                name: roleName,
                color:
                  typeof item.payload.cor === "string"
                    ? (item.payload.cor as `#${string}`)
                    : undefined,
                permissions: presetToRolePermissions(preset),
                hoist: Boolean(item.payload.hoist),
                mentionable: Boolean(item.payload.mencionavel),
                reason: "Painefy Montador de Servidor",
              });
              externalId = created.id;
            }
            if (externalId) {
              roleIdByKey.set(item.target_key, externalId);
              const p = String(item.payload.preset ?? "");
              if (p === "moderacao" || p === "equipe_privado") {
                teamRoleIds.add(externalId);
              }
            }
            return;
          }

          if (item.op === "category.skip") {
            finalStatus = "ignorado";
            if (externalId) categoryIdByKey.set(item.target_key, externalId);
            return;
          }

          if (item.op === "category.create") {
            const catName = String(item.payload.nome ?? "Categoria");
            const existing = guild.channels.cache.find(
              (c) =>
                c.type === ChannelType.GuildCategory &&
                c.name.trim().toLowerCase() === catName.trim().toLowerCase()
            );
            if (existing) {
              externalId = existing.id;
              finalStatus = "ignorado";
            } else {
              const created = await guild.channels.create({
                name: catName,
                type: ChannelType.GuildCategory,
                reason: "Painefy Montador de Servidor",
              });
              externalId = created.id;
            }
            if (externalId) categoryIdByKey.set(item.target_key, externalId);
            return;
          }

          if (item.op === "channel.skip") {
            finalStatus = "ignorado";
            if (externalId) channelIdByKey.set(item.target_key, externalId);
            return;
          }

          if (item.op === "channel.create") {
            const chName = String(item.payload.nome ?? "canal");
            const chType = mapChannelType(item.payload.tipo);
            const catKey =
              typeof item.payload.category_key === "string"
                ? item.payload.category_key
                : "";
            const parentId = catKey ? categoryIdByKey.get(catKey) ?? null : null;

            const existing = guild.channels.cache.find(
              (c) =>
                c.type === chType &&
                c.name.trim().toLowerCase() === chName.trim().toLowerCase() &&
                (!parentId || c.parentId === parentId)
            );

            if (existing) {
              externalId = existing.id;
              finalStatus = "ignorado";
            } else {
              const isVoiceLike =
                chType === ChannelType.GuildVoice ||
                chType === ChannelType.GuildStageVoice;
              const topic =
                !isVoiceLike && typeof item.payload.topico === "string" && item.payload.topico
                  ? item.payload.topico
                  : undefined;
              const slowmode =
                !isVoiceLike && typeof item.payload.modo_lento === "number"
                  ? item.payload.modo_lento
                  : undefined;
              const userLimit =
                isVoiceLike && typeof item.payload.limite_usuarios === "number"
                  ? item.payload.limite_usuarios
                  : undefined;

              const created = await guild.channels.create({
                name: chName,
                type: chType,
                parent: parentId ?? undefined,
                topic,
                rateLimitPerUser: slowmode,
                userLimit,
                reason: "Painefy Montador de Servidor",
              });
              externalId = created.id;

              await admin.from("channels").upsert(
                {
                  community_id: community.id,
                  external_id: created.id,
                  parent_id: created.parentId ?? null,
                  parent_external_id: created.parentId ?? null,
                  name: created.name,
                  type: String(item.payload.tipo ?? "texto"),
                },
                { onConflict: "community_id,external_id" }
              );
            }
            if (externalId) channelIdByKey.set(item.target_key, externalId);
            return;
          }

          if (item.op === "permissions.apply") {
            const chKey = String(item.payload.channel_key ?? item.target_key);
            const chExtId = channelIdByKey.get(chKey);
            if (!chExtId) return;
            const channel = await guild.channels.fetch(chExtId);
            if (!channel || !("permissionOverwrites" in channel)) return;

            const overwrites = buildChannelOverwrites(
              String(item.payload.preset ?? "membros"),
              Boolean(item.payload.privada),
              guild.id,
              Array.from(teamRoleIds)
            );
            await channel.permissionOverwrites.set(
              overwrites.map((o) => ({
                id: o.id,
                allow: o.allow,
                deny: o.deny,
              })),
              "Painefy Montador de Servidor"
            );
            externalId = chExtId;
            return;
          }

          if (item.op === "message.send") {
            const chKey = String(item.payload.canal_key ?? "");
            const chExtId = channelIdByKey.get(chKey);
            if (!chExtId) {
              throw new Error(`Canal "${chKey}" não encontrado para envio da mensagem.`);
            }
            const channel = await guild.channels.fetch(chExtId);
            if (!isTextSendable(channel)) {
              throw new Error(`Canal "${chKey}" não aceita envio de mensagens.`);
            }

            const botoes = Array.isArray(item.payload.botoes)
              ? (item.payload.botoes as Array<{
                  label?: string;
                  style?: string;
                  role_key?: string;
                  action?: string;
                }>)
              : [];

            const components: Array<ActionRowBuilder<ButtonBuilder>> = [];
            if (botoes.length > 0) {
              const row = new ActionRowBuilder<ButtonBuilder>();
              for (const b of botoes.slice(0, 5)) {
                const style =
                  b.style === "success"
                    ? ButtonStyle.Success
                    : b.style === "secondary"
                      ? ButtonStyle.Secondary
                      : ButtonStyle.Primary;
                const roleId = b.role_key ? roleIdByKey.get(b.role_key) : undefined;
                let customId = "open_ticket";
                if (b.action === "verify" && roleId) {
                  customId = `verify_role:${roleId}`;
                } else if (b.action === "toggle_role" && roleId) {
                  customId = `toggle_role:${roleId}`;
                } else if (roleId) {
                  customId = `verify_role:${roleId}`;
                }

                row.addComponents(
                  new ButtonBuilder()
                    .setCustomId(customId)
                    .setLabel(String(b.label ?? "Confirmar").slice(0, 80))
                    .setStyle(style)
                );
              }
              components.push(row);
            }

            const sent = await channel.send({
              content: String(item.payload.conteudo ?? ""),
              components,
            });
            externalId = `${chExtId}:${sent.id}`;
            return;
          }

          if (item.op === "guild.configure") {
            const level = Number(item.payload.verification_level ?? 2);
            const sysKey =
              typeof item.payload.canal_sistema_key === "string"
                ? item.payload.canal_sistema_key
                : null;
            const sysChId = sysKey ? channelIdByKey.get(sysKey) ?? null : undefined;
            const notif =
              item.payload.notificacoes_padrao === "todas"
                ? GuildDefaultMessageNotifications.AllMessages
                : GuildDefaultMessageNotifications.OnlyMentions;

            await guild.edit({
              verificationLevel: level,
              ...(sysChId ? { systemChannel: sysChId } : {}),
              defaultMessageNotifications: notif,
              reason: "Painefy Montador de Servidor",
            });
            externalId = guild.id;
            return;
          }

          if (item.op === "voice_lobby.configure") {
            const lobbyKey = String(item.payload.canal_lobby_key ?? item.target_key);
            const lobbyExtId = channelIdByKey.get(lobbyKey);
            if (!lobbyExtId) {
              throw new Error(`Canal de lobby "${lobbyKey}" não encontrado.`);
            }
            const chObj = await guild.channels.fetch(lobbyExtId);
            const { data: lobbyRow, error: lobbyErr } = await admin
              .from("discord_voice_lobbies")
              .upsert(
                {
                  workspace_id: run.workspace_id,
                  community_id: community.id,
                  lobby_channel_external_id: lobbyExtId,
                  category_external_id: chObj?.parentId ?? null,
                  name_template: String(item.payload.padrao_nome ?? "Sala de {user}"),
                  user_limit: Number(item.payload.limite ?? 0),
                  created_by_run_id: run.id,
                  enabled: true,
                },
                { onConflict: "community_id,lobby_channel_external_id" }
              )
              .select("id")
              .single();

            if (lobbyErr) throw lobbyErr;
            externalId = lobbyRow?.id ?? lobbyExtId;
            return;
          }

          if (item.op === "automation.create") {
            const tpl = String(item.payload.template_id ?? "boas_vindas");
            const autoName =
              typeof item.payload.nome === "string" && item.payload.nome
                ? item.payload.nome
                : `Automação: ${tpl}`;
            const rawParams = (item.payload.params ?? {}) as Record<string, unknown>;

            let triggerEvent = "message.created";
            let conditions: Record<string, unknown> = { kind: "always" };
            let actions: Array<Record<string, unknown>> = [];

            if (tpl === "boas_vindas") {
              triggerEvent = "member.joined";
              const text = String(
                rawParams.text ?? "Bem-vindo(a), {user}! Leia as regras."
              );
              actions = [{ type: "send_message", text }];
            } else if (tpl === "anti_link") {
              triggerEvent = "message.created";
              conditions = {
                kind: "anti_link",
                allowed_domains: Array.isArray(rawParams.allowed_domains)
                  ? rawParams.allowed_domains
                  : [],
              };
              actions = [{ type: "delete_message" }];
            } else if (tpl === "anti_spam") {
              triggerEvent = "message.created";
              conditions = {
                kind: "anti_spam",
                repeat_count: Number(rawParams.repeat_count ?? 4),
                window_seconds: Number(rawParams.window_seconds ?? 10),
              };
              actions = [
                { type: "delete_message" },
                { type: "mute_user", duration_minutes: 10 },
              ];
            } else {
              triggerEvent = "message.created";
              conditions = {
                kind: "contains_text",
                text: String(rawParams.text ?? ""),
              };
              actions = [{ type: "delete_message" }];
            }

            const { data: createdAuto, error: autoErr } = await admin
              .from("automations")
              .insert({
                workspace_id: run.workspace_id,
                community_id: community.id,
                name: autoName,
                trigger_event: triggerEvent,
                conditions,
                actions,
                enabled: true,
              })
              .select("id")
              .single();

            if (autoErr) throw autoErr;
            externalId = createdAuto?.id ?? null;
            return;
          }

          if (item.op === "command.create") {
            const trigger = String(item.payload.gatilho ?? "")
              .replace(/^[!/]+/, "")
              .toLowerCase();
            const responseText = String(item.payload.resposta ?? "");
            if (!trigger || !responseText) return;

            const { data: createdCmd, error: cmdErr } = await admin
              .from("commands")
              .insert({
                community_id: community.id,
                trigger: `/${trigger}`,
                response_text: responseText,
                platform_scope: "discord",
                enabled: true,
              })
              .select("id")
              .single();

            if (cmdErr) throw cmdErr;
            externalId = createdCmd?.id ?? null;
            invalidateCommandsCache(community.id);
            return;
          }

          if (item.op === "destructive.delete_channel") {
            const ch = await guild.channels
              .fetch(item.target_key)
              .catch(() => null);
            if (ch) {
              await ch.delete("Painefy Montador de Servidor (confirmado)");
            }
            externalId = item.target_key;
            return;
          }

          if (item.op === "destructive.delete_role") {
            const r = await guild.roles.fetch(item.target_key).catch(() => null);
            if (r) {
              await r.delete("Painefy Montador de Servidor (confirmado)");
            }
            externalId = item.target_key;
            return;
          }

          if (item.op === "destructive.rename_channel") {
            const ch = await guild.channels
              .fetch(item.target_key)
              .catch(() => null);
            const nextName = String(item.payload.novo_nome ?? "");
            if (ch && nextName) {
              await ch.setName(nextName, "Painefy Montador de Servidor");
            }
            externalId = item.target_key;
            return;
          }

          if (item.op === "destructive.rename_role") {
            const r = await guild.roles.fetch(item.target_key).catch(() => null);
            const nextName = String(item.payload.novo_nome ?? "");
            if (r && nextName) {
              await r.setName(nextName, "Painefy Montador de Servidor");
            }
            externalId = item.target_key;
          }
        });

        await admin
          .from("blueprint_run_items")
          .update({
            status: finalStatus,
            external_id: externalId,
            erro: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", item.id);

        doneCount += 1;
        const pct = Math.min(100, Math.round((doneCount / total) * 100));
        await admin
          .from("blueprint_runs")
          .update({ concluidos: doneCount, progresso: pct })
          .eq("id", run.id);

        // Espaçamento gentil para não estourar rate limits globais do Discord
        await sleep(300);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await admin
          .from("blueprint_run_items")
          .update({
            status: "falhou",
            erro: errMsg.slice(0, 400),
            updated_at: new Date().toISOString(),
          })
          .eq("id", item.id);

        throw new Error(`Falha no passo "${item.op}" (${item.target_key}): ${errMsg}`);
      }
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

    void syncGuildSlashCommands(admin, client, queue, guild.id).catch(() => undefined);

    await admin.from("audit_logs").insert({
      workspace_id: run.workspace_id,
      actor_id: run.aprovado_por ?? "worker",
      actor_type: "system",
      action: "server_builder.applied",
      target_type: "blueprint_run",
      target_id: run.id,
      metadata: {
        blueprint_id: run.blueprint_id,
        community_id: run.community_id,
        total_items: items.length,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await admin
      .from("blueprint_runs")
      .update({
        status: "falhou",
        erro: msg.slice(0, 500),
        finalizado_em: new Date().toISOString(),
      })
      .eq("id", runId);

    const { data: runRow } = await admin
      .from("blueprint_runs")
      .select("blueprint_id")
      .eq("id", runId)
      .maybeSingle();

    if (runRow?.blueprint_id) {
      await admin
        .from("server_blueprints")
        .update({ status: "falhou", updated_at: new Date().toISOString() })
        .eq("id", runRow.blueprint_id);
    }

    await reportWorkerError(admin, `Falha na execução do blueprint ${runId}`, err);
  } finally {
    activeRunIds.delete(runId);
  }
}

async function undoRun(
  admin: SupabaseClient,
  client: Client,
  queue: CommunityTaskQueue,
  runId: string
): Promise<void> {
  if (activeRunIds.has(runId)) return;
  activeRunIds.add(runId);

  try {
    const { data: run } = await admin
      .from("blueprint_runs")
      .select("*")
      .eq("id", runId)
      .eq("platform", "discord")
      .eq("status", "desfazendo")
      .maybeSingle();

    if (!run) return;
    const r = run as RunRecord & { desfeito_por?: string | null };

    const { data: community } = await admin
      .from("communities")
      .select("id, platform, external_id")
      .eq("id", r.community_id)
      .maybeSingle();

    if (!community || community.platform !== "discord") {
      throw new Error("Comunidade Discord não encontrada para desfazer.");
    }

    const guild = await client.guilds.fetch(community.external_id);

    const { data: items } = await admin
      .from("blueprint_run_items")
      .select("*")
      .eq("run_id", r.id)
      .eq("status", "concluido")
      .order("seq", { ascending: false });

    const createdItems = (items ?? []) as RunItemRecord[];

    for (const item of createdItems) {
      await queue.enqueue(community.id, async () => {
        try {
          if (item.op === "command.create" && item.external_id) {
            await admin.from("commands").delete().eq("id", item.external_id);
            invalidateCommandsCache(community.id);
          } else if (item.op === "automation.create" && item.external_id) {
            await admin.from("automations").delete().eq("id", item.external_id);
          } else if (item.op === "voice_lobby.configure" && item.external_id) {
            await admin
              .from("discord_voice_lobbies")
              .delete()
              .eq("id", item.external_id);
          } else if (item.op === "message.send" && item.external_id) {
            const [chId, msgId] = item.external_id.split(":");
            if (chId && msgId) {
              const ch = await guild.channels.fetch(chId).catch(() => null);
              if (isTextSendable(ch)) {
                const msg = await ch.messages.fetch(msgId).catch(() => null);
                if (msg) await msg.delete().catch(() => undefined);
              }
            }
          } else if (
            (item.op === "channel.create" || item.op === "category.create") &&
            item.external_id
          ) {
            const ch = await guild.channels.fetch(item.external_id).catch(() => null);
            if (ch) await ch.delete("Desfazer execução Painefy").catch(() => undefined);
            if (item.op === "channel.create") {
              await admin
                .from("channels")
                .delete()
                .eq("community_id", community.id)
                .eq("external_id", item.external_id);
            }
          } else if (item.op === "role.create" && item.external_id) {
            const role = await guild.roles.fetch(item.external_id).catch(() => null);
            if (role && !role.managed) {
              await role.delete("Desfazer execução Painefy").catch(() => undefined);
            }
          }
        } catch {
          // Mantém desfazer resiliente caso item já tenha sido removido manualmente
        }
      });

      await admin
        .from("blueprint_run_items")
        .update({ status: "desfeito", updated_at: new Date().toISOString() })
        .eq("id", item.id);

      await sleep(250);
    }

    const doneIso = new Date().toISOString();
    await Promise.all([
      admin
        .from("blueprint_runs")
        .update({
          status: "desfeito",
          desfeito_em: doneIso,
        })
        .eq("id", r.id),
      admin
        .from("server_blueprints")
        .update({ status: "desfeito", updated_at: doneIso })
        .eq("id", r.blueprint_id),
    ]);

    void syncGuildSlashCommands(admin, client, queue, guild.id).catch(() => undefined);

    await admin.from("audit_logs").insert({
      workspace_id: r.workspace_id,
      actor_id: r.desfeito_por ?? "worker",
      actor_type: "system",
      action: "server_builder.undone",
      target_type: "blueprint_run",
      target_id: r.id,
      metadata: {
        blueprint_id: r.blueprint_id,
        items_reverted: createdItems.length,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await admin
      .from("blueprint_runs")
      .update({
        status: "falhou",
        erro: `Erro ao desfazer: ${msg.slice(0, 450)}`,
      })
      .eq("id", runId);
    await reportWorkerError(admin, `Falha ao desfazer blueprint ${runId}`, err);
  } finally {
    activeRunIds.delete(runId);
  }
}

async function scanPendingServerBuilderRuns(
  admin: SupabaseClient,
  getClientForCommunity: (communityId: string) => Client | null,
  queue: CommunityTaskQueue
): Promise<boolean> {
  const { data: pending } = await admin
    .from("blueprint_runs")
    .select("id, status, community_id")
    .eq("platform", "discord")
    .in("status", ["pendente", "desfazendo"])
    .order("created_at", { ascending: true })
    .limit(5);

  let hadWork = false;
  for (const r of pending ?? []) {
    const client = r.community_id
      ? getClientForCommunity(r.community_id as string)
      : null;
    if (!client || !client.isReady()) continue;
    hadWork = true;
    if (r.status === "pendente") {
      await applyRun(admin, client, queue, r.id as string);
    } else if (r.status === "desfazendo") {
      await undoRun(admin, client, queue, r.id as string);
    }
  }
  return hadWork;
}

export async function handleTempVoiceStateUpdate(
  admin: SupabaseClient,
  oldState: VoiceState,
  newState: VoiceState
): Promise<void> {
  try {
    // 1. Saiu de uma sala temporária e ela ficou vazia -> apagar
    if (oldState.channelId && oldState.channelId !== newState.channelId) {
      const { data: tempRow } = await admin
        .from("discord_temp_voice_channels")
        .select("channel_external_id")
        .eq("channel_external_id", oldState.channelId)
        .maybeSingle();

      if (tempRow && oldState.channel && oldState.channel.members.size === 0) {
        await oldState.channel
          .delete("Sala temporária de voz vazia")
          .catch(() => undefined);
        await admin
          .from("discord_temp_voice_channels")
          .delete()
          .eq("channel_external_id", oldState.channelId);
      }
    }

    // 2. Entrou em um canal lobby configurado -> criar sala temporária e mover usuário
    if (newState.channelId && newState.member && newState.guild) {
      const { data: lobby } = await admin
        .from("discord_voice_lobbies")
        .select("*")
        .eq("lobby_channel_external_id", newState.channelId)
        .eq("enabled", true)
        .maybeSingle();

      if (!lobby) return;

      const display = sanitizeTempVoiceName(
        newState.member.displayName || newState.member.user.username || "Membro"
      );
      const chName = String(lobby.name_template || "Sala de {user}")
        .replaceAll("{user}", display)
        .slice(0, 95);

      const created = await newState.guild.channels.create({
        name: chName || "Sala temporária",
        type: ChannelType.GuildVoice,
        parent:
          (lobby.category_external_id as string | null) ??
          newState.channel?.parentId ??
          undefined,
        userLimit: Number(lobby.user_limit ?? 0),
        reason: "Painefy Sala de Voz Temporária",
      });

      await admin.from("discord_temp_voice_channels").insert({
        channel_external_id: created.id,
        workspace_id: lobby.workspace_id,
        community_id: lobby.community_id,
        owner_external_user_id: newState.member.id,
      });

      await newState.setChannel(created).catch(() => undefined);
    }
  } catch (err) {
    console.warn("[Worker VoiceLobby Error]", err);
  }
}

export function startServerBuilderExecutor(
  admin: SupabaseClient,
  getClientForCommunity: (communityId: string) => Client | null,
  queue: CommunityTaskQueue,
  runtimeState?: WorkerRuntimeState
): void {
  admin
    .channel("discord-worker-server-builder")
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "blueprint_runs",
      },
      (payload) => {
        const row = payload.new as {
          id?: string;
          status?: string;
          platform?: string;
          community_id?: string;
        } | null;
        if (!row?.id || (row.platform && row.platform !== "discord")) return;
        runtimeState?.markActivity();
        const client = row.community_id
          ? getClientForCommunity(row.community_id)
          : null;
        if (!client || !client.isReady()) return;
        if (row.status === "pendente") {
          void applyRun(admin, client, queue, row.id);
        } else if (row.status === "desfazendo") {
          void undoRun(admin, client, queue, row.id);
        }
      }
    )
    .subscribe((status) => {
      runtimeState?.realtime.updateStatus("server-builder", status);
      if (shouldEmitRealtimeStatusLog(status)) {
        logWorker(
          status === "CHANNEL_ERROR" || status === "TIMED_OUT" ? "warn" : "info",
          "Worker",
          `Supabase Realtime blueprint_runs: ${status}`,
          undefined,
          `rt_blueprint_${status}`
        );
      }
    });

  const scheduleNext = async (runNow = false) => {
    const realtimeDegraded = runtimeState ? runtimeState.realtime.isDegraded() : false;
    const hasDiscord = !runtimeState || runtimeState.activeDiscordCommunities > 0;
    const hadWork =
      runNow && (hasDiscord || realtimeDegraded)
        ? await scanPendingServerBuilderRuns(admin, getClientForCommunity, queue)
        : false;
    const baseDelay = computeAdaptivePollDelayMs(
      hadWork,
      WORKER_POLL_INTERVALS.serverBuilderActiveMs,
      WORKER_POLL_INTERVALS.serverBuilderIdleMs,
      realtimeDegraded,
      WORKER_POLL_INTERVALS.serverBuilderActiveMs
    );
    const delayMs = computeJitteredDelayMs(baseDelay, 0.1);
    const timer = setTimeout(() => {
      void scheduleNext(true);
    }, delayMs);
    timer.unref?.();
  };

  void scheduleNext(true);
}
