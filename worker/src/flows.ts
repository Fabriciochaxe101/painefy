import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Message,
  type ModalSubmitInteraction,
} from "discord.js";
import { createDiscordTicketForUser } from "./automations.js";

interface FlowEffect {
  type:
    | "show_privacy_consent"
    | "send_message"
    | "ask_input"
    | "show_external_charge"
    | "waiting_event"
    | "side_effect"
    | "flow_finished";
  sessionId?: string;
  flowId?: string;
  aviso?: string;
  passoId?: string;
  texto?: string;
  imagemUrl?: string;
  colunas?: number;
  allowBack?: boolean;
  allowSkip?: boolean;
  obrigatorio?: boolean;
  valorPadrao?: string;
  selectedValues?: string[];
  botoes?: Array<{ label: string; nextPasso?: string; index: number }>;
  chave?: string;
  rotulo?: string;
  subtipo?: string;
  erro?: string;
  opcoes?: Array<{ label: string; valor: string }>;
  modalGroup?: Array<{
    passoId: string;
    chave: string;
    rotulo: string;
    subtipo: string;
    obrigatorio: boolean;
  }>;
  titulo?: string;
  pixCode?: string;
  qrPngBase64?: string;
  checkoutUrl?: string;
  expiresAt?: string;
  mostrarBotaoJaPaguei?: boolean;
  evento?: string;
  referencia?: string;
  mensagem?: string;
  actionType?: string;
  detail?: Record<string, unknown>;
  status?: string;
}

interface InternalAdvanceResponse {
  ok: boolean;
  notFound?: boolean;
  error?: string;
  session?: { id: string };
  effects: FlowEffect[];
}

interface CachedModalSpec {
  sessionId: string;
  passoId: string;
  title: string;
  fields: Array<{
    chave: string;
    rotulo: string;
    subtipo: string;
    obrigatorio: boolean;
  }>;
  expiresAt: number;
}

const modalSpecCache = new Map<string, CachedModalSpec>();

function getAppBaseUrl(): string | null {
  return process.env.APP_BASE_URL?.trim().replace(/\/+$/, "") || null;
}

async function callInternalFlowApi(
  payload: Record<string, unknown>
): Promise<InternalAdvanceResponse> {
  const baseUrl = getAppBaseUrl();
  const secret = process.env.CRON_SECRET?.trim();
  if (!baseUrl || !secret) {
    return {
      ok: false,
      effects: [],
      error: "APP_BASE_URL ou CRON_SECRET não configurado no worker.",
    };
  }

  const res = await fetch(`${baseUrl}/api/internal/flows/advance`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  return (await res.json()) as InternalAdvanceResponse;
}

async function renderDiscordFlowEffects(
  admin: SupabaseClient,
  interaction: ButtonInteraction | ChatInputCommandInteraction | ModalSubmitInteraction,
  sessionId: string | undefined,
  effects: FlowEffect[]
): Promise<void> {
  if (effects.length === 0) {
    await interaction
      .editReply({ content: "Etapa registrada." })
      .catch(() => undefined);
    return;
  }

  const textChunks: string[] = [];
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  const files: AttachmentBuilder[] = [];

  for (const eff of effects) {
    if (eff.type === "show_privacy_consent") {
      textChunks.push(`**Aviso de Privacidade**\n${eff.aviso ?? ""}`);
      if (eff.sessionId) {
        rows.push(
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(`flow_consent:${eff.sessionId}`)
              .setLabel("Aceito e continuar")
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId(`flow_cancel:${eff.sessionId}`)
              .setLabel("Cancelar")
              .setStyle(ButtonStyle.Secondary)
          )
        );
      }
      continue;
    }

    if (eff.type === "send_message") {
      if (eff.texto) textChunks.push(eff.texto);
      if (eff.botoes && eff.botoes.length > 0 && sessionId) {
        const cols = Math.max(1, Math.min(5, Number(eff.colunas ?? 1)));
        const maxRows = eff.allowBack ? 4 : 5;
        for (let i = 0; i < eff.botoes.length && rows.length < maxRows; i += cols) {
          const btnRow = new ActionRowBuilder<ButtonBuilder>();
          for (const b of eff.botoes.slice(i, i + cols)) {
            btnRow.addComponents(
              new ButtonBuilder()
                .setCustomId(`flow_btn:${sessionId}:${b.index}`)
                .setLabel(b.label.slice(0, 80))
                .setStyle(ButtonStyle.Primary)
            );
          }
          rows.push(btnRow);
        }
        if (eff.allowBack && rows.length < 5) {
          rows.push(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setCustomId(`flow_back:${sessionId}`)
                .setLabel("← Voltar")
                .setStyle(ButtonStyle.Secondary)
            )
          );
        }
      }
      continue;
    }

    if (eff.type === "ask_input") {
      const errPrefix = eff.erro ? `⚠️ ${eff.erro}\n` : "";
      textChunks.push(`${errPrefix}**${eff.rotulo ?? "Informe os dados"}**`);

      if (
        (eff.subtipo === "escolha" || eff.subtipo === "multi_escolha") &&
        eff.opcoes &&
        sessionId
      ) {
        const cols = Math.max(1, Math.min(5, Number(eff.colunas ?? 1)));
        const selectedSet = new Set(eff.selectedValues ?? []);
        const maxOptionRows = eff.subtipo === "multi_escolha" || eff.allowBack || eff.allowSkip ? 4 : 5;
        for (let i = 0; i < eff.opcoes.length && rows.length < maxOptionRows; i += cols) {
          const slice = eff.opcoes.slice(i, i + cols);
          const optRow = new ActionRowBuilder<ButtonBuilder>();
          slice.forEach((opt, offset) => {
            const isSelected = selectedSet.has(opt.valor);
            optRow.addComponents(
              new ButtonBuilder()
                .setCustomId(
                  eff.subtipo === "multi_escolha"
                    ? `flow_mopt:${sessionId}:${i + offset}`
                    : `flow_opt:${sessionId}:${i + offset}`
                )
                .setLabel(`${isSelected ? "✓ " : ""}${opt.label}`.slice(0, 80))
                .setStyle(isSelected ? ButtonStyle.Success : ButtonStyle.Primary)
            );
          });
          rows.push(optRow);
        }
        if (rows.length < 5) {
          const ctrlRow = new ActionRowBuilder<ButtonBuilder>();
          if (eff.subtipo === "multi_escolha") {
            ctrlRow.addComponents(
              new ButtonBuilder()
                .setCustomId(`flow_mconf:${sessionId}`)
                .setLabel(`Confirmar (${selectedSet.size})`)
                .setStyle(ButtonStyle.Success)
            );
          }
          if (eff.allowBack) {
            ctrlRow.addComponents(
              new ButtonBuilder()
                .setCustomId(`flow_back:${sessionId}`)
                .setLabel("← Voltar")
                .setStyle(ButtonStyle.Secondary)
            );
          }
          if (eff.allowSkip) {
            ctrlRow.addComponents(
              new ButtonBuilder()
                .setCustomId(`flow_skip:${sessionId}`)
                .setLabel("Pular")
                .setStyle(ButtonStyle.Secondary)
            );
          }
          if (ctrlRow.components.length > 0) rows.push(ctrlRow);
        }
      } else if (eff.subtipo === "sim_nao" && sessionId) {
        const ynRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`flow_yn:${sessionId}:sim`)
            .setLabel("Sim")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`flow_yn:${sessionId}:nao`)
            .setLabel("Não")
            .setStyle(ButtonStyle.Secondary)
        );
        if (eff.allowBack) {
          ynRow.addComponents(
            new ButtonBuilder()
              .setCustomId(`flow_back:${sessionId}`)
              .setLabel("← Voltar")
              .setStyle(ButtonStyle.Secondary)
          );
        }
        if (eff.allowSkip) {
          ynRow.addComponents(
            new ButtonBuilder()
              .setCustomId(`flow_skip:${sessionId}`)
              .setLabel("Pular")
              .setStyle(ButtonStyle.Secondary)
          );
        }
        rows.push(ynRow);
      } else if (sessionId && eff.passoId && eff.chave && eff.rotulo) {
        const fields = eff.modalGroup?.length
          ? eff.modalGroup
          : [
              {
                passoId: eff.passoId,
                chave: eff.chave,
                rotulo: eff.rotulo,
                subtipo: eff.subtipo || "texto",
                obrigatorio: eff.obrigatorio ?? true,
              },
            ];
        modalSpecCache.set(`${sessionId}:${eff.passoId}`, {
          sessionId,
          passoId: eff.passoId,
          title: "Preencher dados",
          fields,
          expiresAt: Date.now() + 15 * 60 * 1000,
        });

        const formRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`flow_modal:${sessionId}:${eff.passoId}`)
            .setLabel(
              fields.length > 1
                ? `Responder formulário (${fields.length} campos)`
                : "Responder"
            )
            .setStyle(ButtonStyle.Primary)
        );
        if (eff.allowBack) {
          formRow.addComponents(
            new ButtonBuilder()
              .setCustomId(`flow_back:${sessionId}`)
              .setLabel("← Voltar")
              .setStyle(ButtonStyle.Secondary)
          );
        }
        if (eff.allowSkip) {
          formRow.addComponents(
            new ButtonBuilder()
              .setCustomId(`flow_skip:${sessionId}`)
              .setLabel("Pular")
              .setStyle(ButtonStyle.Secondary)
          );
        }
        formRow.addComponents(
          new ButtonBuilder()
            .setCustomId(`flow_cancel:${sessionId}`)
            .setLabel("Cancelar")
            .setStyle(ButtonStyle.Secondary)
        );
        rows.push(formRow);
      }
      continue;
    }

    if (eff.type === "show_external_charge") {
      const parts = [
        `**${eff.titulo || "Pagamento externo"}**`,
        eff.texto || "",
        eff.expiresAt ? `Validade: ${eff.expiresAt}` : "",
        eff.pixCode ? `**Pix Copia e Cola:**\n\`\`\`\n${eff.pixCode}\n\`\`\`` : "",
      ].filter(Boolean);
      textChunks.push(parts.join("\n"));

      if (eff.qrPngBase64) {
        files.push(
          new AttachmentBuilder(Buffer.from(eff.qrPngBase64, "base64"), {
            name: "qrcode-pix.png",
          })
        );
      }

      const payRow = new ActionRowBuilder<ButtonBuilder>();
      if (eff.checkoutUrl) {
        payRow.addComponents(
          new ButtonBuilder()
            .setLabel("Abrir checkout")
            .setStyle(ButtonStyle.Link)
            .setURL(eff.checkoutUrl)
        );
      }
      if (eff.mostrarBotaoJaPaguei && sessionId) {
        payRow.addComponents(
          new ButtonBuilder()
            .setCustomId(`flow_paid:${sessionId}`)
            .setLabel("Já paguei")
            .setStyle(ButtonStyle.Success)
        );
      }
      if (payRow.components.length > 0) rows.push(payRow);
      continue;
    }

    if (eff.type === "waiting_event") {
      if (eff.mensagem) textChunks.push(eff.mensagem);
      continue;
    }

    if (eff.type === "side_effect") {
      if (eff.actionType === "create_ticket" && interaction.guild) {
        const channelId = await createDiscordTicketForUser(
          admin,
          interaction.guild,
          interaction.user
        ).catch(() => null);
        if (channelId) {
          textChunks.push(`Ticket aberto para você em <#${channelId}>.`);
        }
      } else if (
        eff.actionType === "create_invite_link" &&
        eff.detail?.invite_link
      ) {
        textChunks.push(`Link de acesso: ${String(eff.detail.invite_link)}`);
      }
      continue;
    }

    if (eff.type === "flow_finished" && eff.texto) {
      textChunks.push(eff.texto);
    }
  }

  const finalContent =
    textChunks.join("\n\n").slice(0, 1950) || "Fluxo atualizado.";

  await interaction
    .editReply({
      content: finalContent,
      components: rows.slice(0, 5),
      files: files.slice(0, 3),
    })
    .catch(async () => {
      await interaction
        .followUp({
          content: finalContent,
          components: rows.slice(0, 5),
          files: files.slice(0, 3),
          ephemeral: true,
        })
        .catch(() => undefined);
    });
}

export async function handleDiscordFlowButton(
  admin: SupabaseClient,
  interaction: ButtonInteraction
): Promise<boolean> {
  const cid = interaction.customId;
  if (!cid.startsWith("flow_")) return false;

  // Botão de abrir Modal DEVE chamar showModal imediatamente (< 3s, sem deferReply)
  if (cid.startsWith("flow_modal:")) {
    const [, sessionId, passoId] = cid.split(":");
    const spec = modalSpecCache.get(`${sessionId}:${passoId}`);
    if (!spec || spec.expiresAt < Date.now()) {
      await interaction.reply({
        content:
          "Este formulário expirou. Clique no botão inicial ou digite o comando novamente.",
        ephemeral: true,
      });
      return true;
    }

    const modal = new ModalBuilder()
      .setCustomId(`flow_modal_sub:${sessionId}:${passoId}`)
      .setTitle(spec.title.slice(0, 45));

    for (const f of spec.fields.slice(0, 5)) {
      const input = new TextInputBuilder()
        .setCustomId(f.chave.slice(0, 100))
        .setLabel(f.rotulo.slice(0, 45))
        .setStyle(
          f.subtipo === "texto" && f.rotulo.length > 50
            ? TextInputStyle.Paragraph
            : TextInputStyle.Short
        )
        .setRequired(f.obrigatorio !== false)
        .setMaxLength(500);
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(input)
      );
    }

    await interaction.showModal(modal);
    return true;
  }

  // Demais interações fazem deferReply efêmero imediato (< 3s)
  await interaction.deferReply({ ephemeral: true });

  if (!interaction.guildId) {
    await interaction.editReply({
      content: "Use este fluxo dentro de um servidor Discord.",
    });
    return true;
  }

  const { data: community } = await admin
    .from("communities")
    .select("id, workspace_id")
    .eq("platform", "discord")
    .eq("external_id", interaction.guildId)
    .maybeSingle();

  if (!community) {
    await interaction.editReply({ content: "Comunidade não conectada." });
    return true;
  }

  if (cid.startsWith("flow_start:")) {
    const flowId = cid.slice("flow_start:".length);
    const { data: ident } = await admin
      .from("identities")
      .select("id")
      .eq("community_id", community.id)
      .eq("external_user_id", interaction.user.id)
      .maybeSingle();

    const roleIds =
      interaction.member && "roles" in interaction.member
        ? Array.isArray(interaction.member.roles)
          ? interaction.member.roles
          : [...interaction.member.roles.cache.keys()]
        : [];

    const res = await callInternalFlowApi({
      action: "start",
      workspaceId: community.workspace_id,
      flowId,
      communityId: community.id,
      platform: "discord",
      externalUserId: interaction.user.id,
      identityId: ident?.id ?? null,
      username: interaction.user.username,
      channelExternalId: interaction.channelId,
      roleIds,
    });

    if (!res.ok) {
      await interaction.editReply({
        content: res.error || "Não foi possível iniciar o fluxo.",
      });
      return true;
    }

    await renderDiscordFlowEffects(
      admin,
      interaction,
      res.session?.id,
      res.effects
    );
    return true;
  }

  const parts = cid.split(":");
  const kind = parts[0];
  const sessionId = parts[1];
  const extra = parts[2];
  if (!sessionId) return true;

  let payload: Record<string, unknown> = {
    action: "advance",
    sessionId,
    username: interaction.user.username,
  };

  if (kind === "flow_consent") {
    payload.consentAccepted = true;
  } else if (kind === "flow_cancel") {
    payload.cancelRequested = true;
  } else if (kind === "flow_back") {
    payload.backRequested = true;
  } else if (kind === "flow_skip") {
    payload.skipRequested = true;
  } else if (kind === "flow_mconf") {
    payload.multiConfirm = true;
  } else if (kind === "flow_paid") {
    payload.jaPagueiClicked = true;
  } else if (kind === "flow_btn") {
    payload.buttonIndex = Number(extra ?? 0);
  } else if (kind === "flow_yn") {
    payload.inputText = extra === "sim" ? "sim" : "nao";
  } else if (kind === "flow_opt" || kind === "flow_mopt") {
    const { data: sess } = await admin
      .from("flow_sessions")
      .select("flow_id, flow_versao, passo_atual")
      .eq("id", sessionId)
      .maybeSingle();
    if (sess) {
      const { data: ver } = await admin
        .from("flow_versions")
        .select("definicao")
        .eq("flow_id", sess.flow_id)
        .eq("versao", sess.flow_versao)
        .maybeSingle();
      const passos =
        (ver?.definicao as {
          passos?: Array<{ id: string; opcoes?: Array<{ valor: string }> }>;
        })?.passos ?? [];
      const cur = passos.find((p) => p.id === sess.passo_atual);
      const chosen = cur?.opcoes?.[Number(extra ?? 0)];
      if (kind === "flow_mopt") {
        payload.multiToggleValue = chosen?.valor ?? "";
      } else {
        payload.inputText = chosen?.valor ?? "";
      }
    }
  }

  const res = await callInternalFlowApi(payload);
  if (!res.ok) {
    await interaction.editReply({
      content: res.error || "Não foi possível avançar o fluxo.",
    });
    return true;
  }

  await renderDiscordFlowEffects(admin, interaction, sessionId, res.effects);
  return true;
}

export async function handleDiscordFlowModalSubmit(
  admin: SupabaseClient,
  interaction: ModalSubmitInteraction
): Promise<boolean> {
  if (!interaction.customId.startsWith("flow_modal_sub:")) return false;

  await interaction.deferReply({ ephemeral: true });
  const [, sessionId, passoId] = interaction.customId.split(":");
  if (!sessionId) return true;

  const spec = modalSpecCache.get(`${sessionId}:${passoId}`);
  const modalAnswers: Record<string, string> = {};

  if (spec) {
    for (const f of spec.fields) {
      try {
        modalAnswers[f.chave] = interaction.fields.getTextInputValue(
          f.chave.slice(0, 100)
        );
      } catch {
        // Campo ausente
      }
    }
  } else {
    for (const [k, comp] of interaction.fields.fields) {
      if ("value" in comp && typeof comp.value === "string") {
        modalAnswers[k] = comp.value;
      }
    }
  }

  const res = await callInternalFlowApi({
    action: "advance",
    sessionId,
    modalAnswers,
    username: interaction.user.username,
  });

  if (!res.ok) {
    await interaction.editReply({
      content: res.error || "Erro ao validar respostas.",
    });
    return true;
  }

  await renderDiscordFlowEffects(admin, interaction, sessionId, res.effects);
  return true;
}

export async function tryHandleDiscordFlowSlashCommand(
  admin: SupabaseClient,
  interaction: ChatInputCommandInteraction,
  communityId: string,
  identityId: string | null
): Promise<boolean> {
  const { data: activeCmdFlow } = await admin
    .from("flows")
    .select("id, gatilho")
    .eq("status", "ativo")
    .or(`community_id.eq.${communityId},community_id.is.null`);

  const matched = (activeCmdFlow ?? []).find((f) => {
    const g = (f.gatilho ?? {}) as { tipo?: string; comando?: string };
    return (
      g.tipo === "comando" &&
      typeof g.comando === "string" &&
      g.comando.replace(/^\/+/, "").trim().toLowerCase() ===
        interaction.commandName.toLowerCase()
    );
  });

  if (!matched) return false;

  const roleIds =
    interaction.member && "roles" in interaction.member
      ? Array.isArray(interaction.member.roles)
        ? interaction.member.roles
        : [...interaction.member.roles.cache.keys()]
      : [];

  await interaction.deferReply({ ephemeral: true });
  const res = await callInternalFlowApi({
    action: "match_slash",
    communityId,
    commandName: interaction.commandName,
    externalUserId: interaction.user.id,
    identityId,
    username: interaction.user.username,
    channelExternalId: interaction.channelId,
    roleIds,
  });

  if (!res.ok) {
    await interaction.editReply({
      content: res.error || "Não foi possível iniciar o fluxo.",
    });
    return true;
  }

  await renderDiscordFlowEffects(
    admin,
    interaction,
    res.session?.id,
    res.effects
  );
  return true;
}

export async function maybeHandleDiscordKeywordFlow(
  admin: SupabaseClient,
  community: { id: string; workspace_id: string },
  message: Message
): Promise<boolean> {
  const text = message.content.trim().toLowerCase();
  if (!text) return false;

  const { data: flows } = await admin
    .from("flows")
    .select("id, nome, gatilho")
    .eq("workspace_id", community.workspace_id)
    .eq("status", "ativo")
    .or(`community_id.eq.${community.id},community_id.is.null`);

  const firstToken = text.split(/\s+/)[0] ?? "";
  const matched = (flows ?? []).find((f) => {
    const g = (f.gatilho ?? {}) as {
      tipo?: string;
      comando?: string;
      palavra_chave?: string;
    };
    if (g.tipo === "comando" && typeof g.comando === "string" && g.comando.trim()) {
      const cmdClean = g.comando.replace(/^[/!]+/, "").trim().toLowerCase();
      return firstToken === `/${cmdClean}` || firstToken === `!${cmdClean}`;
    }
    return (
      g.tipo === "palavra_chave" &&
      typeof g.palavra_chave === "string" &&
      g.palavra_chave.trim().length > 0 &&
      text.includes(g.palavra_chave.trim().toLowerCase())
    );
  });

  if (!matched) return false;

  const g = (matched.gatilho ?? {}) as { label_botao?: string };
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`flow_start:${matched.id}`)
      .setLabel((g.label_botao || "Iniciar atendimento").slice(0, 80))
      .setStyle(ButtonStyle.Primary)
  );

  await message
    .reply({
      content: `Clique no botão abaixo para continuar com **${matched.nome}** em privado:`,
      components: [row],
    })
    .catch(() => undefined);
  return true;
}
