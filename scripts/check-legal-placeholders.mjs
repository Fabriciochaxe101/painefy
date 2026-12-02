/**
 * Trava de pré-build para impedir publicação em produção com textos legais
 * contendo marcadores `{{...}}` ou avisos de `RASCUNHO`.
 * Falha quando VERCEL_ENV=production ou (CI definido e NODE_ENV=production).
 */
import fs from "node:fs";
import path from "node:path";

const LEGAL_FILES = [
  "lib/legal-config.ts",
  "components/legal/LegalDocumentLayout.tsx",
  "app/termos/page.tsx",
  "app/privacidade/page.tsx",
  "app/privacidade/dpa/page.tsx",
  "app/cookies/page.tsx",
  "app/contato/page.tsx",
  "app/privacidade/solicitacoes/page.tsx",
];

function isProductionTarget(env = process.env) {
  if (env.VERCEL_ENV === "production") return true;
  const isCi =
    Boolean(env.CI) && env.CI !== "false" && env.CI !== "0";
  return isCi && env.NODE_ENV === "production";
}

function collectPlaceholders(content) {
  const mustacheMatches = Array.from(content.matchAll(/\{\{[^}]+\}\}/g)).map(
    (m) => m[0]
  );
  const draftMatches = Array.from(content.matchAll(/\bRASCUNHO\b/gi)).map(
    (m) => m[0]
  );
  return [...mustacheMatches, ...draftMatches];
}

export function checkLegalPlaceholders(
  env = process.env,
  contentOverride = null
) {
  const matches =
    typeof contentOverride === "string"
      ? collectPlaceholders(contentOverride)
      : LEGAL_FILES.flatMap((rel) => {
          const fullPath = path.resolve(process.cwd(), rel);
          if (!fs.existsSync(fullPath)) return [];
          return collectPlaceholders(fs.readFileSync(fullPath, "utf8"));
        });

  if (matches.length === 0) {
    return { ok: true, blocked: false, placeholders: [] };
  }

  if (isProductionTarget(env)) {
    return {
      ok: false,
      blocked: true,
      placeholders: matches,
    };
  }

  return {
    ok: true,
    blocked: false,
    placeholders: matches,
  };
}

const isCliRun =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith("check-legal-placeholders.mjs");

if (isCliRun) {
  const res = checkLegalPlaceholders(process.env);
  if (res.blocked) {
    console.error(
      `[Legal Check ERRO] Build de produção bloqueado: documentos legais ainda contêm pendências (${res.placeholders.join(", ")}). Remova marcadores antes de publicar.`
    );
    process.exit(1);
  }

  if (res.placeholders.length > 0) {
    console.warn(
      `[Legal Check AVISO] Documentos legais contêm ${res.placeholders.length} pendência(s) (${res.placeholders.join(", ")}). Permitido fora de produção.`
    );
  } else {
    console.log("[Legal Check] OK — nenhum marcador ou aviso de rascunho pendente.");
  }
}
