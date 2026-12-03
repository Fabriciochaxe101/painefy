import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DISCORD_ADMIN_BIT,
  DISCORD_PERMISSION_CATALOG,
  computeBaseGuildPermissions,
  detectChannelSecurityIssues,
  findDangerousPermissions,
  hasPermBit,
  type DiscordChannelPermData,
  type DiscordOverwriteData,
  type DiscordRoleData,
} from "@/lib/discord/permissions";

export interface DiagnosticCheckItem {
  code: string;
  title: string;
  description: string;
  affectedFeatures: string[];
  severity: "info" | "warning" | "critical";
  status: "ok" | "issue" | "unverifiable";
  recommendedFix: string;
  tutorialId?: string;
  stepIndex?: number;
}

export interface FullDiscordPermissionsState {
  guildId: string;
  guildName: string;
  botId: string;
  botUsername: string;
  botHighestPosition: number;
  botIsOwner: boolean;
  botEffectiveGuildPerms: string;
  roles: DiscordRoleData[];
  channels: DiscordChannelPermData[];
  intents: {
    messageContent: "enabled" | "disabled" | "unverifiable";
    guildMembers: "enabled" | "disabled" | "unverifiable";
  };
  auditLogAccess: "yes" | "no" | "unverifiable";
  diagnostics: DiagnosticCheckItem[];
}

export async function discordBotFetch(
  path: string,
  botToken: string,
  init: RequestInit = {},
  attempt = 0
): Promise<Response> {
  const url = path.startsWith("http")
    ? path
    : `https://discord.com/api/v10${path}`;

  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bot ${botToken}`,
      ...(init.body && !((init.headers as Record<string, string>)?.["Content-Type"])
        ? { "Content-Type": "application/json" }
        : {}),
      ...(init.headers ?? {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });

  if (res.status === 429 && attempt < 2) {
    let waitMs = 1200;
    try {
      const body = (await res.json()) as { retry_after?: number };
      if (typeof body.retry_after === "number") {
        waitMs = Math.min(5000, Math.ceil(body.retry_after * 1000) + 150);
      }
    } catch {
      // mantém default
    }
    await new Promise((r) => setTimeout(r, waitMs));
    return discordBotFetch(path, botToken, init, attempt + 1);
  }

  return res;
}

export async function runFullDiscordPermissionsDiagnosis(
  admin: SupabaseClient,
  params: {
    communityId: string;
    workspaceId: string;
    guildId: string;
    botToken: string;
  }
): Promise<{ ok: true; data: FullDiscordPermissionsState } | { ok: false; error: string; status: number }> {
  const { communityId, workspaceId, guildId, botToken } = params;

  const meRes = await discordBotFetch("/users/@me", botToken);
  if (!meRes.ok) {
    return {
      ok: false,
      status: meRes.status === 401 ? 401 : 502,
      error:
        meRes.status === 401
          ? "Token do bot Discord inválido ou expirado (HTTP 401)."
          : "Não foi possível consultar o bot na API do Discord.",
    };
  }
  const me = (await meRes.json()) as { id: string; username?: string };

  const [guildRes, memberRes, rolesRes, channelsRes, appRes, auditRes] =
    await Promise.all([
      discordBotFetch(`/guilds/${guildId}`, botToken),
      discordBotFetch(`/guilds/${guildId}/members/${me.id}`, botToken),
      discordBotFetch(`/guilds/${guildId}/roles`, botToken),
      discordBotFetch(`/guilds/${guildId}/channels`, botToken),
      discordBotFetch("/applications/@me", botToken).catch(() => null),
      discordBotFetch(`/guilds/${guildId}/audit-logs?limit=1`, botToken).catch(
        () => null
      ),
    ]);

  if (!guildRes.ok || !memberRes.ok || !rolesRes.ok || !channelsRes.ok) {
    return {
      ok: false,
      status: 404,
      error:
        "O bot não está neste servidor ou perdeu acesso às informações básicas do Discord.",
    };
  }

  const guild = (await guildRes.json()) as {
    id: string;
    name: string;
    owner_id?: string;
  };
  const member = (await memberRes.json()) as { roles?: string[] };
  const rolesRaw = (await rolesRes.json()) as DiscordRoleData[];
  const channelsRaw = (await channelsRes.json()) as DiscordChannelPermData[];

  const roles = [...rolesRaw].sort((a, b) => b.position - a.position);
  const channels = [...channelsRaw].sort((a, b) => a.position - b.position);
  const botRoleIds = member.roles ?? [];
  const botIsOwner = guild.owner_id === me.id;

  let botHighestPosition = 0;
  const botRoleSet = new Set([...botRoleIds, guildId]);
  for (const r of roles) {
    if (botRoleSet.has(r.id) && r.position > botHighestPosition) {
      botHighestPosition = r.position;
    }
  }
  if (botIsOwner) {
    botHighestPosition = Number.MAX_SAFE_INTEGER;
  }

  const effectiveBits = botIsOwner
    ? BigInt("0xffffffffffffffff")
    : computeBaseGuildPermissions(guildId, roles, botRoleIds);

  // Intents via /applications/@me flags
  let messageContent: FullDiscordPermissionsState["intents"]["messageContent"] =
    "unverifiable";
  let guildMembers: FullDiscordPermissionsState["intents"]["guildMembers"] =
    "unverifiable";

  if (appRes && appRes.ok) {
    const appJson = (await appRes.json()) as { flags?: number };
    if (typeof appJson.flags === "number") {
      const f = appJson.flags;
      const hasMsgContent = Boolean(f & (1 << 18)) || Boolean(f & (1 << 19));
      const hasMembers = Boolean(f & (1 << 14)) || Boolean(f & (1 << 15));
      messageContent = hasMsgContent ? "enabled" : "disabled";
      guildMembers = hasMembers ? "enabled" : "disabled";
    }
  }

  const auditLogAccess: FullDiscordPermissionsState["auditLogAccess"] = !auditRes
    ? "unverifiable"
    : auditRes.ok
      ? "yes"
      : auditRes.status === 403
        ? "no"
        : "unverifiable";

  // Consulta recursos ativos no Painefy para checar compatibilidade real
  const [{ data: automations }, { data: hooks }, { data: commands }] =
    await Promise.all([
      admin
        .from("automations")
        .select("name, community_id, actions")
        .eq("workspace_id", workspaceId)
        .eq("enabled", true),
      admin
        .from("inbound_hooks")
        .select("name, action")
        .eq("workspace_id", workspaceId)
        .eq("enabled", true),
      admin
        .from("commands")
        .select("id")
        .eq("community_id", communityId)
        .eq("enabled", true),
    ]);

  const diagnostics: DiagnosticCheckItem[] = [];

  // 1) Intents
  if (messageContent === "disabled") {
    diagnostics.push({
      code: "intent_message_content_disabled",
      title: "Message Content Intent desativado",
      description:
        "Sem o Message Content Intent ativado no Discord Developer Portal, o bot não recebe o texto das mensagens enviadas nos canais.",
      affectedFeatures: ["Inbox em tempo real", "Comandos por prefixo", "Anti-spam / IA"],
      severity: "critical",
      status: "issue",
      recommendedFix:
        "Acesse Discord Developer Portal → Bot → Privileged Gateway Intents e ative Message Content Intent.",
      tutorialId: "discord-connect-custom-bot",
      stepIndex: 3,
    });
  } else if (messageContent === "unverifiable") {
    diagnostics.push({
      code: "intent_message_content_unverifiable",
      title: "Message Content Intent: Não foi possível verificar",
      description:
        "A API do Discord não retornou as flags do aplicativo neste momento.",
      affectedFeatures: ["Inbox", "Comandos", "Automações"],
      severity: "info",
      status: "unverifiable",
      recommendedFix:
        "Confirme manualmente no Discord Developer Portal → Bot que Message Content Intent está ativo.",
      tutorialId: "discord-connect-custom-bot",
      stepIndex: 3,
    });
  }

  if (guildMembers === "disabled") {
    diagnostics.push({
      code: "intent_guild_members_disabled",
      title: "Server Members Intent desativado",
      description:
        "Sem Server Members Intent, eventos de entrada/saída de membros e sincronização completa de CRM ficam limitados.",
      affectedFeatures: ["Boas-vindas", "CRM de Membros", "Sincronização de cargos"],
      severity: "warning",
      status: "issue",
      recommendedFix:
        "Ative Server Members Intent no Discord Developer Portal → Bot.",
      tutorialId: "discord-connect-custom-bot",
      stepIndex: 3,
    });
  }

  // 2) Permissões essenciais do bot no servidor (nomes exatos do Discord PT-BR)
  const requiredMap = [
    { key: "VIEW_CHANNEL", label: "Ver canais", features: ["Inbox", "Monitoramento"], sev: "critical" as const },
    { key: "SEND_MESSAGES", label: "Enviar mensagens e criar postagens", features: ["Inbox", "Comandos", "Automações", "Fluxos"], sev: "critical" as const },
    { key: "SEND_MESSAGES_IN_THREADS", label: "Enviar mensagens em tópicos e postagens", features: ["Tópicos e fóruns"], sev: "warning" as const },
    { key: "EMBED_LINKS", label: "Inserir links", features: ["Embeds de regras e comandos"], sev: "warning" as const },
    { key: "READ_MESSAGE_HISTORY", label: "Ver histórico de mensagens", features: ["Inbox", "Respostas citadas"], sev: "warning" as const },
    { key: "MANAGE_MESSAGES", label: "Gerenciar mensagens", features: ["Apagar mensagens", "Anti-spam"], sev: "warning" as const },
    { key: "MANAGE_ROLES", label: "Gerenciar cargos", features: ["Cargos automáticos", "Editor de cargos", "Montador IA"], sev: "warning" as const },
    { key: "MANAGE_CHANNELS", label: "Gerenciar canais", features: ["Tickets", "Montador IA", "Editor de canais"], sev: "warning" as const },
    { key: "MANAGE_GUILD", label: "Gerenciar servidor", features: ["Montador IA (nível de verificação/canal do sistema)"], sev: "warning" as const },
    { key: "CREATE_INSTANT_INVITE", label: "Criar convite", features: ["Saúde do bot"], sev: "warning" as const },
    { key: "KICK_MEMBERS", label: "Expulsar, aprovar e rejeitar membros", features: ["Moderação no Inbox/CRM"], sev: "warning" as const },
    { key: "BAN_MEMBERS", label: "Banir membros", features: ["Moderação no Inbox/CRM"], sev: "warning" as const },
    { key: "MODERATE_MEMBERS", label: "Membros de castigo", features: ["Moderação no Inbox/CRM"], sev: "warning" as const },
  ];

  const missingGlobal: string[] = [];
  const missingFeatures = new Set<string>();
  let worstGlobalSev: "warning" | "critical" = "warning";

  for (const req of requiredMap) {
    const meta = DISCORD_PERMISSION_CATALOG.find((p) => p.key === req.key);
    if (!meta) continue;
    if (!hasPermBit(effectiveBits, meta.bit)) {
      missingGlobal.push(req.label);
      req.features.forEach((f) => missingFeatures.add(f));
      if (req.sev === "critical") worstGlobalSev = "critical";
    }
  }

  if (missingGlobal.length > 0) {
    diagnostics.push({
      code: "discord_missing_permissions",
      title: "Permissões globais ausentes no bot",
      description: `Faltam as permissões: ${missingGlobal.join(", ")}.`,
      affectedFeatures: Array.from(missingFeatures),
      severity: worstGlobalSev,
      status: "issue",
      recommendedFix:
        "Ative essas permissões no cargo do bot (aqui na aba Cargos ou nas Configurações do Servidor no Discord).",
      tutorialId: "discord-permissions-diagnose",
      stepIndex: 1,
    });
  } else {
    diagnostics.push({
      code: "discord_global_perms_ok",
      title: "Permissões principais do bot ativas",
      description:
        "O bot possui permissões de leitura, envio, moderação, cargos e canais no servidor.",
      affectedFeatures: ["Inbox", "Comandos", "Automações", "Moderação"],
      severity: "info",
      status: "ok",
      recommendedFix: "Nenhuma ação necessária.",
    });
  }

  // 3) Excesso de permissão (Administrator no bot)
  if ((effectiveBits & DISCORD_ADMIN_BIT) === DISCORD_ADMIN_BIT && !botIsOwner) {
    diagnostics.push({
      code: "excessive_bot_administrator",
      title: "Bot com permissão Administrador além do necessário",
      description:
        "O cargo do bot possui Administrador global. Embora funcione, o princípio do menor privilégio recomenda usar apenas permissões específicas.",
      affectedFeatures: ["Segurança do servidor"],
      severity: "warning",
      status: "issue",
      recommendedFix:
        "Se preferir segurança reforçada, substitua Administrador pelas permissões individuais na aba Cargos.",
      tutorialId: "discord-permissions-diagnose",
      stepIndex: 1,
    });
  }

  // 4) Hierarquia de cargos com automações/hooks reais
  const managedRoleTargets = new Map<string, string>();
  for (const auto of automations ?? []) {
    if (auto.community_id && auto.community_id !== communityId) continue;
    const acts = Array.isArray(auto.actions)
      ? (auto.actions as Array<{ type?: string; role_id?: string }>)
      : [];
    for (const a of acts) {
      if ((a.type === "add_role" || a.type === "remove_role") && a.role_id) {
        managedRoleTargets.set(a.role_id, `automação "${auto.name}"`);
      }
    }
  }
  for (const hk of hooks ?? []) {
    const act = hk.action as { type?: string; community_id?: string; role_id?: string } | null;
    if (!act) continue;
    if (act.community_id && act.community_id !== communityId) continue;
    if ((act.type === "add_role" || act.type === "remove_role") && act.role_id) {
      managedRoleTargets.set(act.role_id, `webhook "${hk.name}"`);
    }
  }

  for (const [roleId, source] of managedRoleTargets.entries()) {
    const targetRole = roles.find((r) => r.id === roleId);
    if (targetRole && targetRole.position >= botHighestPosition) {
      diagnostics.push({
        code: "role_hierarchy",
        title: `Hierarquia bloqueando cargo "${targetRole.name}"`,
        description: `Seu bot não consegue atribuir o cargo "${targetRole.name}" (${source}) porque esse cargo está acima ou na mesma posição do cargo mais alto do bot no Discord.`,
        affectedFeatures: ["Cargos automáticos", "Hooks de entrada", "Moderação de cargos"],
        severity: "critical",
        status: "issue",
        recommendedFix: `Mova o cargo do bot acima de "${targetRole.name}" na hierarquia de cargos.`,
        tutorialId: "discord-fix-role-hierarchy",
        stepIndex: 0,
      });
    }
  }

  // 5) Audit Log
  if (auditLogAccess === "no") {
    diagnostics.push({
      code: "audit_log_denied",
      title: "Sem acesso ao Registro de Auditoria do Discord",
      description:
        'A permissão "Ver o registro de auditoria" está desativada para o bot.',
      affectedFeatures: ["Auditoria de eventos no Discord"],
      severity: "info",
      status: "issue",
      recommendedFix:
        'Ative "Ver o registro de auditoria" dentro do Discord (Configurações do Servidor → Cargos → cargo do bot) caso queira consultar auditoria do servidor.',
      tutorialId: "discord-permissions-diagnose",
      stepIndex: 1,
    });
  } else if (auditLogAccess === "unverifiable") {
    diagnostics.push({
      code: "audit_log_unverifiable",
      title: "Registro de Auditoria: Não foi possível verificar",
      description: "Não foi possível confirmar acesso ao Audit Log via API agora.",
      affectedFeatures: ["Auditoria Discord"],
      severity: "info",
      status: "unverifiable",
      recommendedFix: "Tente verificar novamente em instantes.",
    });
  }

  // 6) Canais e Categorias (acesso do bot + exposição privada)
  const categoryMap = new Map(
    channels.filter((c) => c.type === 4).map((c) => [c.id, c])
  );
  const blockedChannels: string[] = [];
  let channelExposureCount = 0;

  for (const ch of channels) {
    if (ch.type !== 0 && ch.type !== 5 && ch.type !== 15 && ch.type !== 16) continue;
    if (!botIsOwner && (effectiveBits & DISCORD_ADMIN_BIT) !== DISCORD_ADMIN_BIT) {
      const botView = channels.find((c) => c.id === ch.id);
      if (botView) {
        const owDeniedForBot = botView.permission_overwrites.some(
          (o) =>
            (o.id === me.id || botRoleSet.has(o.id)) &&
            (BigInt(o.deny || "0") & BigInt(1024)) === BigInt(1024)
        );
        const owAllowedForBot = botView.permission_overwrites.some(
          (o) =>
            (o.id === me.id || botRoleSet.has(o.id)) &&
            (BigInt(o.allow || "0") & BigInt(1024)) === BigInt(1024)
        );
        if (owDeniedForBot && !owAllowedForBot) {
          blockedChannels.push(`#${ch.name}`);
        }
      }
    }
    const chIssues = detectChannelSecurityIssues(guildId, ch, categoryMap);
    if (chIssues.some((i) => i.severity === "critical")) {
      channelExposureCount += 1;
    }
  }

  if (blockedChannels.length > 0) {
    diagnostics.push({
      code: "channels_missing_access",
      title: "Canais com acesso bloqueado para o bot",
      description: `O bot tem "Ver Canal" negado em: ${blockedChannels.slice(0, 6).join(", ")}${blockedChannels.length > 6 ? "..." : ""}.`,
      affectedFeatures: ["Inbox", "Comandos", "Automações nesses canais"],
      severity: "warning",
      status: "issue",
      recommendedFix:
        "Use a aba Canais & Simulador para permitir \"Ver Canal\" para o cargo do bot.",
      tutorialId: "discord-channel-overwrites",
      stepIndex: 0,
    });
  }

  if (channelExposureCount > 0) {
    diagnostics.push({
      code: "private_channel_exposure",
      title: `${channelExposureCount} canal(is) sensível(is) potencialmente visível(is) para @everyone`,
      description:
        "Canais com nomes administrativos/equipe/VIP não estão bloqueando \"Ver Canal\" ou permitem gerenciar mensagens para @everyone.",
      affectedFeatures: ["Privacidade da equipe e canais restritos"],
      severity: "critical",
      status: "issue",
      recommendedFix:
        "Abra a aba Canais & Simulador para restringir @everyone nos canais privados.",
      tutorialId: "discord-channel-overwrites",
      stepIndex: 0,
    });
  }

  // 7) Cargos com permissões perigosas excessivas (além do bot/admin)
  const dangerousNonBotRoles = roles.filter(
    (r) =>
      r.id !== guildId &&
      !r.managed &&
      findDangerousPermissions(r.permissions).some(
        (p) => p.key === "ADMINISTRATOR"
      )
  );
  if (dangerousNonBotRoles.length > 2) {
    diagnostics.push({
      code: "too_many_admin_roles",
      title: `${dangerousNonBotRoles.length} cargos possuem permissão Administrador`,
      description: `Cargos: ${dangerousNonBotRoles.slice(0, 5).map((r) => r.name).join(", ")}. Reduzir cargos com Administrador diminui risco de sequestro ou abuso.`,
      affectedFeatures: ["Segurança geral do servidor"],
      severity: "warning",
      status: "issue",
      recommendedFix:
        "Revise esses cargos na aba Cargos e deixe apenas permissões operacionais necessárias.",
      tutorialId: "discord-permissions-diagnose",
      stepIndex: 1,
    });
  }

  if ((commands ?? []).length > 0 && !hasPermBit(effectiveBits, BigInt(2048))) {
    diagnostics.push({
      code: "commands_blocked_send",
      title: "Comandos ativos sem permissão de envio",
      description:
        "Você possui comandos ativos no Painefy, mas o bot não pode responder nos canais.",
      affectedFeatures: ["Comandos"],
      severity: "critical",
      status: "issue",
      recommendedFix: "Ative Enviar Mensagens no cargo do bot.",
      tutorialId: "discord-permissions-diagnose",
      stepIndex: 1,
    });
  }

  return {
    ok: true,
    data: {
      guildId: guild.id,
      guildName: guild.name,
      botId: me.id,
      botUsername: me.username ?? "Bot Discord",
      botHighestPosition,
      botIsOwner,
      botEffectiveGuildPerms: effectiveBits.toString(),
      roles,
      channels,
      intents: { messageContent, guildMembers },
      auditLogAccess,
      diagnostics,
    },
  };
}

export async function captureDiscordPermissionSnapshot(
  admin: SupabaseClient,
  params: {
    workspaceId: string;
    communityId: string;
    guildId: string;
    botToken: string;
    label: string;
    triggerType: "manual" | "pre_change" | "restore_backup";
    createdBy: string | null;
  }
): Promise<{ id: string } | null> {
  const [rolesRes, channelsRes] = await Promise.all([
    discordBotFetch(`/guilds/${params.guildId}/roles`, params.botToken),
    discordBotFetch(`/guilds/${params.guildId}/channels`, params.botToken),
  ]);

  if (!rolesRes.ok || !channelsRes.ok) return null;

  const roles = (await rolesRes.json()) as DiscordRoleData[];
  const channels = (await channelsRes.json()) as DiscordChannelPermData[];

  const { data } = await admin
    .from("discord_permission_snapshots")
    .insert({
      workspace_id: params.workspaceId,
      community_id: params.communityId,
      label: params.label,
      trigger_type: params.triggerType,
      created_by: params.createdBy,
      roles_data: roles,
      channels_data: channels.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        parent_id: c.parent_id ?? null,
        position: c.position,
        permission_overwrites: (c.permission_overwrites ?? []) as DiscordOverwriteData[],
      })),
      summary: {
        roleCount: roles.length,
        channelCount: channels.length,
      },
    })
    .select("id")
    .single();

  return data ? { id: data.id as string } : null;
}
