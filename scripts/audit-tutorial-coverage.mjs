import fs from "node:fs";
import path from "node:path";

/**
 * Auditoria estática de cobertura do sistema Ajuda Interativa Painefy e Testar Configuração.
 * Verifica:
 * 1. Todas as telas configuráveis possuem <HelpButton> integrado.
 * 2. Todos os tutoriais referenciados em <HelpButton> e `lib/tutorials/error-map.ts` existem no registro.
 * 3. Todos os módulos configuráveis principais possuem <ConfigTestButton> integrado.
 */
export function runTutorialCoverageAudit(rootDir = process.cwd()) {
  const registryPath = path.join(rootDir, "lib/tutorials/registry.ts");
  const errorMapPath = path.join(rootDir, "lib/tutorials/error-map.ts");

  const registryText = fs.readFileSync(registryPath, "utf8");
  const errorMapText = fs.readFileSync(errorMapPath, "utf8");

  const tutorialIds = new Set(
    [...registryText.matchAll(/^\s{4}id:\s*"([a-z0-9-]+)"/gm)].map((m) => m[1])
  );

  const errorMappedIds = [
    ...errorMapText.matchAll(/tutorialId:\s*"([a-z0-9-]+)"/g),
  ].map((m) => m[1]);

  const missingErrorTargets = errorMappedIds.filter(
    (id) => !tutorialIds.has(id)
  );

  const expectedHelpSurfaces = [
    "components/comunidades/CommunitiesClient.tsx",
    "components/comunidades/ConnectDiscordCard.tsx",
    "components/comunidades/ConnectTelegramCard.tsx",
    "components/comunidades/DiscordPermissionsClient.tsx",
    "components/comunidades/BotMonitoringClient.tsx",
    "components/comandos/CommandsClient.tsx",
    "components/automacoes/AutomationsClient.tsx",
    "components/fluxos/FlowsClient.tsx",
    "components/inbox/ChatArea.tsx",
    "components/membros/MembersClient.tsx",
    "components/tickets/TicketsClient.tsx",
    "components/servidor/ServerBuilderClient.tsx",
    "components/configuracoes/AiClient.tsx",
    "components/configuracoes/WebhooksClient.tsx",
    "components/configuracoes/DevelopersClient.tsx",
    "components/configuracoes/TeamClient.tsx",
    "components/configuracoes/SecurityClient.tsx",
  ];

  const surfaceReport = expectedHelpSurfaces.map((rel) => {
    const content = fs.readFileSync(path.join(rootDir, rel), "utf8");
    const refs = [
      ...content.matchAll(/tutorialId="([a-z0-9-]+)"/g),
    ].map((m) => m[1]);
    return {
      file: rel,
      hasHelpButton: content.includes("HelpButton"),
      tutorialRefs: refs,
      missingTutorialRefs: refs.filter((id) => !tutorialIds.has(id)),
    };
  });

  const expectedConfigTestSurfaces = [
    "components/comunidades/DiscordPermissionsClient.tsx",
    "components/comunidades/BotMonitoringClient.tsx",
    "components/comandos/CommandsClient.tsx",
    "components/automacoes/AutomationsClient.tsx",
    "components/fluxos/FlowsClient.tsx",
    "components/tickets/TicketsClient.tsx",
    "components/configuracoes/WebhooksClient.tsx",
    "components/configuracoes/AiClient.tsx",
  ];

  const configTestReport = expectedConfigTestSurfaces.map((rel) => {
    const content = fs.readFileSync(path.join(rootDir, rel), "utf8");
    return {
      file: rel,
      hasConfigTestButton: content.includes("ConfigTestButton"),
    };
  });

  const missingHelpSurfaces = surfaceReport.filter(
    (s) => !s.hasHelpButton || s.missingTutorialRefs.length > 0
  );
  const missingTestSurfaces = configTestReport.filter(
    (s) => !s.hasConfigTestButton
  );

  return {
    totalTutorials: tutorialIds.size,
    tutorialIds: Array.from(tutorialIds),
    totalErrorPatternsMapped: errorMappedIds.length,
    missingErrorTargets,
    surfaceReport,
    configTestReport,
    ok:
      missingErrorTargets.length === 0 &&
      missingHelpSurfaces.length === 0 &&
      missingTestSurfaces.length === 0,
  };
}

if (
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("audit-tutorial-coverage.mjs")
) {
  const report = runTutorialCoverageAudit();
  console.log(
    `[Tutorial Audit] Tutoriais: ${report.totalTutorials} | Erros mapeados: ${report.totalErrorPatternsMapped} | OK: ${report.ok}`
  );
  if (!report.ok) {
    console.error(JSON.stringify(report, null, 2));
    process.exit(1);
  }
}
