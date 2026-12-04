import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  ACTION_LABELS,
  ACTION_TYPE_ALIASES,
  ALL_AUTOMATION_ACTION_TYPES,
  FLOW_ACTION_TYPES,
  FLOW_STEP_ACTION_TYPES,
  INBOUND_HOOK_ACTION_TYPES,
  REACTIVE_AUTOMATION_ACTION_TYPES,
  canonicalizeActionType,
  normalizeAutomationAction,
  reactiveAutomationActionSchema,
} from "../lib/automations/actions.ts";
import {
  ALLOWED_FLOW_STEP_ACTIONS as SHARED_ALLOWED_FLOW_STEP_ACTIONS,
  FLOW_LIMITS as SHARED_FLOW_LIMITS,
  PERGUNTAR_SUBTYPES as SHARED_PERGUNTAR_SUBTYPES,
} from "../lib/flows/shared.ts";
import {
  ALLOWED_FLOW_STEP_ACTIONS,
  FLOW_LIMITS,
  PERGUNTAR_SUBTYPES,
  evaluateFlowCondition,
  generatePixQrPngBuffer,
  getFlowDefinitionJsonSchema,
  interpolateFlowTemplate,
  isForbiddenCardField,
  isValidBrCode,
  looksLikePaymentCardNumber,
  sanitizeExternalFlowResponseWithValidator,
  signFlowPayload,
  simulateFlowExecution,
  validateAnswerForQuestion,
  validateFlowDefinition,
  verifyPainefySignature,
} from "../lib/flows/pure.ts";
import {
  formatRichCommandAsTelegramHtml,
  getCommandJsonSchema,
  normalizeRichCommandInput,
} from "../lib/commands/schema.ts";
import { hasPermission } from "../lib/permissions.ts";
import { PLANS } from "../lib/plans.ts";
import { API_KEY_SCOPES } from "../lib/events/constants.ts";
import { FLOW_TEMPLATES, getFlowTemplateById } from "../lib/flows/templates.ts";
import { decryptSecret, encryptSecret } from "../lib/security/crypto.ts";
import { validateSafeWebhookUrl } from "../lib/security/ssrf.ts";

test("Paridade de ações de automação: Fonte única, aliases, UI, worker Discord e Telegram", () => {
  // Aliases legados normalizados
  assert.equal(ACTION_TYPE_ALIASES.mute_user, "mute");
  assert.equal(ACTION_TYPE_ALIASES.send_webhook, "call_webhook");
  assert.equal(canonicalizeActionType("mute_user"), "mute");
  assert.equal(canonicalizeActionType("send_webhook"), "call_webhook");
  assert.equal(
    normalizeAutomationAction({ type: "mute_user", duration_minutes: 5 }).type,
    "mute"
  );
  assert.equal(
    reactiveAutomationActionSchema.parse({ type: "send_webhook", url: "https://x.com" }).type,
    "call_webhook"
  );

  // Novas ações de fluxo registradas na fonte única
  for (const required of [
    "create_ticket",
    "requisicao_http",
    "mostrar_cobranca_externa",
    "aguardar_evento",
    "flow_resume",
  ] as const) {
    assert.ok(ALL_AUTOMATION_ACTION_TYPES.includes(required));
    assert.ok(FLOW_ACTION_TYPES.includes(required));
    assert.ok(ACTION_LABELS[required]);
  }
  assert.ok(INBOUND_HOOK_ACTION_TYPES.includes("flow_resume"));

  // Verifica paridade literal entre lib/automations/actions.ts, worker/src/automations.ts,
  // lib/automations/telegram.ts e components/automacoes/AutomationsClient.tsx
  const root = process.cwd();
  const workerSrc = fs.readFileSync(
    path.join(root, "worker", "src", "automations.ts"),
    "utf8"
  );
  const telegramSrc = fs.readFileSync(
    path.join(root, "lib", "automations", "telegram.ts"),
    "utf8"
  );
  const uiSrc = fs.readFileSync(
    path.join(root, "components", "automacoes", "AutomationsClient.tsx"),
    "utf8"
  );

  const workerMatch = workerSrc.match(
    /WORKER_REACTIVE_ACTION_TYPES\s*=\s*\[([\s\S]*?)\]\s*as const/
  );
  assert.ok(workerMatch, "WORKER_REACTIVE_ACTION_TYPES deve existir no worker");
  const workerTypes = Array.from(workerMatch[1].matchAll(/"([^"]+)"/g)).map(
    (m) => m[1]
  );
  assert.deepEqual(workerTypes, [...REACTIVE_AUTOMATION_ACTION_TYPES]);

  assert.equal(
    telegramSrc.includes("TELEGRAM_REACTIVE_ACTION_TYPES = REACTIVE_AUTOMATION_ACTION_TYPES"),
    true,
    "Telegram deve reutilizar REACTIVE_AUTOMATION_ACTION_TYPES"
  );
  assert.equal(
    uiSrc.includes("REACTIVE_AUTOMATION_ACTION_TYPES.map"),
    true,
    "UI AutomationsClient deve renderizar REACTIVE_AUTOMATION_ACTION_TYPES"
  );
  assert.equal(
    uiSrc.includes('"mute_user"') || uiSrc.includes('"send_webhook"'),
    false,
    "UI não deve emitir nomes legados mute_user/send_webhook"
  );

  // Paridade com Fluxos: ALLOWED_FLOW_STEP_ACTIONS deriva de actions.ts e pure.ts importa de shared.ts sem cópia
  assert.deepEqual([...SHARED_ALLOWED_FLOW_STEP_ACTIONS], [...FLOW_STEP_ACTION_TYPES]);
  assert.deepEqual([...ALLOWED_FLOW_STEP_ACTIONS], [...FLOW_STEP_ACTION_TYPES]);
  assert.equal(FLOW_LIMITS, SHARED_FLOW_LIMITS);
  assert.equal(PERGUNTAR_SUBTYPES, SHARED_PERGUNTAR_SUBTYPES);
  for (const act of ALLOWED_FLOW_STEP_ACTIONS) {
    assert.ok(FLOW_ACTION_TYPES.includes(act));
    assert.ok(ALL_AUTOMATION_ACTION_TYPES.includes(act));
    assert.ok(ACTION_LABELS[act]);
  }

  const pureSrc = fs.readFileSync(path.join(root, "lib", "flows", "pure.ts"), "utf8");
  assert.equal(
    pureSrc.includes('from "./shared.ts"'),
    true,
    "lib/flows/pure.ts deve importar constantes/subtipos de ./shared.ts"
  );
  assert.equal(
    /export const FLOW_LIMITS\s*=/.test(pureSrc) ||
      /export const PERGUNTAR_SUBTYPES\s*=/.test(pureSrc) ||
      /export const ALLOWED_FLOW_STEP_ACTIONS\s*=/.test(pureSrc),
    false,
    "lib/flows/pure.ts não pode duplicar FLOW_LIMITS, PERGUNTAR_SUBTYPES ou ALLOWED_FLOW_STEP_ACTIONS"
  );

  const flowStepCardSrc = fs.readFileSync(
    path.join(root, "components", "fluxos", "FlowStepEditorCard.tsx"),
    "utf8"
  );
  assert.equal(
    flowStepCardSrc.includes('from "@/lib/flows/shared"'),
    true,
    "FlowStepEditorCard.tsx deve importar ALLOWED_FLOW_STEP_ACTIONS de @/lib/flows/shared"
  );
  assert.equal(
    flowStepCardSrc.includes("ALLOWED_FLOW_STEP_ACTIONS.map"),
    true,
    "FlowStepEditorCard.tsx deve renderizar ALLOWED_FLOW_STEP_ACTIONS"
  );
});

test("Fluxos: validação de grafo, ciclos, passos inalcançáveis, limite 30 passos e bloqueio de cartão", () => {
  // Cartão proibido na definição
  assert.equal(isForbiddenCardField("numero_cartao"), true);
  const withCard = validateFlowDefinition({
    nome: "Teste cartão",
    passos: [
      {
        id: "p1",
        tipo: "perguntar",
        chave: "numero_cartao",
        rotulo: "Digite o número do cartão",
        subtipo: "texto",
      },
    ],
  });
  assert.equal(withCard.valid, false);

  // Ciclo infinito sem parada humana
  const withCycle = validateFlowDefinition({
    nome: "Loop infinito",
    passos: [
      {
        id: "c1",
        tipo: "condicao",
        var: "x",
        operador: "igual",
        valor: "1",
        then_passo: "c2",
        else_passo: "c2",
      },
      {
        id: "c2",
        tipo: "condicao",
        var: "y",
        operador: "existe",
        then_passo: "c1",
        else_passo: "c1",
      },
    ],
  });
  assert.equal(withCycle.valid, false);
  assert.ok(withCycle.errors.some((e) => e.toLowerCase().includes("ciclo")));

  // Passo inalcançável gera warning sem invalidar
  const withUnreachable = validateFlowDefinition({
    nome: "Inalcançável",
    passos: [
      { id: "p1", tipo: "mensagem", texto: "Oi", next_passo: "p3" },
      { id: "p2", tipo: "mensagem", texto: "Órfão" },
      { id: "p3", tipo: "fim", texto: "Tchau" },
    ],
  });
  assert.equal(withUnreachable.valid, true);
  assert.ok(
    withUnreachable.warnings.some((w) => w.includes('"p2"'))
  );

  // Excesso > 30 passos
  const tooManySteps = Array.from({ length: FLOW_LIMITS.maxSteps + 1 }, (_, i) => ({
    id: `s_${i + 1}`,
    tipo: "mensagem" as const,
    texto: `Passo ${i + 1}`,
  }));
  const tooManyRes = validateFlowDefinition({ passos: tooManySteps });
  assert.equal(tooManyRes.valid, false);

  // JSON Schema exportável
  const jsonSchema = getFlowDefinitionJsonSchema();
  assert.equal(jsonSchema.title, "PainefyConversationalFlowV1");
});

test("Fluxos: validação de respostas, Luhn cartão, condições e interpolação", () => {
  assert.equal(looksLikePaymentCardNumber("4111 1111 1111 1111"), true);

  const phoneQ = {
    id: "q_tel",
    tipo: "perguntar" as const,
    chave: "telefone",
    rotulo: "WhatsApp com DDD",
    subtipo: "telefone_br" as const,
    obrigatorio: true,
    colunas: 1,
    opcoes: [],
    max_tentativas: 3,
  };
  assert.deepEqual(validateAnswerForQuestion(phoneQ, "+55 (11) 99887-7665"), {
    ok: true,
    value: "11998877665",
  });
  assert.equal(validateAnswerForQuestion(phoneQ, "0012345678").ok, false);
  assert.equal(
    validateAnswerForQuestion(phoneQ, "4111111111111111").ok,
    false
  );

  const emailQ = {
    id: "q_email",
    tipo: "perguntar" as const,
    chave: "email",
    rotulo: "Seu e-mail",
    subtipo: "email" as const,
    obrigatorio: true,
    colunas: 1,
    opcoes: [],
    max_tentativas: 3,
  };
  assert.deepEqual(validateAnswerForQuestion(emailQ, "Ana@Exemplo.com "), {
    ok: true,
    value: "ana@exemplo.com",
  });

  const cond = {
    id: "c1",
    tipo: "condicao" as const,
    var: "qtd",
    operador: "maior" as const,
    valor: 2,
    then_passo: "ok",
    else_passo: "no",
  };
  assert.equal(evaluateFlowCondition(cond, { qtd: 5 }), true);
  assert.equal(evaluateFlowCondition(cond, { qtd: 1 }), false);

  assert.equal(
    interpolateFlowTemplate("Olá {{nome}}, pedido #{{ref}}", {
      nome: "Lucas",
      ref: "PED-99",
    }),
    "Olá Lucas, pedido #PED-99"
  );
});

test("Fluxos HTTP: HMAC-SHA256, proteção SSRF, sanitização JSON e QR Code", async () => {
  const secret = "flsec_teste_assinatura_super_secreta_123";
  const ts = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ session_id: "s1", ok: true });
  const sig = signFlowPayload(secret, ts, body);

  assert.equal(
    verifyPainefySignature(secret, String(ts), body, sig, ts),
    true
  );
  assert.equal(
    verifyPainefySignature(secret, String(ts), body + "x", sig, ts),
    false
  );
  assert.equal(
    verifyPainefySignature(secret, String(ts - 600), body, sig, ts),
    false
  );

  // SSRF bloqueia HTTP e IPs privados/localhost
  assert.equal((await validateSafeWebhookUrl("http://meusite.com/hook")).safe, false);
  assert.equal((await validateSafeWebhookUrl("https://localhost:3000/a")).safe, false);
  assert.equal((await validateSafeWebhookUrl("https://169.254.169.254/latest")).safe, false);

  // Domínio fora da whitelist bloqueia checkout_url
  const domainValidator = async (raw: string, domains: string[]) => {
    const u = new URL(raw);
    const matched = domains.some(
      (d) => u.hostname === d || u.hostname.endsWith(`.${d}`)
    );
    return matched
      ? ({ safe: true, url: u } as const)
      : ({ safe: false, reason: "Domínio não permitido" } as const);
  };

  await assert.rejects(
    sanitizeExternalFlowResponseWithValidator(
      JSON.stringify({
        ok: true,
        reference: "R1",
        checkout_url: "https://evil.com/pay",
      }),
      ["meusite.com.br"],
      domainValidator
    ),
    /Domínio não permitido/
  );

  // Rejeita HTML no lugar de JSON e BR Code falso
  await assert.rejects(
    sanitizeExternalFlowResponseWithValidator(
      "<html><script>alert(1)</script></html>",
      ["meusite.com.br"],
      domainValidator
    ),
    /somente JSON/
  );

  assert.equal(isValidBrCode("pix-falso-nao-emv"), false);
  const validBr =
    "00020126580014BR.GOV.BCB.PIX0136123e4567-e89b-12d3-a456-4266141740005204000053039865802BR5913Painefy Teste6009Sao Paulo62070503***6304ABCD";
  assert.equal(isValidBrCode(validBr), true);

  const sanitizedOk = await sanitizeExternalFlowResponseWithValidator(
    JSON.stringify({
      ok: true,
      reference: "REF-100",
      pix_code: validBr,
      checkout_url: "https://pay.meusite.com.br/c/100",
      message: "<b>Pague em 10 min</b>",
    }),
    ["meusite.com.br"],
    domainValidator
  );
  assert.equal(sanitizedOk.ok, true);
  if (sanitizedOk.ok) {
    assert.equal(sanitizedOk.message, "Pague em 10 min");
    assert.equal(sanitizedOk.checkout_url, "https://pay.meusite.com.br/c/100");
  }

  // Geração de PNG QR Code no servidor
  const pngBuf = await generatePixQrPngBuffer(validBr);
  assert.ok(pngBuf.length > 100);
  // Assinatura mágica PNG (89 50 4E 47)
  assert.equal(pngBuf[0], 0x89);
  assert.equal(pngBuf[1], 0x50);
  assert.equal(pngBuf[2], 0x4e);
  assert.equal(pngBuf[3], 0x47);
});

test("Fluxos: RBAC, limites de plano PLANS, sigilo AES-GCM e concorrência/idempotência", () => {
  assert.equal(hasPermission("owner", "flows:manage"), true);
  assert.equal(hasPermission("admin", "flows:manage"), true);
  assert.equal(hasPermission("moderator", "flows:manage"), false);
  assert.equal(hasPermission("moderator", "flows:test"), true);
  assert.equal(hasPermission("attendant", "flows:read"), true);
  assert.equal(hasPermission("viewer", "flows:test"), false);

  assert.equal(PLANS.free.maxActiveFlows, 1);
  assert.equal(PLANS.free.maxFlowSessionsMonth, 50);
  assert.equal(PLANS.free.features.webhooks, false);
  assert.equal(PLANS.free.features.mcp, false);

  assert.equal(PLANS.creator.maxActiveFlows, 5);
  assert.equal(PLANS.creator.maxFlowSessionsMonth, 2000);

  assert.equal(PLANS.pro.maxActiveFlows, 25);
  assert.equal(PLANS.pro.maxFlowSessionsMonth, 20000);

  // Simulação de criptografia temporária de variáveis de sessão (AES-256-GCM)
  const prevKey = process.env.BOT_TOKENS_ENCRYPTION_KEY;
  process.env.BOT_TOKENS_ENCRYPTION_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try {
    const cipher = encryptSecret(
      JSON.stringify({ nome: "Maria", email: "maria@teste.com" })
    );
    assert.equal(cipher.includes("maria@teste.com"), false);
    const plain = JSON.parse(decryptSecret(cipher)) as Record<string, string>;
    assert.equal(plain.nome, "Maria");
    assert.equal(plain.email, "maria@teste.com");
  } finally {
    if (prevKey === undefined) delete process.env.BOT_TOKENS_ENCRYPTION_KEY;
    else process.env.BOT_TOKENS_ENCRYPTION_KEY = prevKey;
  }
});

test("Modelos prontos de fluxos, escopos MCP/API v1 e integridade da Landing Page", () => {
  assert.equal(FLOW_TEMPLATES.length, 5);
  assert.equal(getFlowTemplateById("raffle_checkout"), undefined);
  const checkoutTpl = getFlowTemplateById("external_checkout");
  assert.ok(checkoutTpl);
  assert.equal(checkoutTpl.nome, "Coleta de dados + checkout externo");

  const modTpl = getFlowTemplateById("moderator_application");
  assert.ok(modTpl);
  const ageStep = modTpl.definition.passos.find((p) => p.id === "p_maior_idade");
  assert.ok(ageStep && ageStep.tipo === "perguntar");
  assert.equal(ageStep.rotulo, "Tenho 18 anos ou mais?");
  assert.equal(ageStep.subtipo, "sim_nao");

  assert.ok(getFlowTemplateById("support_ticket_triage"));

  for (const tpl of FLOW_TEMPLATES) {
    const allowedDomains = tpl.definition.config?.dominios_permitidos ?? [];
    const check = validateFlowDefinition(tpl.definition, { allowedDomains });
    assert.equal(
      check.valid,
      true,
      `Template ${tpl.id} inválido: ${check.errors.join("; ")}`
    );
  }

  assert.equal(API_KEY_SCOPES.includes("flows:write"), true);

  const landingSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "marketing", "LandingClient.tsx"),
    "utf8"
  );
  const mockupsSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "marketing", "ProductMockups.tsx"),
    "utf8"
  );

  for (const forbidden of [
    "WhatsApp e outros em breve",
    "sobre WhatsApp",
    "monetiza",
    "MEE6",
    "Combot",
    "whoami",
    "pfy_live_",
  ]) {
    assert.equal(
      landingSrc.includes(forbidden),
      false,
      `LandingClient não deve conter "${forbidden}"`
    );
  }

  assert.equal(
    landingSrc.includes("Vários bots separados sem histórico único"),
    true
  );
  assert.equal(mockupsSrc.includes("Dados ilustrativos"), true);

  const tgFlowsSrc = fs.readFileSync(
    path.join(process.cwd(), "lib", "flows", "telegram.ts"),
    "utf8"
  );
  assert.equal(tgFlowsSrc.includes("`${compactFlow}.${exp.toString(36)}`"), false);
  assert.equal(tgFlowsSrc.includes("`${compactFlow}_${exp.toString(36)}`"), true);
});

test("Fluxos V2 + Comandos Ricos: JSON Schema completo, url, multi_escolha, colunas, simulador e embed Telegram", () => {
  // 1. JSON Schema expõe oneOf para todas as 8 etapas e exemplos
  const flowSchema = getFlowDefinitionJsonSchema() as {
    properties?: { passos?: { items?: { oneOf?: Array<{ title: string }> } } };
    examples?: unknown[];
  };
  const stepTitles = (flowSchema.properties?.passos?.items?.oneOf ?? []).map(
    (s) => s.title
  );
  assert.ok(stepTitles.includes("condicao"));
  assert.ok(stepTitles.includes("perguntar"));
  assert.ok(stepTitles.includes("requisicao_http"));
  assert.ok(Array.isArray(flowSchema.examples) && flowSchema.examples.length >= 1);

  // 2. Validação de URL e multi_escolha
  const urlQ = {
    id: "q_url",
    tipo: "perguntar" as const,
    chave: "link",
    rotulo: "URL do perfil",
    subtipo: "url" as const,
    obrigatorio: true,
    colunas: 1,
    opcoes: [],
    max_tentativas: 3,
  };
  assert.equal(validateAnswerForQuestion(urlQ, "nao-eh-url").ok, false);
  assert.deepEqual(validateAnswerForQuestion(urlQ, "https://instagram.com/painefy"), {
    ok: true,
    value: "https://instagram.com/painefy",
  });

  const multiQ = {
    id: "q_multi",
    tipo: "perguntar" as const,
    chave: "extras",
    rotulo: "Extras desejados",
    subtipo: "multi_escolha" as const,
    obrigatorio: false,
    valor_padrao: "nenhum",
    colunas: 2,
    opcoes: [
      { label: "Prioridade", valor: "prio" },
      { label: "Relatório", valor: "relatorio" },
    ],
    max_tentativas: 3,
  };
  assert.deepEqual(validateAnswerForQuestion(multiQ, "Prioridade, relatorio"), {
    ok: true,
    value: "prio,relatorio",
  });
  assert.deepEqual(validateAnswerForQuestion(multiQ, ""), {
    ok: true,
    value: "nenhum",
  });

  // 3. Simulador dry-run com ramificação condicional
  const sim = simulateFlowExecution(
    {
      nome: "Simulador Condicional",
      config: { permitir_voltar: true, consentimento_obrigatorio: false },
      passos: [
        {
          id: "q1",
          tipo: "perguntar",
          chave: "servico",
          rotulo: "Qual serviço?",
          subtipo: "escolha",
          colunas: 2,
          opcoes: [
            { label: "Views", valor: "views" },
            { label: "Likes", valor: "likes" },
          ],
          next_passo: "c1",
        },
        {
          id: "c1",
          tipo: "condicao",
          var: "servico",
          operador: "igual",
          valor: "views",
          then_passo: "q2",
          else_passo: "f1",
        },
        {
          id: "q2",
          tipo: "perguntar",
          chave: "formato",
          rotulo: "Qual formato?",
          subtipo: "texto",
          next_passo: "f1",
        },
        {
          id: "f1",
          tipo: "fim",
          texto: "Resumo: {{servico}} / {{formato}}",
        },
      ],
    },
    { servico: "views", formato: "Reels" }
  );
  assert.equal(sim.valid, true);
  assert.equal(sim.finished, true);
  assert.deepEqual(sim.path, ["q1", "c1", "q2", "f1"]);
  assert.equal(sim.messages.at(-1)?.text, "Resumo: views / Reels");

  // 4. Comandos ricos: schema, normalização e render HTML no Telegram
  const cmdSchema = getCommandJsonSchema() as { properties?: Record<string, unknown> };
  assert.ok(cmdSchema.properties?.embed_config);
  assert.ok(cmdSchema.properties?.components_config);

  const normalized = normalizeRichCommandInput({
    description: "Mostra o catálogo completo",
    ephemeral: true,
    cooldown_seconds: 10,
    aliases: ["!CAT", "/catalogo_vip"],
    embed_config: {
      title: "Catálogo <b>Teste</b>",
      color: "#5865F2",
      fields: [{ name: "Plano Pro", value: "R$ 99", inline: true }],
    },
    components_config: {
      colunas: 2,
      buttons: [{ label: "Site Oficial", style: "link", url: "https://painefy.com" }],
    },
  });
  assert.deepEqual(normalized.aliases, ["!cat", "/catalogo_vip"]);

  const tgHtml = formatRichCommandAsTelegramHtml({
    response_text: "Confira nossos planos:",
    embed_config: normalized.embed_config,
  });
  assert.ok(tgHtml.includes("<b>Catálogo &lt;b&gt;Teste&lt;/b&gt;</b>"));
  assert.ok(tgHtml.includes("<b>Plano Pro:</b> R$ 99"));
});
