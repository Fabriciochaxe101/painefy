import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  TELEGRAM_ALLOWED_UPDATES,
  formatTelegramExternalMessageId,
  normalizeTelegramMessage,
  parseTelegramChannelRef,
  parseTelegramNumericMessageId,
} from "../lib/adapters/telegram-pure.ts";
import {
  clearLocalTelegramDedupCache,
  isDuplicateTelegramUpdateDistributed,
} from "../lib/adapters/telegram-dedup.ts";
import { hashSecretSha256, timingSafeEqualStr } from "../lib/security/crypto.ts";

test("Telegram: normalização de grupo, tópico, canal (channel_post sem from), privado e anexos", () => {
  assert.ok(TELEGRAM_ALLOWED_UPDATES.includes("message"));
  assert.ok(TELEGRAM_ALLOWED_UPDATES.includes("edited_message"));
  assert.ok(TELEGRAM_ALLOWED_UPDATES.includes("channel_post"));
  assert.ok(TELEGRAM_ALLOWED_UPDATES.includes("edited_channel_post"));
  assert.ok(TELEGRAM_ALLOWED_UPDATES.includes("my_chat_member"));

  // 1. Grupo comum
  const groupMsg = normalizeTelegramMessage("8920755662", {
    message_id: 15,
    date: 1760000000,
    text: "Olá pessoal!",
    from: { id: 9988, first_name: "Ana", username: "anadev" },
    chat: { id: -10011223344, type: "supergroup", title: "Ofertas VIP" },
  });
  assert.ok(groupMsg);
  assert.equal(groupMsg.channelExternalId, "-10011223344");
  assert.equal(groupMsg.channelName, "Ofertas VIP");
  assert.equal(groupMsg.channelType, "supergroup");
  assert.equal(groupMsg.externalMessageId, "-10011223344:15");
  assert.equal(groupMsg.externalUserId, "9988");

  // 2. Tópico (message_thread_id) + prevenção de colisão de message_id entre chats diferentes
  const topicMsg = normalizeTelegramMessage("8920755662", {
    message_id: 15,
    message_thread_id: 77,
    is_topic_message: true,
    date: 1760000010,
    text: "Dúvida no tópico",
    from: { id: 9988, first_name: "Ana" },
    chat: { id: -10099887766, type: "supergroup", title: "Grupo Fórum" },
    reply_to_message: { message_id: 10 },
  });
  assert.ok(topicMsg);
  assert.equal(topicMsg.channelExternalId, "-10099887766:77");
  assert.equal(topicMsg.parentExternalId, "-10099887766");
  assert.equal(topicMsg.threadExternalId, "77");
  assert.equal(topicMsg.channelType, "thread");
  assert.notEqual(topicMsg.externalMessageId, groupMsg.externalMessageId);
  assert.equal(topicMsg.replyToExternalId, "-10099887766:10");

  // Parse reverso mantém compatibilidade com sendMessage/deleteMessage/reply_parameters
  assert.deepEqual(parseTelegramChannelRef(topicMsg.channelExternalId), {
    chatId: "-10099887766",
    threadId: 77,
  });
  assert.equal(parseTelegramNumericMessageId(topicMsg.externalMessageId), 15);
  assert.equal(parseTelegramNumericMessageId("42"), 42);

  // 3. Channel post sem campo `from` (e com foto)
  const channelPost = normalizeTelegramMessage("8920755662", {
    message_id: 3,
    date: 1760000020,
    edit_date: 1760000030,
    caption: "Promoção atualizada",
    chat: { id: -100555666, type: "channel", title: "Canal ReviewLar", username: "reviewlar" },
    photo: [{ file_id: "photo-file-1", file_size: 4096 }],
  }, true);
  assert.ok(channelPost);
  assert.equal(channelPost.displayName, "Canal ReviewLar");
  assert.equal(channelPost.username, "reviewlar");
  assert.equal(channelPost.channelType, "channel");
  assert.equal(channelPost.attachments.length, 1);
  assert.equal(channelPost.attachments[0]?.url, "tg://file/photo-file-1");
  assert.ok(channelPost.editedAt);

  // 4. Ignora bots próprios para evitar loop
  const botEcho = normalizeTelegramMessage("8920755662", {
    message_id: 99,
    date: 1760000040,
    text: "eco",
    from: { id: 8920755662, is_bot: true, first_name: "Bot" },
    chat: { id: -10011223344, type: "supergroup" },
  });
  assert.equal(botEcho, null);
});

test("Telegram: validação de segredo de webhook, isolamento por workspace, deduplicação e sincronização Inbox", async () => {
  const secret = "tg_webhook_secret_token";
  const expectedHash = hashSecretSha256(secret);
  assert.equal(timingSafeEqualStr(hashSecretSha256(secret), expectedHash), true);
  assert.equal(timingSafeEqualStr(hashSecretSha256("wrong"), expectedHash), false);

  assert.equal(formatTelegramExternalMessageId(-1001, 55), "-1001:55");

  clearLocalTelegramDedupCache();
  const seen = new Set<string>();
  const dedupAdmin = {
    from() {
      return {
        async insert(row: { community_id: string; update_id: number }) {
          const key = `${row.community_id}:${row.update_id}`;
          if (seen.has(key)) return { error: { code: "23505" } };
          seen.add(key);
          return { error: null };
        },
      };
    },
  };
  assert.equal(
    (await isDuplicateTelegramUpdateDistributed(dedupAdmin, "comm-a", 1001)).duplicate,
    false
  );
  // Mesmo update_id na mesma comunidade é bloqueado
  clearLocalTelegramDedupCache();
  assert.equal(
    (await isDuplicateTelegramUpdateDistributed(dedupAdmin, "comm-a", 1001)).duplicate,
    true
  );
  // Mesmo update_id em outra comunidade/workspace não colide
  assert.equal(
    (await isDuplicateTelegramUpdateDistributed(dedupAdmin, "comm-b", 1001)).duplicate,
    false
  );

  // Contratos críticos de rota e UI realtime do Inbox
  const webhookRoute = fs.readFileSync(
    path.join(process.cwd(), "app/api/telegram/[communityId]/route.ts"),
    "utf8"
  );
  assert.match(webhookRoute, /edited_channel_post/);
  assert.match(webhookRoute, /timingSafeEqualStr/);

  const inboxClient = fs.readFileSync(
    path.join(process.cwd(), "components/inbox/InboxClient.tsx"),
    "utf8"
  );
  assert.match(inboxClient, /table:\s*"channels"/);
  assert.match(inboxClient, /pollFirstChannels/);

  const outboxRoute = fs.readFileSync(
    path.join(process.cwd(), "app/api/outbox/route.ts"),
    "utf8"
  );
  assert.match(outboxRoute, /executeTelegramOutbox/);
  assert.match(outboxRoute, /reserveTelegramRateSlot/);
});
