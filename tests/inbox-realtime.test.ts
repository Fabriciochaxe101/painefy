import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import type {
  InboxChannelListItem,
  InboxMessageRow,
} from "../components/inbox/types.ts";
import {
  MAX_CHANNEL_MESSAGES,
  attachOutboxMetadataToMessage,
  createClientMessageId,
  markMessageDeliveryFailed,
  mergeInboxChannels,
  reconcileMessageBatch,
  reconcileSingleMessage,
} from "../lib/inbox/reconcile.ts";

const COMM_ID = "11111111-1111-4111-8111-111111111111";
const CH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CH_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function makeMsg(
  overrides: Partial<InboxMessageRow> & Pick<InboxMessageRow, "id">
): InboxMessageRow {
  return {
    community_id: COMM_ID,
    channel_id: CH_A,
    identity_id: null,
    external_message_id: null,
    content: "Mensagem teste",
    attachments: [],
    direction: "out",
    reply_to: null,
    created_at: "2026-12-02T05:00:00.000Z",
    deleted_at: null,
    identities: null,
    ...overrides,
  };
}

function makeChannel(
  overrides: Partial<InboxChannelListItem> & Pick<InboxChannelListItem, "id" | "name">
): InboxChannelListItem {
  return {
    community_id: COMM_ID,
    external_id: overrides.id,
    parent_id: null,
    parent_external_id: null,
    category_name: null,
    position: 0,
    type: "text",
    metadata: {},
    lastMessageAuthor: null,
    lastMessagePreview: null,
    lastActivityAt: null,
    unreadCount: 0,
    ...overrides,
  };
}

test("Cenário 1 & 3: envio normal -> HTTP antes do Realtime e polling nunca duplica", () => {
  const clientMessageId = createClientMessageId();
  const optimistic = makeMsg({
    id: `optimistic-${clientMessageId}`,
    clientMessageId,
    content: "Olá comunidade!",
    deliveryStatus: "pending",
    created_at: "2026-12-02T05:00:01.000Z",
  });

  // 1. Inserção otimista
  let state = reconcileSingleMessage([], optimistic, { activeChannelId: CH_A });
  assert.equal(state.length, 1);

  // 2. Resposta HTTP /api/outbox retorna row persistida com outboxId + clientMessageId
  const saved = makeMsg({
    id: "db-msg-1",
    clientMessageId,
    outboxId: "obx-1",
    external_message_id: "ext-1",
    content: "Olá comunidade!",
    deliveryStatus: "sent",
    created_at: "2026-12-02T05:00:01.200Z",
  });
  state = reconcileSingleMessage(state, saved, { activeChannelId: CH_A });
  assert.equal(state.length, 1);
  assert.equal(state[0].id, "db-msg-1");
  assert.equal(state[0].deliveryStatus, "sent");

  // 3. Evento Realtime subsequente chega sem clientMessageId/outboxId
  const rtEvent = makeMsg({
    id: "db-msg-1",
    external_message_id: "ext-1",
    content: "Olá comunidade!",
    deliveryStatus: "sent",
    created_at: "2026-12-02T05:00:01.200Z",
  });
  state = reconcileSingleMessage(state, rtEvent, { activeChannelId: CH_A });
  assert.equal(state.length, 1);

  // 4. Polling retorna o snapshot do banco
  state = reconcileMessageBatch(state, [rtEvent], {
    activeChannelId: CH_A,
    pruneOrphanOutbox: true,
  });
  assert.equal(state.length, 1);
  assert.equal(state[0].id, "db-msg-1");
});

test("Cenário 2: Realtime chega ANTES da resposta HTTP (Discord e Telegram) sem duplicação", () => {
  const clientMessageId = "cm-race-before-http";
  const optimistic = makeMsg({
    id: `optimistic-${clientMessageId}`,
    clientMessageId,
    content: "Resposta antes do HTTP",
    deliveryStatus: "pending",
    created_at: "2026-12-02T05:01:00.000Z",
  });

  let state = reconcileSingleMessage([], optimistic, { activeChannelId: CH_A });

  // Realtime INSERT chega primeiro sem clientMessageId/outboxId
  const rtMsg = makeMsg({
    id: "db-msg-2",
    external_message_id: "tg-42",
    content: "Resposta antes do HTTP",
    deliveryStatus: "sent",
    created_at: "2026-12-02T05:01:00.150Z",
  });
  state = reconcileSingleMessage(state, rtMsg, { activeChannelId: CH_A });
  assert.equal(state.length, 1);
  assert.equal(state[0].id, "db-msg-2");

  // Depois chega o retorno HTTP de POST /api/outbox
  const httpMsg = makeMsg({
    id: "db-msg-2",
    clientMessageId,
    outboxId: "obx-2",
    external_message_id: "tg-42",
    content: "Resposta antes do HTTP",
    deliveryStatus: "sent",
    created_at: "2026-12-02T05:01:00.150Z",
  });
  state = reconcileSingleMessage(state, httpMsg, { activeChannelId: CH_A });
  assert.equal(state.length, 1);
  assert.equal(state[0].id, "db-msg-2");
  assert.equal(state[0].outboxId, "obx-2");
});

test("Cenário 4: Polling durante envio em voo (injetando outbox-*) não cria cópia paralela", () => {
  const clientMessageId = "cm-in-flight";
  const optimistic = makeMsg({
    id: `optimistic-${clientMessageId}`,
    clientMessageId,
    content: "Em andamento",
    deliveryStatus: "pending",
    created_at: "2026-12-02T05:02:00.000Z",
  });

  let state = reconcileSingleMessage([], optimistic, { activeChannelId: CH_A });

  // Polling rodou enquanto POST /api/outbox estava no meio e trouxe outbox-* com clientMessageId
  const queuedFromPoll = makeMsg({
    id: "outbox-obx-3",
    outboxId: "obx-3",
    clientMessageId,
    content: "Em andamento",
    deliveryStatus: "processing",
    created_at: "2026-12-02T05:02:00.050Z",
  });
  state = reconcileMessageBatch(state, [queuedFromPoll], {
    activeChannelId: CH_A,
    pruneOrphanOutbox: true,
  });
  assert.equal(state.length, 1);
  assert.equal(state[0].clientMessageId, clientMessageId);

  // Worker ou outbox UPDATE conclui com saved_message_id após Realtime
  const persisted = makeMsg({
    id: "db-msg-3",
    outboxId: "obx-3",
    clientMessageId,
    external_message_id: "ext-3",
    content: "Em andamento",
    deliveryStatus: "sent",
    created_at: "2026-12-02T05:02:00.300Z",
  });
  state = reconcileSingleMessage(state, persisted, { activeChannelId: CH_A });
  assert.equal(state.length, 1);
  assert.equal(state[0].id, "db-msg-3");
});

test("Cenário 5 & 6: Dois envios rápidos com textos idênticos NUNCA colidem nem perdem uma mensagem", () => {
  const c1 = "cm-identical-1";
  const c2 = "cm-identical-2";

  const opt1 = makeMsg({
    id: `optimistic-${c1}`,
    clientMessageId: c1,
    content: "oi",
    deliveryStatus: "pending",
    created_at: "2026-12-02T05:03:00.000Z",
  });
  const opt2 = makeMsg({
    id: `optimistic-${c2}`,
    clientMessageId: c2,
    content: "oi",
    deliveryStatus: "pending",
    created_at: "2026-12-02T05:03:00.100Z",
  });

  let state = reconcileSingleMessage([], opt1, { activeChannelId: CH_A });
  state = reconcileSingleMessage(state, opt2, { activeChannelId: CH_A });
  assert.equal(state.length, 2);

  // Mesmo se Realtime INSERT chegar antes para db-id-2 e db-id-1 sem clientMessageId,
  // quando HTTP/outbox correlation traz os pares (c1 -> db-1, c2 -> db-2), tudo converge para 2 itens exatos.
  const rt2 = makeMsg({
    id: "db-oi-2",
    content: "oi",
    deliveryStatus: "sent",
    created_at: "2026-12-02T05:03:00.250Z",
  });
  const rt1 = makeMsg({
    id: "db-oi-1",
    content: "oi",
    deliveryStatus: "sent",
    created_at: "2026-12-02T05:03:00.150Z",
  });

  state = reconcileSingleMessage(state, rt2, { activeChannelId: CH_A });
  state = reconcileSingleMessage(state, rt1, { activeChannelId: CH_A });

  // HTTP / outbox correlação definitiva
  state = reconcileSingleMessage(
    state,
    makeMsg({
      id: "db-oi-1",
      clientMessageId: c1,
      outboxId: "obx-oi-1",
      content: "oi",
      deliveryStatus: "sent",
      created_at: "2026-12-02T05:03:00.150Z",
    }),
    { activeChannelId: CH_A }
  );
  state = reconcileSingleMessage(
    state,
    makeMsg({
      id: "db-oi-2",
      clientMessageId: c2,
      outboxId: "obx-oi-2",
      content: "oi",
      deliveryStatus: "sent",
      created_at: "2026-12-02T05:03:00.250Z",
    }),
    { activeChannelId: CH_A }
  );

  assert.equal(state.length, 2);
  assert.deepEqual(
    state.map((m) => m.id),
    ["db-oi-1", "db-oi-2"]
  );
});

test("Cenário 7: Envio apenas com anexo sem texto reconcilia sem colidir com outro anexo", () => {
  const c1 = "cm-att-1";
  const opt1 = makeMsg({
    id: `optimistic-${c1}`,
    clientMessageId: c1,
    content: "",
    attachments: [{ url: "/api/media/a.png", name: "a.png", size: 120 }],
    deliveryStatus: "pending",
    created_at: "2026-12-02T05:04:00.000Z",
  });
  let state = reconcileSingleMessage([], opt1, { activeChannelId: CH_A });

  // Outro envio antigo só com anexo diferente não deve mesclar
  const olderOther = makeMsg({
    id: "db-att-old",
    content: "",
    attachments: [{ url: "/api/media/old.png", name: "old.png", size: 90 }],
    deliveryStatus: "sent",
    created_at: "2026-12-02T05:03:50.000Z",
  });
  state = reconcileSingleMessage(state, olderOther, { activeChannelId: CH_A });
  assert.equal(state.length, 2);

  // Confirmação do novo anexo reconcilia exatamente o otimista pendente
  const confirmed = makeMsg({
    id: "db-att-1",
    clientMessageId: c1,
    outboxId: "obx-att-1",
    content: "",
    attachments: [{ url: "/api/media/a.png", name: "a.png", size: 120 }],
    deliveryStatus: "sent",
    created_at: "2026-12-02T05:04:00.200Z",
  });
  state = reconcileSingleMessage(state, confirmed, { activeChannelId: CH_A });
  assert.equal(state.length, 2);
  assert.deepEqual(
    state.map((m) => m.id),
    ["db-att-old", "db-att-1"]
  );
});

test("Cenário 8: Outbox UPDATE com saved_message_id funde placeholder e remove órfãos na reconexão", () => {
  let state: InboxMessageRow[] = [
    makeMsg({
      id: "optimistic-c9",
      clientMessageId: "c9",
      outboxId: "obx-9",
      content: "Via worker",
      deliveryStatus: "pending",
      created_at: "2026-12-02T05:05:00.000Z",
    }),
    makeMsg({
      id: "db-9",
      external_message_id: "discord-9",
      content: "Via worker",
      deliveryStatus: "sent",
      created_at: "2026-12-02T05:05:00.200Z",
    }),
    makeMsg({
      id: "outbox-obx-stale",
      outboxId: "obx-stale",
      content: "Antiga já concluída",
      deliveryStatus: "processing",
      created_at: "2026-12-02T04:50:00.000Z",
    }),
  ];

  // Evento Realtime UPDATE em outbox com saved_message_id
  state = attachOutboxMetadataToMessage(state, {
    outboxId: "obx-9",
    clientMessageId: "c9",
    savedMessageId: "db-9",
    deliveryStatus: "sent",
    deliveryError: null,
  });

  // Catch-up polling após reconexão do Realtime remove outbox-obx-stale
  state = reconcileMessageBatch(
    state,
    [
      makeMsg({
        id: "db-9",
        outboxId: "obx-9",
        clientMessageId: "c9",
        external_message_id: "discord-9",
        content: "Via worker",
        deliveryStatus: "sent",
        created_at: "2026-12-02T05:05:00.200Z",
      }),
    ],
    { activeChannelId: CH_A, pruneOrphanOutbox: true }
  );

  assert.equal(state.length, 1);
  assert.equal(state[0].id, "db-9");
  assert.equal(state[0].deliveryStatus, "sent");
});

test("Cenário 9: Troca rápida de canal descarta eventos de outro canal", () => {
  const msgFromOldChannel = makeMsg({
    id: "db-old-ch",
    channel_id: CH_A,
    content: "Não vazar para CH_B",
  });
  const msgFromNewChannel = makeMsg({
    id: "db-new-ch",
    channel_id: CH_B,
    content: "Mensagem certa de CH_B",
  });

  let state = reconcileSingleMessage([], msgFromOldChannel, {
    activeChannelId: CH_B,
  });
  assert.equal(state.length, 0);

  state = reconcileSingleMessage(state, msgFromNewChannel, {
    activeChannelId: CH_B,
  });
  assert.equal(state.length, 1);
  assert.equal(state[0].id, "db-new-ch");
});

test("Cenário 10 & 13: Retorno à Inbox e chegada de nova conversa mesclam canais sem F5", () => {
  const oldChannel = makeChannel({
    id: CH_A,
    name: "geral",
    lastActivityAt: "2026-12-02T04:00:00.000Z",
    lastMessagePreview: "Antiga",
    unreadCount: 0,
  });
  const newerServerChannels = [
    makeChannel({
      id: CH_A,
      name: "geral",
      lastActivityAt: "2026-12-02T05:10:00.000Z",
      lastMessagePreview: "Nova msg",
      unreadCount: 0,
    }),
    makeChannel({
      id: CH_B,
      name: "Telegram VIP",
      lastActivityAt: "2026-12-02T05:12:00.000Z",
      lastMessagePreview: "Oi suporte!",
      unreadCount: 2,
    }),
  ];

  // Mesmo se houver prop inicial desatualizada depois de estado mais novo, ou servidor com canal novo:
  let merged = mergeInboxChannels([oldChannel], newerServerChannels, CH_A);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, CH_B); // mais recente no topo
  assert.equal(merged[0].unreadCount, 2);
  assert.equal(merged[1].unreadCount, 0);

  // Cache SSR antigo com CH_A às 04:00 não pode regredir o estado já atualizado de 05:10
  merged = mergeInboxChannels(merged, [oldChannel, newerServerChannels[1]], CH_A);
  assert.equal(
    merged.find((c) => c.id === CH_A)?.lastMessagePreview,
    "Nova msg"
  );
});

test("Cenário 11 & 12: UPDATE de mensagem inbound (Discord/Telegram) preserva identity e não duplica", () => {
  const inboundInitial = makeMsg({
    id: "db-in-1",
    direction: "in",
    identity_id: "id-user-1",
    content: "Oi",
    identities: {
      id: "id-user-1",
      person_id: "p-1",
      platform: "telegram",
      external_user_id: "999",
      username: "maria",
      avatar_url: null,
      first_seen_at: "2026-12-01T00:00:00.000Z",
      last_seen_at: "2026-12-02T05:00:00.000Z",
      people: {
        id: "p-1",
        display_name: "Maria Silva",
        avatar_url: null,
        notes: "",
        tags: [],
      },
    },
  });

  let state = reconcileSingleMessage([], inboundInitial, {
    activeChannelId: CH_A,
  });

  // Realtime UPDATE traz conteúdo editado com identities null/omitido
  const edited = makeMsg({
    id: "db-in-1",
    direction: "in",
    identity_id: "id-user-1",
    content: "Oi (editado)",
    edited_at: "2026-12-02T05:06:00.000Z",
    identities: null,
  });

  state = reconcileSingleMessage(state, edited, { activeChannelId: CH_A });
  assert.equal(state.length, 1);
  assert.equal(state[0].content, "Oi (editado)");
  assert.equal(state[0].identities?.people?.display_name, "Maria Silva");
});

test("Cenário 14: Falha no envio preserva retry, snapshot não apaga falha e sucesso nunca regride para falha", () => {
  const clientMessageId = "cm-fail-1";
  const opt = makeMsg({
    id: `optimistic-${clientMessageId}`,
    clientMessageId,
    content: "Vai falhar",
    deliveryStatus: "pending",
    created_at: "2026-12-02T05:07:00.000Z",
  });

  let state = reconcileSingleMessage([], opt, { activeChannelId: CH_A });
  state = markMessageDeliveryFailed(state, {
    id: opt.id,
    clientMessageId,
    errorMessage: "Bot sem permissão",
  });
  assert.equal(state[0].deliveryStatus, "failed");

  // Mesmo com replaceSnapshot=true durante refresh, mensagem falhada local permanece para retry
  state = reconcileMessageBatch(state, [], {
    activeChannelId: CH_A,
    replaceSnapshot: true,
  });
  assert.equal(state.length, 1);
  assert.equal(state[0].deliveryStatus, "failed");

  // Se uma mensagem já foi persistida, erro tardio não a regride para failed
  const confirmedState = reconcileSingleMessage(
    [],
    makeMsg({
      id: "db-ok-1",
      clientMessageId: "cm-ok",
      outboxId: "obx-ok",
      content: "Já enviada",
      deliveryStatus: "sent",
    }),
    { activeChannelId: CH_A }
  );
  const afterStaleError = markMessageDeliveryFailed(confirmedState, {
    clientMessageId: "cm-ok",
    outboxId: "obx-ok",
    errorMessage: "Erro espúrio",
  });
  assert.equal(afterStaleError[0].deliveryStatus, "sent");
});

test("Estado de mensagens respeita limite máximo em memória sem crescer indefinidamente", () => {
  const batch: InboxMessageRow[] = [];
  for (let i = 0; i < MAX_CHANNEL_MESSAGES + 40; i += 1) {
    batch.push(
      makeMsg({
        id: `db-bulk-${i}`,
        content: `Msg ${i}`,
        created_at: new Date(Date.UTC(2026, 11, 2, 0, 0, i)).toISOString(),
      })
    );
  }
  const state = reconcileMessageBatch([], batch, { activeChannelId: CH_A });
  assert.equal(state.length, MAX_CHANNEL_MESSAGES);
});

test("Invariantes de integração no frontend e rotas da Inbox", () => {
  const root = process.cwd();
  const chatArea = fs.readFileSync(
    path.join(root, "components/inbox/ChatArea.tsx"),
    "utf8"
  );
  const inboxClient = fs.readFileSync(
    path.join(root, "components/inbox/InboxClient.tsx"),
    "utf8"
  );
  const outboxRoute = fs.readFileSync(
    path.join(root, "app/api/outbox/route.ts"),
    "utf8"
  );
  const messagesRoute = fs.readFileSync(
    path.join(root, "app/api/inbox/messages/route.ts"),
    "utf8"
  );
  const migration0035 = fs.readFileSync(
    path.join(
      root,
      "supabase/migrations/0035_realtime_channels_publication.sql"
    ),
    "utf8"
  );

  assert.match(chatArea, /submittingRef/);
  assert.match(inboxClient, /reconcileSingleMessage/);
  assert.match(inboxClient, /reconcileMessageBatch/);
  assert.match(inboxClient, /visibilitychange/);
  assert.match(inboxClient, /syncSidebar=1/);
  assert.match(outboxRoute, /clientMessageId/);
  assert.match(outboxRoute, /saved_message_id/);
  assert.match(messagesRoute, /sidebarChannels/);
  assert.match(messagesRoute, /clientMessageId/);
  assert.match(migration0035, /alter publication supabase_realtime add table public\.channels/i);
});
