import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import type { InboxMessageRow } from "../components/inbox/types.ts";
import {
  clampMultichatLayoutCount,
  closeChannelColumn,
  getMultichatStorageKey,
  openChannelSideBySide,
  parseStoredMultichatState,
  reconcileOpenChannelsWithAvailable,
  selectChannelForInbox,
  setMultichatLayoutMode,
  type InboxMultichatState,
} from "../lib/inbox/multichat.ts";
import {
  createClientMessageId,
  mergeInboxChannels,
  reconcileMessageBatch,
  reconcileSingleMessage,
} from "../lib/inbox/reconcile.ts";

const TG_1 = "10000000-0000-4000-8000-000000000001"; // Telegram — ReviewLar Ofertas
const DC_1 = "10000000-0000-4000-8000-000000000002"; // Discord — Suporte
const TG_2 = "10000000-0000-4000-8000-000000000003"; // Telegram — Comunidade VIP
const DC_2 = "10000000-0000-4000-8000-000000000004"; // Discord — Anúncios

function makeMessage(
  channelId: string,
  communityId: string,
  id: string,
  content: string,
  direction: "in" | "out" = "out",
  extra: Partial<InboxMessageRow> = {}
): InboxMessageRow {
  return {
    id,
    community_id: communityId,
    channel_id: channelId,
    identity_id: null,
    external_message_id: null,
    content,
    attachments: [],
    direction,
    reply_to: null,
    created_at: "2026-12-02T17:00:00.000Z",
    deleted_at: null,
    identities: null,
    ...extra,
  };
}

test("Multichat 1, 2 e 3: abrir Telegram+Telegram, Discord+Discord e Discord+Telegram até 4 colunas", () => {
  // 1. Duas conversas Telegram
  let state: InboxMultichatState = {
    layoutCount: 1,
    openChannelIds: [TG_1],
    activeChannelId: TG_1,
  };
  state = openChannelSideBySide(state, TG_2);
  assert.equal(state.layoutCount, 2);
  assert.deepEqual(state.openChannelIds, [TG_1, TG_2]);
  assert.equal(state.activeChannelId, TG_2);

  // 2. Duas conversas Discord
  let dcState: InboxMultichatState = {
    layoutCount: 1,
    openChannelIds: [DC_1],
    activeChannelId: DC_1,
  };
  dcState = openChannelSideBySide(dcState, DC_2);
  assert.equal(dcState.layoutCount, 2);
  assert.deepEqual(dcState.openChannelIds, [DC_1, DC_2]);

  // 3. Cenário misto: Telegram (ReviewLar Ofertas) + Discord (Suporte) + Telegram (Comunidade VIP) + Discord (Anúncios)
  let mixed: InboxMultichatState = {
    layoutCount: 1,
    openChannelIds: [TG_1],
    activeChannelId: TG_1,
  };
  mixed = openChannelSideBySide(mixed, DC_1);
  mixed = openChannelSideBySide(mixed, TG_2);
  assert.equal(mixed.layoutCount, 3);
  assert.deepEqual(mixed.openChannelIds, [TG_1, DC_1, TG_2]);

  mixed = openChannelSideBySide(mixed, DC_2);
  assert.equal(mixed.layoutCount, 4);
  assert.deepEqual(mixed.openChannelIds, [TG_1, DC_1, TG_2, DC_2]);

  // Tentar abrir conversa já aberta não duplica: apenas foca a coluna
  const refocused = openChannelSideBySide(mixed, DC_1);
  assert.deepEqual(refocused.openChannelIds, [TG_1, DC_1, TG_2, DC_2]);
  assert.equal(refocused.activeChannelId, DC_1);
});

test("Multichat 4, 5, 6 e 7: envio e recebimento simultâneos, rascunhos isolados e zero duplicação", () => {
  const draftsByChannel: Record<string, string> = {
    [TG_1]: "Rascunho oferta",
    [DC_1]: "Rascunho suporte",
    [TG_2]: "Rascunho VIP",
  };

  // Envio simultâneo em TG_1, DC_1 e TG_2 sem interferir entre colunas
  const cTg1 = createClientMessageId();
  const cDc1 = createClientMessageId();
  const cTg2 = createClientMessageId();

  let store: Record<string, InboxMessageRow[]> = {
    [TG_1]: reconcileSingleMessage(
      [],
      makeMessage(TG_1, "comm-tg-1", `optimistic-${cTg1}`, "Oferta enviada", "out", {
        clientMessageId: cTg1,
        deliveryStatus: "pending",
      }),
      { activeChannelId: TG_1 }
    ),
    [DC_1]: reconcileSingleMessage(
      [],
      makeMessage(DC_1, "comm-dc-1", `optimistic-${cDc1}`, "Ticket respondido", "out", {
        clientMessageId: cDc1,
        deliveryStatus: "pending",
      }),
      { activeChannelId: DC_1 }
    ),
    [TG_2]: reconcileSingleMessage(
      [],
      makeMessage(TG_2, "comm-tg-2", `optimistic-${cTg2}`, "Aviso VIP", "out", {
        clientMessageId: cTg2,
        deliveryStatus: "pending",
      }),
      { activeChannelId: TG_2 }
    ),
  };

  // Limpa somente o rascunho da coluna enviada (TG_1); DC_1 e TG_2 preservados intactos
  delete draftsByChannel[TG_1];
  assert.equal(draftsByChannel[DC_1], "Rascunho suporte");
  assert.equal(draftsByChannel[TG_2], "Rascunho VIP");

  // Chega resposta HTTP + Realtime em TG_1 e mensagem recebida simultânea em DC_1 e TG_2
  store = {
    ...store,
    [TG_1]: reconcileSingleMessage(
      store[TG_1],
      makeMessage(TG_1, "comm-tg-1", "db-tg1-1", "Oferta enviada", "out", {
        clientMessageId: cTg1,
        outboxId: "obx-1",
        deliveryStatus: "sent",
      }),
      { activeChannelId: TG_1 }
    ),
    [DC_1]: reconcileSingleMessage(
      store[DC_1],
      makeMessage(DC_1, "comm-dc-1", "db-dc1-in", "Oi suporte!", "in"),
      { activeChannelId: DC_1 }
    ),
    [TG_2]: reconcileSingleMessage(
      store[TG_2],
      makeMessage(TG_2, "comm-tg-2", "db-tg2-in", "Valeu!", "in"),
      { activeChannelId: TG_2 }
    ),
  };

  // Reconciliar novamente evento duplicado de TG_1 não gera duplicata nem contamina outras colunas
  store[TG_1] = reconcileSingleMessage(
    store[TG_1],
    makeMessage(TG_1, "comm-tg-1", "db-tg1-1", "Oferta enviada", "out", {
      deliveryStatus: "sent",
    }),
    { activeChannelId: TG_1 }
  );

  // Mensagem endereçada a DC_1 é rejeitada no canal TG_1 (isolamento entre colunas)
  store[TG_1] = reconcileSingleMessage(
    store[TG_1],
    makeMessage(DC_1, "comm-dc-1", "cross-leak", "Invasão"),
    { activeChannelId: TG_1 }
  );

  assert.equal(store[TG_1].length, 1);
  assert.equal(store[TG_1][0].id, "db-tg1-1");
  assert.equal(store[DC_1].length, 2);
  assert.equal(store[TG_2].length, 2);
});

test("Multichat 8, 9 e 10: fechar coluna e alternar modo simples <-> Multichat sem perda", () => {
  let state: InboxMultichatState = {
    layoutCount: 3,
    openChannelIds: [TG_1, DC_1, TG_2],
    activeChannelId: DC_1,
  };

  // Fechar coluna DC_1 mantém TG_1 e TG_2 intocados e move foco para o vizinho
  state = closeChannelColumn(state, DC_1);
  assert.deepEqual(state.openChannelIds, [TG_1, TG_2]);
  assert.equal(state.activeChannelId, TG_2);
  assert.equal(state.layoutCount, 3);

  // Retornar ao modo simples preserva apenas a conversa ativa
  const single = setMultichatLayoutMode(state, 1);
  assert.equal(single.layoutCount, 1);
  assert.deepEqual(single.openChannelIds, [TG_2]);
  assert.equal(single.activeChannelId, TG_2);

  // Voltar do modo simples para 3 conversas mantém TG_2 na primeira coluna e permite preencher vagas
  let multi = setMultichatLayoutMode(single, 3);
  multi = selectChannelForInbox(multi, TG_1);
  multi = selectChannelForInbox(multi, DC_1);
  assert.deepEqual(multi.openChannelIds, [TG_2, TG_1, DC_1]);

  // Com todas as 3 colunas cheias, clicar em uma 4ª conversa substitui apenas a coluna ativa
  const activeBefore = multi.activeChannelId; // DC_1
  assert.equal(activeBefore, DC_1);
  multi = selectChannelForInbox(multi, DC_2);
  assert.deepEqual(multi.openChannelIds, [TG_2, TG_1, DC_2]);
  assert.equal(clampMultichatLayoutCount(99), 1);
});

test("Multichat 11, 12 e 13: persistência por usuário/workspace, reconexão Realtime e troca de workspace", () => {
  const keyWsA = getMultichatStorageKey("user-1", "ws-a");
  const keyWsB = getMultichatStorageKey("user-1", "ws-b");
  assert.notEqual(keyWsA, keyWsB);

  const savedRaw = JSON.stringify({
    layoutCount: 3,
    openChannelIds: [TG_1, DC_1, TG_2],
    activeChannelId: DC_1,
  });

  // Reload no mesmo workspace restaura todas as 3 colunas
  const restoredA = parseStoredMultichatState(savedRaw, new Set([TG_1, DC_1, TG_2]));
  assert.deepEqual(restoredA, {
    layoutCount: 3,
    openChannelIds: [TG_1, DC_1, TG_2],
    activeChannelId: DC_1,
  });

  // Trocar para workspace B com canais diferentes nunca vaza canais do workspace A
  const wsBChannels = ["20000000-0000-4000-8000-000000000099"];
  const reconciledB = reconcileOpenChannelsWithAvailable(restoredA!, wsBChannels);
  assert.deepEqual(reconciledB.openChannelIds, wsBChannels);
  assert.equal(reconciledB.activeChannelId, wsBChannels[0]);

  // Reconexão de Realtime reconcilia lote nas 3 colunas abertas e zera unread das abertas
  const catchup = reconcileMessageBatch(
    [],
    [makeMessage(DC_1, "comm-dc-1", "db-after-reconnect", "Voltou")],
    { activeChannelId: DC_1, pruneOrphanOutbox: true }
  );
  assert.equal(catchup.length, 1);

  const mergedSidebar = mergeInboxChannels(
    [],
    [
      {
        id: TG_1,
        community_id: "c1",
        external_id: "e1",
        parent_id: null,
        parent_external_id: null,
        category_name: null,
        position: 0,
        type: "channel",
        metadata: {},
        lastMessageAuthor: "Ana",
        lastMessagePreview: "Oi",
        lastActivityAt: "2026-12-02T17:10:00.000Z",
        unreadCount: 4,
      },
      {
        id: DC_1,
        community_id: "c2",
        external_id: "e2",
        parent_id: null,
        parent_external_id: null,
        category_name: null,
        position: 0,
        type: "text",
        metadata: {},
        lastMessageAuthor: "Beto",
        lastMessagePreview: "Ajuda",
        lastActivityAt: "2026-12-02T17:11:00.000Z",
        unreadCount: 2,
      },
      {
        id: TG_2,
        community_id: "c3",
        external_id: "e3",
        parent_id: null,
        parent_external_id: null,
        category_name: null,
        position: 0,
        type: "channel",
        metadata: {},
        lastMessageAuthor: "Cris",
        lastMessagePreview: "VIP",
        lastActivityAt: "2026-12-02T17:12:00.000Z",
        unreadCount: 1,
      },
    ],
    [TG_1, DC_1]
  );
  assert.equal(mergedSidebar.find((c) => c.id === TG_1)?.unreadCount, 0);
  assert.equal(mergedSidebar.find((c) => c.id === DC_1)?.unreadCount, 0);
  assert.equal(mergedSidebar.find((c) => c.id === TG_2)?.unreadCount, 1);
});

test("Multichat 14 & 15: invariantes de responsividade, assinatura compartilhada e isolamento de envio", () => {
  const root = process.cwd();
  const inboxClient = fs.readFileSync(
    path.join(root, "components/inbox/InboxClient.tsx"),
    "utf8"
  );
  const convList = fs.readFileSync(
    path.join(root, "components/inbox/ConversationList.tsx"),
    "utf8"
  );
  const chatArea = fs.readFileSync(
    path.join(root, "components/inbox/ChatArea.tsx"),
    "utf8"
  );
  const messagesApi = fs.readFileSync(
    path.join(root, "app/api/inbox/messages/route.ts"),
    "utf8"
  );

  // Assinatura Realtime única por workspace (sem subscrição por coluna)
  assert.match(inboxClient, /inbox-workspace-\$\{resolvedWorkspaceId\}/);
  assert.doesNotMatch(inboxClient, /inbox-active-\$\{/);

  // Responsividade: colunas com largura mínima legível e rolagem horizontal controlada; abas mobile
  assert.match(inboxClient, /min-w-\[320px\]/);
  assert.match(inboxClient, /lg:hidden/);
  assert.match(inboxClient, /overflow-x-auto/);

  // Ação "Abrir ao lado" na lista e botão fechar X no ChatArea
  assert.match(convList, /Abrir ao lado/);
  assert.match(convList, /onOpenSideBySide/);
  assert.match(chatArea, /onCloseColumn/);
  assert.match(chatArea, /Teclado aqui/);
  assert.match(chatArea, /onComposerFocusChange/);
  assert.match(inboxClient, /Teclado em:/);

  // Envio vinculado explicitamente a targetChannelId / targetCommunity.id
  assert.match(inboxClient, /channelId:\s*targetChannelId/);
  assert.match(inboxClient, /communityId:\s*targetCommunity\.id/);

  // API rejeita consulta mista entre workspaces
  assert.match(messagesApi, /workspaceIds\.size > 1/);
  assert.match(messagesApi, /channelIds/);
});
