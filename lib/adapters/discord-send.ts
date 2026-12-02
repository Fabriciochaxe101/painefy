import type { SupabaseClient } from "@supabase/supabase-js";
import type { MessageAttachment } from "@/lib/types/database";
import { emitEvent } from "@/lib/events";

const MESSAGE_MEDIA_BUCKET = "message-media";

export interface DiscordSendAttachmentInput {
  url: string;
  storagePath: string;
  name: string;
  contentType?: string;
  size?: number;
}

export interface DiscordSendResult {
  ok: boolean;
  retryInWorker?: boolean;
  error?: string;
  externalMessageId?: string;
  savedMessage?: Record<string, unknown> | null;
}

/**
 * Envia mensagem (e eventuais anexos) diretamente via API REST do Discord
 * e persiste imediatamente em `public.messages` para exibição instantânea no Inbox.
 */
export async function sendDiscordMessageRest(
  admin: SupabaseClient,
  params: {
    workspaceId: string;
    communityId: string;
    channelId: string;
    channelExternalId: string;
    content: string;
    attachments: DiscordSendAttachmentInput[];
    replyToId?: string | null;
    replyToExternalId?: string | null;
    botToken: string;
  }
): Promise<DiscordSendResult> {
  const {
    workspaceId,
    communityId,
    channelId,
    channelExternalId,
    content,
    attachments,
    replyToId,
    replyToExternalId,
    botToken,
  } = params;

  const expectedPrefix = `${workspaceId}/${communityId}/`;
  const endpoint = `https://discord.com/api/v10/channels/${channelExternalId}/messages`;

  const messageReference = replyToExternalId
    ? { message_id: replyToExternalId, fail_if_not_exists: false }
    : undefined;

  let res: Response;
  const savedAttachments: MessageAttachment[] = [];

  try {
    if (attachments.length === 0) {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          content,
          ...(messageReference ? { message_reference: messageReference } : {}),
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
    } else {
      const form = new FormData();
      const filesMeta: Array<{ id: number; filename: string }> = [];

      for (let i = 0; i < attachments.slice(0, 5).length; i++) {
        const att = attachments[i];
        if (
          !att.storagePath ||
          att.storagePath.includes("..") ||
          att.storagePath.includes("\\") ||
          !att.storagePath.startsWith(expectedPrefix)
        ) {
          return { ok: false, error: "Caminho de anexo inválido." };
        }

        const { data: blob, error: dlErr } = await admin.storage
          .from(MESSAGE_MEDIA_BUCKET)
          .download(att.storagePath);

        if (dlErr || !blob) {
          return {
            ok: false,
            error: `Falha ao baixar anexo "${att.name}" para envio ao Discord.`,
          };
        }

        const buf = Buffer.from(await blob.arrayBuffer());
        const fileName = (att.name || "anexo").slice(0, 140);
        const mimeType = att.contentType || "application/octet-stream";

        filesMeta.push({ id: i, filename: fileName });
        form.append(
          `files[${i}]`,
          new Blob([buf], { type: mimeType }),
          fileName
        );
        savedAttachments.push({
          url: `/api/media/${att.storagePath}`,
          name: fileName,
          contentType: att.contentType,
          size: att.size ?? buf.byteLength,
        });
      }

      form.append(
        "payload_json",
        JSON.stringify({
          ...(content ? { content } : {}),
          ...(messageReference ? { message_reference: messageReference } : {}),
          attachments: filesMeta,
        })
      );

      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
        },
        body: form,
        cache: "no-store",
        signal: AbortSignal.timeout(25_000),
      });
    }
  } catch (err) {
    return {
      ok: false,
      retryInWorker: true,
      error:
        err instanceof Error ? err.message : "Falha de rede ao enviar ao Discord.",
    };
  }

  if (res.status === 429 || res.status >= 500) {
    return {
      ok: false,
      retryInWorker: true,
      error: `Discord respondeu HTTP ${res.status}. Reenfileirado para o worker.`,
    };
  }

  if (!res.ok) {
    let discordMsg = `Erro Discord HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { message?: string; code?: number };
      if (errJson.message) {
        discordMsg =
          res.status === 403
            ? "Bot sem permissão para enviar mensagens ou anexos neste canal do Discord."
            : `Discord: ${errJson.message}`;
      }
    } catch {
      // ignora parse
    }
    return { ok: false, error: discordMsg };
  }

  const sent = (await res.json()) as {
    id: string;
    timestamp?: string;
    attachments?: Array<{
      url: string;
      filename?: string;
      content_type?: string;
      size?: number;
    }>;
  };

  const finalAttachments: MessageAttachment[] =
    savedAttachments.length > 0
      ? savedAttachments
      : (sent.attachments ?? []).map((a) => ({
          url: a.url,
          name: a.filename,
          contentType: a.content_type,
          size: a.size,
        }));

  const createdAt = sent.timestamp
    ? new Date(sent.timestamp).toISOString()
    : new Date().toISOString();

  const { data: savedRow } = await admin
    .from("messages")
    .upsert(
      {
        community_id: communityId,
        channel_id: channelId,
        identity_id: null,
        external_message_id: sent.id,
        content,
        attachments: finalAttachments,
        direction: "out",
        reply_to: replyToId ?? null,
        created_at: createdAt,
      },
      { onConflict: "community_id,external_message_id" }
    )
    .select(
      `
      id,
      community_id,
      channel_id,
      identity_id,
      external_message_id,
      content,
      attachments,
      direction,
      reply_to,
      created_at,
      deleted_at
    `
    )
    .single();

  await emitEvent(admin, {
    workspaceId,
    communityId,
    type: "message.created",
    payload: {
      message_id: savedRow?.id ?? null,
      channel_id: channelId,
      platform: "discord",
      direction: "out",
      content,
      external_message_id: sent.id,
    },
  });

  return {
    ok: true,
    externalMessageId: sent.id,
    savedMessage: savedRow ? { ...savedRow, identities: null } : null,
  };
}
