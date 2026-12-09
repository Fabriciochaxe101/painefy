import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

function read(rel: string): string {
  return fs.readFileSync(path.resolve(ROOT, rel), "utf8");
}

test("Navbar pública unificada usa rotas existentes, sem inventar URLs vazias", () => {
  const navbarSrc = read("components/marketing/MarketingNavbar.tsx");
  const expectedRoutes = [
    "/docs/fluxos",
    "/docs/ia#mcp",
    "/docs/ia",
    "ROUTES.recursos",
    "ROUTES.docs",
    "ROUTES.changelog",
    "ROUTES.precos",
    "ROUTES.status",
    "ROUTES.contato",
    "ROUTES.login",
    "ROUTES.painel",
  ];
  for (const r of expectedRoutes) {
    assert.ok(navbarSrc.includes(r), `Navbar deveria referenciar ${r}`);
  }

  // Garante existência física das rotas alvo no App Router
  for (const pageFile of [
    "app/recursos/page.tsx",
    "app/precos/page.tsx",
    "app/docs/page.tsx",
    "app/docs/ia/page.tsx",
    "app/docs/fluxos/page.tsx",
    "app/changelog/page.tsx",
    "app/status/page.tsx",
    "app/contato/page.tsx",
    "app/privacidade/solicitacoes/page.tsx",
  ]) {
    assert.equal(
      fs.existsSync(path.resolve(ROOT, pageFile)),
      true,
      `Rota pública ausente: ${pageFile}`
    );
  }
});

test("Todas as páginas públicas usam MarketingShell e o painel interno preserva sua navegação própria", () => {
  const shellSrc = read("components/marketing/MarketingShell.tsx");
  assert.ok(shellSrc.includes("MarketingNavbar"));

  for (const publicFile of [
    "components/marketing/LandingClient.tsx",
    "app/precos/page.tsx",
    "app/recursos/page.tsx",
    "app/docs/layout.tsx",
    "app/contato/page.tsx",
    "app/changelog/page.tsx",
    "app/status/page.tsx",
    "app/privacidade/solicitacoes/page.tsx",
    "components/legal/LegalDocumentLayout.tsx",
  ]) {
    assert.ok(
      read(publicFile).includes("MarketingShell"),
      `${publicFile} deve utilizar MarketingShell`
    );
  }

  const appLayoutSrc = read("app/(app)/painel/layout.tsx");
  const adminPageSrc = read("app/admin/page.tsx");
  assert.equal(appLayoutSrc.includes("MarketingNavbar"), false);
  assert.equal(adminPageSrc.includes("MarketingNavbar"), false);
  assert.equal(appLayoutSrc.includes("MarketingShell"), false);
});

test("Navbar implementa acessibilidade, Escape, mobile >= 44px e z-index acima do cookie banner", () => {
  const navbarSrc = read("components/marketing/MarketingNavbar.tsx");
  const globalsSrc = read("app/globals.css");

  assert.ok(navbarSrc.includes('e.key === "Escape"'));
  assert.ok(navbarSrc.includes('e.key === "ArrowDown"'));
  assert.ok(navbarSrc.includes("aria-expanded"));
  assert.ok(navbarSrc.includes("liEl.offsetLeft"));
  assert.ok(navbarSrc.includes("z-50"));
  assert.ok(navbarSrc.includes("h-11 w-11"));
  assert.ok(globalsSrc.includes("--nav-capsule-bg"));
  assert.ok(globalsSrc.includes("prefers-reduced-motion: reduce"));
});
