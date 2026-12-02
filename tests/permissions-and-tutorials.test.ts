import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  DISCORD_ADMIN_BIT,
  compareTwoRoles,
  computeBaseGuildPermissions,
  computeChannelEffectivePermissions,
  computeSnapshotDiff,
  decodePermissionKeys,
  detectChannelSecurityIssues,
  encodePermissionKeys,
  findDangerousPermissions,
  hasPermBit,
  hasRawPermBit,
  type DiscordChannelPermData,
  type DiscordRoleData,
} from "../lib/discord/permissions.ts";
import {
  TUTORIAL_REGISTRY,
  getTutorialById,
  getTutorialsForRoute,
  searchTutorials,
} from "../lib/tutorials/registry.ts";
import { matchContextualErrorHelp } from "../lib/tutorials/error-map.ts";
import { ENCRYPTED_COLUMNS } from "../lib/security/encrypted-columns.ts";

const GUILD_ID = "100000000000000001";

function buildRoles(): DiscordRoleData[] {
  return [
    {
      id: GUILD_ID,
      name: "@everyone",
      color: 0,
      position: 0,
      permissions: encodePermissionKeys([
        "VIEW_CHANNEL",
        "SEND_MESSAGES",
        "READ_MESSAGE_HISTORY",
      ]),
    },
    {
      id: "role-vip",
      name: "VIP",
      color: 0xf59e0b,
      position: 4,
      permissions: encodePermissionKeys(["ATTACH_FILES", "EMBED_LINKS"]),
    },
    {
      id: "role-mod",
      name: "Moderador",
      color: 0x3b82f6,
      position: 5,
      permissions: encodePermissionKeys([
        "KICK_MEMBERS",
        "MODERATE_MEMBERS",
        "MANAGE_MESSAGES",
      ]),
    },
    {
      id: "role-admin",
      name: "Admin",
      color: 0xef4444,
      position: 8,
      permissions: encodePermissionKeys(["ADMINISTRATOR"]),
    },
  ];
}

test("Discord bitfields: encode, decode, Administrator override e permissões perigosas", () => {
  const modBits = encodePermissionKeys(["MANAGE_ROLES", "MODERATE_MEMBERS"]);
  const decoded = decodePermissionKeys(modBits);
  assert.ok(decoded.includes("MANAGE_ROLES"));
  assert.ok(decoded.includes("MODERATE_MEMBERS"));
  assert.ok(!decoded.includes("ADMINISTRATOR"));

  const dangerous = findDangerousPermissions(modBits);
  assert.ok(dangerous.some((d) => d.key === "MANAGE_ROLES"));

  const adminBits = encodePermissionKeys(["ADMINISTRATOR"]);
  assert.equal(hasRawPermBit(adminBits, DISCORD_ADMIN_BIT), true);
  assert.equal(hasPermBit(adminBits, BigInt(1) << BigInt(40)), true);
  assert.equal(hasRawPermBit(adminBits, BigInt(1) << BigInt(11)), false);
});

test("Discord cálculo efetivo em canal segue precedência oficial (@everyone -> cargos -> membro -> Admin)", () => {
  const roles = buildRoles();
  const baseVip = computeBaseGuildPermissions(GUILD_ID, roles, ["role-vip"]);
  assert.equal(hasRawPermBit(baseVip, BigInt(1) << BigInt(10)), true); // VIEW_CHANNEL from @everyone
  assert.equal(hasRawPermBit(baseVip, BigInt(1) << BigInt(15)), true); // ATTACH_FILES from VIP

  // @everyone bloqueia SEND_MESSAGES, mas VIP libera SEND_MESSAGES, e membro específico nega ATTACH_FILES
  const overwrites = [
    {
      id: GUILD_ID,
      type: 0 as const,
      allow: "0",
      deny: encodePermissionKeys(["SEND_MESSAGES"]),
    },
    {
      id: "role-vip",
      type: 0 as const,
      allow: encodePermissionKeys(["SEND_MESSAGES"]),
      deny: "0",
    },
    {
      id: "user-123",
      type: 1 as const,
      allow: "0",
      deny: encodePermissionKeys(["ATTACH_FILES"]),
    },
  ];

  const effVip = computeChannelEffectivePermissions({
    guildId: GUILD_ID,
    roles,
    memberRoleIds: ["role-vip"],
    overwrites,
  });
  assert.equal(effVip.isAdministrator, false);
  assert.equal(hasRawPermBit(effVip.effectiveBits, BigInt(1) << BigInt(11)), true); // SEND_MESSAGES liberado por role-vip
  assert.equal(hasRawPermBit(effVip.effectiveBits, BigInt(1) << BigInt(15)), true); // ATTACH_FILES ainda ativo sem member overwrite

  const effMemberDenied = computeChannelEffectivePermissions({
    guildId: GUILD_ID,
    roles,
    memberRoleIds: ["role-vip"],
    memberId: "user-123",
    overwrites,
  });
  assert.equal(
    hasRawPermBit(effMemberDenied.effectiveBits, BigInt(1) << BigInt(15)),
    false
  ); // member deny sobrescreve role allow

  // Administrador ignora qualquer deny no canal (inclusive membro)
  const effAdmin = computeChannelEffectivePermissions({
    guildId: GUILD_ID,
    roles,
    memberRoleIds: ["role-admin"],
    memberId: "user-123",
    overwrites,
  });
  assert.equal(effAdmin.isAdministrator, true);
  assert.equal(hasRawPermBit(effAdmin.effectiveBits, BigInt(1) << BigInt(11)), true);
  assert.equal(hasRawPermBit(effAdmin.effectiveBits, BigInt(1) << BigInt(15)), true);
});

test("compareTwoRoles calcula diferença entre cargos e relação de hierarquia", () => {
  const roles = buildRoles();
  const vip = roles.find((r) => r.id === "role-vip")!;
  const mod = roles.find((r) => r.id === "role-mod")!;
  const cmp = compareTwoRoles(mod, vip);
  assert.equal(cmp.hierarchyRelation, "A_above_B");
  assert.ok(cmp.onlyInA.some((p) => p.key === "MODERATE_MEMBERS"));
  assert.ok(cmp.onlyInB.some((p) => p.key === "ATTACH_FILES"));
});

test("detectChannelSecurityIssues sinaliza canal privado exposto e dessincronização com categoria", () => {
  const cat: DiscordChannelPermData = {
    id: "cat-1",
    name: "Administração",
    type: 4,
    parent_id: null,
    position: 0,
    permission_overwrites: [
      {
        id: GUILD_ID,
        type: 0,
        allow: "0",
        deny: encodePermissionKeys(["VIEW_CHANNEL"]),
      },
    ],
  };
  const ch: DiscordChannelPermData = {
    id: "ch-logs",
    name: "staff-logs",
    type: 0,
    parent_id: "cat-1",
    position: 1,
    permission_overwrites: [
      {
        id: GUILD_ID,
        type: 0,
        allow: encodePermissionKeys(["MANAGE_MESSAGES"]),
        deny: "0",
      },
    ],
  };

  const issues = detectChannelSecurityIssues(
    GUILD_ID,
    ch,
    new Map([[cat.id, cat]])
  );
  assert.ok(issues.some((i) => i.severity === "warning" && i.message.includes("dessincronizadas")));
  assert.ok(issues.some((i) => i.severity === "critical" && i.message.includes("Ver Canal")));
  assert.ok(issues.some((i) => i.severity === "critical" && i.message.includes("gerenciar/apagar mensagens")));
});

test("computeSnapshotDiff identifica cargos adicionados/modificados/removidos e canais alterados", () => {
  const currentRoles = buildRoles();
  const snapshotRoles: DiscordRoleData[] = [
    currentRoles[0],
    { ...currentRoles[1], name: "VIP Ouro", color: 0x00ff00 },
    {
      id: "role-legacy",
      name: "Antigo",
      color: 0,
      position: 2,
      permissions: "0",
    },
  ];

  const diff = computeSnapshotDiff(
    snapshotRoles,
    currentRoles,
    [
      {
        id: "ch-1",
        name: "geral",
        type: 0,
        parent_id: null,
        position: 0,
        permission_overwrites: [],
      },
    ],
    [
      {
        id: "ch-1",
        name: "geral",
        type: 0,
        parent_id: "cat-1",
        position: 0,
        permission_overwrites: [],
      },
    ]
  );

  assert.ok(diff.addedRoles.some((r) => r.id === "role-legacy"));
  assert.ok(diff.removedRoles.some((r) => r.id === "role-mod"));
  assert.ok(diff.modifiedRoles.some((r) => r.id === "role-vip"));
  assert.equal(diff.modifiedChannels.length, 1);
  assert.equal(diff.modifiedChannels[0].parentChanged, true);
});

test("Ajuda Interativa: registro completo, busca sem IA e mapeamento de erros contextuais", () => {
  assert.ok(TUTORIAL_REGISTRY.length >= 12);

  const ids = new Set<string>();
  for (const tut of TUTORIAL_REGISTRY) {
    assert.ok(!ids.has(tut.id), `ID duplicado: ${tut.id}`);
    ids.add(tut.id);
    assert.ok(tut.steps.length >= 1, `Tutorial sem etapas: ${tut.id}`);
    assert.ok(tut.interfaceVersion.length > 0);

    // Garante ausência de tokens reais no conteúdo dos tutoriais
    const serialized = JSON.stringify(tut);
    assert.ok(!/MTA[A-Za-z0-9._-]{20,}/.test(serialized));
    assert.ok(!/sk-proj-[A-Za-z0-9]{20,}/.test(serialized));
  }

  // Busca em linguagem natural sem IA
  const hierarchyResults = searchTutorials({
    query: "Meu bot não consegue dar cargo",
  });
  assert.ok(hierarchyResults.length >= 1);
  assert.equal(hierarchyResults[0].id, "discord-fix-role-hierarchy");

  const telegramResults = searchTutorials({
    query: "botfather",
    platform: "telegram",
  });
  assert.ok(telegramResults.some((t) => t.id === "telegram-connect-bot"));

  const byRoute = getTutorialsForRoute("/painel/comunidades");
  assert.ok(byRoute.some((t) => t.id === "discord-connect-custom-bot"));

  // Mapeamento de erros contextuais
  const hierarchyHelp = matchContextualErrorHelp("Missing Permissions: cargo acima do cargo do bot (role_hierarchy)");
  assert.equal(hierarchyHelp?.tutorialId, "discord-fix-role-hierarchy");

  const permHelp = matchContextualErrorHelp("Discord API 50013 Missing Permissions");
  assert.equal(permHelp?.tutorialId, "discord-permissions-diagnose");

  const privacyHelp = matchContextualErrorHelp("Bot não lê mensagens após /setprivacy no Telegram");
  assert.equal(privacyHelp?.tutorialId, "telegram-connect-bot");

  const webhookHelp = matchContextualErrorHelp("Erro na assinatura HMAC do webhook");
  assert.equal(webhookHelp?.tutorialId, "integrations-webhooks");

  assert.ok(getTutorialById("discord-connect-custom-bot")?.steps.length === 10);
});

test("Segurança: token de bot próprio Discord registrado em ENCRYPTED_COLUMNS e migration 0032 com RLS", () => {
  const communitySecretSpec = ENCRYPTED_COLUMNS.find(
    (c) => c.id === "community_bot_token"
  );
  assert.ok(communitySecretSpec);
  assert.ok(communitySecretSpec.allowedFiles.includes("lib/discord/bot-token.ts"));

  const migrationPath = path.join(
    process.cwd(),
    "supabase",
    "migrations",
    "0032_discord_permissions_and_tutorials.sql"
  );
  const sql = fs.readFileSync(migrationPath, "utf8");
  assert.match(sql, /ALTER\s+TABLE\s+public\.discord_permission_snapshots\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(sql, /ALTER\s+TABLE\s+public\.tutorial_progress\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);

  const apiFiles = [
    "app/api/communities/[id]/permissions/diagnose/route.ts",
    "app/api/communities/[id]/permissions/roles/route.ts",
    "app/api/communities/[id]/permissions/channels/route.ts",
    "app/api/communities/[id]/permissions/snapshots/route.ts",
    "app/api/communities/[id]/permissions/snapshots/[snapshotId]/restore/route.ts",
  ];
  for (const rel of apiFiles) {
    const content = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.match(content, /authorizeDiscordPermissionsRequest/);
  }
});
