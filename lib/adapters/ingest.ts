import type { SupabaseClient } from "@supabase/supabase-js";
import type { NormalizedInboundMessage } from "@/lib/adapters/types";
import type { Command } from "@/lib/types/database";
import { emitEvent } from "@/lib/events";

export interface IngestResult {
  channelId: string;
  identityId: string;
  personId: string;
  messageId: string;
  matchedCommand: Command | null;
}

/**
 * Grava ou atualiza uma mensagem recebida (Discord ou Telegram) no formato unificado do Supabase,
 * garantindo canal, pessoa e identidade vinculados ao workspace.
 */
export async function ingestInboundMessage(
  admin: SupabaseClient,
  communityId: string,
  workspaceId: string,
  msg: NormalizedInboundMessage
): Promise<IngestResult> {
  // 1. Garante o canal (suportando tópicos/threads com parent_external_id)
  const { data: channel, error: channelError } = await admin
    .from("channels")
    .upsert(
      {
        community_id: communityId,
        external_id: msg.channelExternalId,
        parent_id: msg.parentExternalId ?? null,
        parent_external_id: msg.parentExternalId ?? null,
        name: msg.channelName,
        type: msg.channelType,
      },
      { onConflict: "community_id,external_id" }
    )
    .select("id")
    .single();

  if (channelError || !channel) {
    throw new Error(
      `Falha ao salvar canal: ${channelError?.message ?? "desconhecido"}`
    );
  }

  // 2. Busca ou cria identidade + pessoa
  const { data: existingIdentity } = await admin
    .from("identities")
    .select("id, person_id")
    .eq("community_id", communityId)
    .eq("external_user_id", msg.externalUserId)
    .maybeSingle();

  let identityId: string;
  let personId: string;

  if (existingIdentity) {
    identityId = existingIdentity.id;
    personId = existingIdentity.person_id;

    await admin
      .from("identities")
      .update({
        username: msg.username,
        avatar_url: msg.avatarUrl,
        last_seen_at: msg.createdAt,
      })
      .eq("id", identityId);

    await admin
      .from("people")
      .update({
        display_name: msg.displayName,
        ...(msg.avatarUrl ? { avatar_url: msg.avatarUrl } : {}),
      })
      .eq("id", personId);
  } else {
    const { data: newPerson, error: personError } = await admin
      .from("people")
      .insert({
        workspace_id: workspaceId,
        display_name: msg.displayName,
        avatar_url: msg.avatarUrl,
        notes: "",
        tags: [],
      })
      .select("id")
      .single();

    if (personError || !newPerson) {
      throw new Error(
        `Falha ao criar pessoa: ${personError?.message ?? "desconhecido"}`
      );
    }

    personId = newPerson.id;

    const { data: newIdentity, error: identityError } = await admin
      .from("identities")
      .upsert(
        {
          person_id: personId,
          community_id: communityId,
          platform: msg.platform,
          external_user_id: msg.externalUserId,
          username: msg.username,
          avatar_url: msg.avatarUrl,
          first_seen_at: msg.createdAt,
          last_seen_at: msg.createdAt,
        },
        { onConflict: "community_id,external_user_id" }
      )
      .select("id, person_id")
      .single();

    if (identityError || !newIdentity) {
      throw new Error(
        `Falha ao criar identidade: ${identityError?.message ?? "desconhecido"}`
      );
    }

    identityId = newIdentity.id;
    personId = newIdentity.person_id;
  }

  // 3. Resolve reply_to interno, se houver
  let replyToId: string | null = null;
  if (msg.replyToExternalId) {
    const { data: parentMsg } = await admin
      .from("messages")
      .select("id")
      .eq("community_id", communityId)
      .eq("external_message_id", msg.replyToExternalId)
      .maybeSingle();

    replyToId = parentMsg?.id ?? null;
  }

  // 4. Insere/atualiza mensagem (idempotente por community_id + external_message_id)
  const { data: insertedMessage, error: messageError } = await admin
    .from("messages")
    .upsert(
      {
        community_id: communityId,
        channel_id: channel.id,
        identity_id: identityId,
        external_message_id: msg.externalMessageId,
        thread_id: msg.threadExternalId ?? null,
        thread_external_id: msg.threadExternalId ?? null,
        author_is_bot: Boolean(msg.authorIsBot),
        content: msg.content,
        attachments: msg.attachments,
        embeds: msg.embeds ?? [],
        direction: "in",
        reply_to: replyToId,
        edited_at: msg.editedAt ?? null,
        created_at: msg.createdAt,
      },
      { onConflict: "community_id,external_message_id" }
    )
    .select("id")
    .single();

  if (messageError || !insertedMessage) {
    throw new Error(
      `Falha ao gravar mensagem: ${messageError?.message ?? "desconhecido"}`
    );
  }

  const isEdited = Boolean(msg.editedAt);

  // Atualiza last_event_at da comunidade sem bloquear o pipeline principal
  await admin
    .from("communities")
    .update({
      last_event_at: new Date().toISOString(),
      bot_status: "online",
      bot_offline_since: null,
    })
    .eq("id", communityId);

  await emitEvent(admin, {
    workspaceId,
    communityId,
    type: isEdited ? "message.updated" : "message.created",
    payload: {
      message_id: insertedMessage.id,
      channel_id: channel.id,
      identity_id: identityId,
      person_id: personId,
      platform: msg.platform,
      direction: "in",
      content: msg.content,
      external_message_id: msg.externalMessageId,
      external_user_id: msg.externalUserId,
      edited_at: msg.editedAt ?? null,
    },
  });

  // 5. Verifica comandos habilitados (apenas para mensagens novas; não re-dispara em edição)
  let matchedCommand: Command | null = null;
  const trimmed = msg.content.trim();

  if (!isEdited && trimmed.length > 0) {
    const firstToken = trimmed.split(/\s+/)[0].toLowerCase();
    let cleanToken = firstToken;
    let mentionedBotUsername: string | null = null;

    if (msg.platform === "telegram" && firstToken.includes("@")) {
      const [cmdPart, mentionPart] = firstToken.split("@");
      cleanToken = cmdPart;
      mentionedBotUsername = mentionPart || null;
    }

    let allowCommandForBot = true;
    if (mentionedBotUsername) {
      const { data: commInfo } = await admin
        .from("communities")
        .select("bot_username")
        .eq("id", communityId)
        .maybeSingle();

      if (
        commInfo?.bot_username &&
        commInfo.bot_username.toLowerCase() !== mentionedBotUsername
      ) {
        allowCommandForBot = false;
      }
    }

    if (allowCommandForBot) {
      const { data: commands } = await admin
        .from("commands")
        .select("*")
        .eq("community_id", communityId)
        .eq("enabled", true)
        .in("platform_scope", ["all", msg.platform]);

      if (commands && commands.length > 0) {
        matchedCommand =
          (commands.find((cmd) => {
            const t = cmd.trigger.trim().toLowerCase();
            if (t === cleanToken) return true;
            if (
              msg.platform === "telegram" &&
              cleanToken.startsWith("/") &&
              !t.startsWith("!") &&
              `/${t.replace(/^\/+/, "")}` === cleanToken
            ) {
              return true;
            }
            return false;
          }) as Command | undefined) ?? null;
      }
    }
  }

  return {
    channelId: channel.id,
    identityId,
    personId,
    messageId: insertedMessage.id,
    matchedCommand,
  };
}
