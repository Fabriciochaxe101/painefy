/**
 * Verificador de cobertura de Row Level Security (RLS) nas migrations e ao vivo no Supabase.
 *
 * Modos de execução:
 *   - Padrão (ao vivo + estático): `node scripts/verify-rls.mjs` (ou `npm run test:rls`)
 *     EXIGE as seguintes variáveis de ambiente (SOMENTE contra projeto de DESENVOLVIMENTO):
 *       * ALLOW_LIVE_RLS_TEST=1                       — confirmação explícita de ambiente não-produtivo
 *       * NEXT_PUBLIC_SUPABASE_URL (ou SUPABASE_URL)  — URL do projeto Supabase de desenvolvimento
 *       * NEXT_PUBLIC_SUPABASE_ANON_KEY               — chave pública anon
 *       * SUPABASE_SERVICE_ROLE_KEY                 — chave service_role para criar/limpar usuários/workspaces
 *       * PRODUCTION_SUPABASE_URL (opcional)          — se definida, recusa rodar caso coincida com a URL alvo
 *       * SUPABASE_PROJECT_NAME (opcional)            — se contiver "prod", recusa rodar
 *       * APP_BASE_URL (opcional)                     — URL do painel (ex.: http://localhost:3000) para validar
 *                                                       chamadas autenticadas de B contra IDs do Workspace A em /api/*
 *
 *   - Somente estático (offline / migrations SQL):
 *     `node scripts/verify-rls.mjs --static-only` (ou `npm run test:rls:static`)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");
const PRIVATE_BUCKETS = ["community-media", "message-media"];

function auditMigrationsRls() {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const createdTables = new Set();
  const rlsEnabledTables = new Set();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    const createMatches = sql.matchAll(
      /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-zA-Z0-9_]+)/gi
    );
    for (const m of createMatches) {
      createdTables.add(m[1]);
    }

    const rlsMatches = sql.matchAll(
      /alter\s+table\s+(?:public\.)?([a-zA-Z0-9_]+)\s+enable\s+row\s+level\s+security/gi
    );
    for (const m of rlsMatches) {
      rlsEnabledTables.add(m[1]);
    }

    const dropMatches = sql.matchAll(
      /drop\s+table\s+(?:if\s+exists\s+)?(?:public\.)?([a-zA-Z0-9_]+)/gi
    );
    for (const m of dropMatches) {
      createdTables.delete(m[1]);
      rlsEnabledTables.delete(m[1]);
    }
  }

  const missingRls = Array.from(createdTables).filter(
    (t) => !rlsEnabledTables.has(t)
  );

  console.log(
    `[RLS Migrations Audit] Tabelas encontradas: ${createdTables.size} | Com RLS: ${rlsEnabledTables.size}`
  );
  if (missingRls.length > 0) {
    console.error("[RLS ERRO] Tabelas sem ENABLE ROW LEVEL SECURITY:", missingRls);
    process.exitCode = 1;
  } else {
    console.log("[RLS Migrations Audit] OK — 100% das tabelas possuem RLS habilitado.");
  }

  return Array.from(createdTables);
}

function assertNotProductionTarget(url) {
  if (process.env.ALLOW_LIVE_RLS_TEST !== "1") {
    throw new Error(
      "Trava de segurança: defina ALLOW_LIVE_RLS_TEST=1 confirmando que este Supabase NÃO é de produção."
    );
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(url);
  } catch {
    throw new Error(`NEXT_PUBLIC_SUPABASE_URL inválida: ${url}`);
  }

  const prodUrl = process.env.PRODUCTION_SUPABASE_URL?.trim();
  if (prodUrl) {
    let parsedProd;
    try {
      parsedProd = new URL(prodUrl);
    } catch {
      parsedProd = null;
    }
    if (
      (parsedProd && parsedProd.origin === parsedTarget.origin) ||
      prodUrl.replace(/\/+$/, "") === url
    ) {
      throw new Error(
        "RECUSADO: A URL alvo coincide com PRODUCTION_SUPABASE_URL. Nunca execute testes destrutivos contra produção."
      );
    }
  }

  const projectName = process.env.SUPABASE_PROJECT_NAME?.trim() || "";
  if (/\bprod\b|prod/i.test(parsedTarget.hostname) || /prod/i.test(projectName)) {
    throw new Error(
      `RECUSADO: O projeto Supabase (${parsedTarget.hostname}${projectName ? ` / ${projectName}` : ""}) contém "prod" no nome.`
    );
  }
}

async function auditDatabaseRlsCatalog(admin) {
  const { data: findings, error } = await admin.rpc("rls_audit");
  if (error) {
    throw new Error(
      `Falha ao executar public.rls_audit() no banco (verifique se a migration 0029 foi aplicada): ${error.message}`
    );
  }
  if (Array.isArray(findings) && findings.length > 0) {
    throw new Error(
      `[RLS DB AUDIT FALHOU] Encontrados ${findings.length} problema(s) em public.rls_audit(): ${JSON.stringify(findings)}`
    );
  }
  console.log(
    "[RLS DB Audit] OK — public.rls_audit() confirmou zero tabelas sem RLS e zero políticas permissivas true."
  );
}

async function auditLiveAnonIsolation(url, anonKey, tables) {
  let leaks = 0;

  for (const table of tables) {
    const res = await fetch(`${url}/rest/v1/${table}?select=*&limit=5`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
    });

    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows) && rows.length > 0) {
        console.error(`[RLS VAZAMENTO] Anon leu ${rows.length} linhas de ${table}!`);
        leaks += 1;
      }
    }
  }

  if (leaks > 0) {
    throw new Error(`Chave anon leu dados em ${leaks} tabela(s).`);
  }
  console.log(
    `[RLS Live Anon] OK — Chave anon bloqueada em todas as ${tables.length} tabelas.`
  );
}

async function mustInsert(label, queryPromise) {
  const { data, error } = await queryPromise;
  if (error || !data) {
    throw new Error(
      `Falha ao semear ${label}: ${error?.message ?? "retorno vazio do Supabase"}`
    );
  }
  return data;
}

async function assertWriteBlocked(label, writePromise) {
  const { data, error } = await writePromise;
  if (!error && Array.isArray(data) && data.length > 0) {
    throw new Error(
      `[RLS VAZAMENTO DE ESCRITA] Usuário B conseguiu executar ${label} no Workspace A (${data.length} linha(s) afetada(s))!`
    );
  }
}

async function buildSsrSessionCookieHeader(url, anonKey, session, extraCookies = {}) {
  const jar = new Map(Object.entries(extraCookies));
  const ssr = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return Array.from(jar.entries()).map(([name, value]) => ({ name, value }));
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          if (value === "") jar.delete(name);
          else jar.set(name, value);
        }
      },
    },
  });

  await ssr.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });

  return Array.from(jar.entries())
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

async function runLiveCrossWorkspaceTest(url, anonKey, serviceKey, appBaseUrl) {
  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  await auditDatabaseRlsCatalog(admin);

  const nonce = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const emailA = `rls-probe-a-${nonce}@example.com`;
  const emailB = `rls-probe-b-${nonce}@example.com`;
  const password = `RlsProbe!${crypto.randomBytes(12).toString("hex")}`;

  let userAId = null;
  let userBId = null;
  let wsAId = null;
  let wsBId = null;
  let commAId = null;
  let chanAId = null;
  let msgAId = null;
  let flowAId = null;
  let flowSessAId = null;
  let webhookAId = null;
  let aiConnAId = null;
  let storagePath = null;

  try {
    // 1. Cria 2 usuários de teste no Supabase Auth de DESENVOLVIMENTO
    const [{ data: uA, error: eA }, { data: uB, error: eB }] = await Promise.all([
      admin.auth.admin.createUser({
        email: emailA,
        password,
        email_confirm: true,
      }),
      admin.auth.admin.createUser({
        email: emailB,
        password,
        email_confirm: true,
      }),
    ]);

    if (eA || !uA?.user || eB || !uB?.user) {
      throw new Error(
        `Falha ao criar usuários de teste: ${eA?.message ?? eB?.message ?? "erro"}`
      );
    }
    userAId = uA.user.id;
    userBId = uB.user.id;

    // 2. Cria 2 workspaces e associa User A -> wsA e User B -> wsB (checando erro em TODA inserção)
    const wsAName = `RLS Probe A ${nonce}`;
    const wsBName = `RLS Probe B ${nonce}`;
    const wsA = await mustInsert(
      "workspaces (wsA)",
      admin
        .from("workspaces")
        .insert({ name: wsAName, owner_id: userAId })
        .select("id")
        .single()
    );
    const wsB = await mustInsert(
      "workspaces (wsB)",
      admin
        .from("workspaces")
        .insert({ name: wsBName, owner_id: userBId })
        .select("id")
        .single()
    );
    wsAId = wsA.id;
    wsBId = wsB.id;

    await mustInsert(
      "workspace_members (wsA & wsB)",
      admin
        .from("workspace_members")
        .insert([
          { workspace_id: wsAId, user_id: userAId, role: "owner" },
          { workspace_id: wsBId, user_id: userBId, role: "owner" },
        ])
        .select("workspace_id")
    );

    // 3. Semeia registros operacionais e sensíveis no Workspace A
    const commA = await mustInsert(
      "communities (commA)",
      admin
        .from("communities")
        .insert({
          workspace_id: wsAId,
          platform: "telegram",
          external_id: `rls_tg_${nonce}`,
          name: `Comm RLS Probe A ${nonce}`,
        })
        .select("id")
        .single()
    );
    commAId = commA.id;

    const chanA = await mustInsert(
      "channels (chanA)",
      admin
        .from("channels")
        .insert({
          community_id: commAId,
          external_id: `chan_${nonce}`,
          name: "geral-rls",
          type: "text",
        })
        .select("id")
        .single()
    );
    chanAId = chanA.id;

    const msgContent = `Mensagem privada RLS A ${nonce}`;
    const msgA = await mustInsert(
      "messages (msgA)",
      admin
        .from("messages")
        .insert({
          community_id: commAId,
          channel_id: chanAId,
          external_message_id: `ext_msg_${nonce}`,
          author_external_id: "user_ext_1",
          author_name: "Autor Teste A",
          content: msgContent,
          direction: "inbound",
        })
        .select("id")
        .single()
    );
    msgAId = msgA.id;

    await mustInsert(
      "community_secrets (commA)",
      admin
        .from("community_secrets")
        .insert({
          community_id: commAId,
          encrypted_bot_token: "v1:probe.probe.probe",
          webhook_secret_hash: `hash_${nonce}`,
        })
        .select("community_id")
        .single()
    );

    const flowName = `Fluxo RLS A ${nonce}`;
    const flowA = await mustInsert(
      "flows (flowA)",
      admin
        .from("flows")
        .insert({
          workspace_id: wsAId,
          community_id: commAId,
          nome: flowName,
          passos: [{ id: "fim", tipo: "fim", texto: "ok" }],
        })
        .select("id")
        .single()
    );
    flowAId = flowA.id;

    const flowSessA = await mustInsert(
      "flow_sessions (flowSessA)",
      admin
        .from("flow_sessions")
        .insert({
          workspace_id: wsAId,
          flow_id: flowAId,
          flow_versao: 1,
          community_id: commAId,
          plataforma: "telegram",
          usuario_externo_id: `tg_user_${nonce}`,
          passo_atual: "fim",
          vars_cifradas: "v1:probe.probe.probe",
          expira_em: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        })
        .select("id")
        .single()
    );
    flowSessAId = flowSessA.id;

    const webhookUrl = `https://example.com/hook-${nonce}`;
    const whA = await mustInsert(
      "webhook_endpoints (webhookA)",
      admin
        .from("webhook_endpoints")
        .insert({
          workspace_id: wsAId,
          url: webhookUrl,
          encrypted_secret: "v1:probe.probe.probe",
          secret_prefix: "whsec_",
          event_types: ["message.created"],
        })
        .select("id")
        .single()
    );
    webhookAId = whA.id;

    const aiA = await mustInsert(
      "ai_connections (aiConnA)",
      admin
        .from("ai_connections")
        .insert({
          workspace_id: wsAId,
          provider: "openai",
          model: "gpt-4o-mini",
          encrypted_api_key: "v1:probe.probe.probe",
          enabled: false,
        })
        .select("id")
        .single()
    );
    aiConnAId = aiA.id;

    // 4. Semeia arquivo no Storage privado sob prefixo do Workspace A
    storagePath = `${wsAId}/${commAId}/rls-probe-${nonce}.txt`;
    const probeBytes = Buffer.from(`segredo-rls-${nonce}`, "utf8");
    for (const bucket of PRIVATE_BUCKETS) {
      const { error: uploadErr } = await admin.storage
        .from(bucket)
        .upload(storagePath, probeBytes, { contentType: "text/plain", upsert: true });
      if (uploadErr) {
        throw new Error(`Falha ao semear Storage (${bucket}): ${uploadErr.message}`);
      }
    }

    // 5. Autentica User A (controle positivo) e User B
    const clientA = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const clientB = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const [{ data: authA, error: errAuthA }, { data: authB, error: errAuthB }] =
      await Promise.all([
        clientA.auth.signInWithPassword({ email: emailA, password }),
        clientB.auth.signInWithPassword({ email: emailB, password }),
      ]);

    if (errAuthA || !authA?.session || errAuthB || !authB?.session) {
      throw new Error(
        `Falha ao autenticar usuários de teste: ${errAuthA?.message ?? errAuthB?.message ?? "sem sessão"}`
      );
    }

    // Controle positivo: User A DEVE conseguir ler seus dados do Workspace A
    const positiveReadsA = [
      ["workspaces", clientA.from("workspaces").select("id").eq("id", wsAId)],
      [
        "workspace_members",
        clientA.from("workspace_members").select("user_id").eq("workspace_id", wsAId),
      ],
      ["communities", clientA.from("communities").select("id").eq("id", commAId)],
      ["channels", clientA.from("channels").select("id").eq("id", chanAId)],
      ["messages", clientA.from("messages").select("id").eq("id", msgAId)],
      ["flows", clientA.from("flows").select("id").eq("id", flowAId)],
      [
        "flow_sessions",
        clientA.from("flow_sessions").select("id").eq("id", flowSessAId),
      ],
      [
        "webhook_endpoints",
        clientA.from("webhook_endpoints").select("id").eq("id", webhookAId),
      ],
      [
        "ai_connections",
        clientA.from("ai_connections").select("id").eq("id", aiConnAId),
      ],
    ];

    for (const [label, q] of positiveReadsA) {
      const { data, error } = await q;
      if (error || !Array.isArray(data) || data.length !== 1) {
        throw new Error(
          `[CONTROLE POSITIVO FALHOU] Dono (Usuário A) não conseguiu ler ${label} do próprio Workspace A: ${error?.message ?? `linhas=${data?.length ?? 0}`}`
        );
      }
    }

    // community_secrets nunca pode ser lida nem pelo próprio cliente autenticado (somente service_role)
    const { data: secretsAsA } = await clientA
      .from("community_secrets")
      .select("community_id")
      .eq("community_id", commAId);
    if (Array.isArray(secretsAsA) && secretsAsA.length > 0) {
      throw new Error(
        "[RLS VAZAMENTO] community_secrets permitiu leitura via cliente autenticado (deve ser restrita a service_role)."
      );
    }

    // 6. Isolamento de LEITURA para User B em todas as tabelas semeadas do Workspace A
    const crossReadsB = [
      ["workspaces", clientB.from("workspaces").select("id").eq("id", wsAId)],
      [
        "workspace_members",
        clientB.from("workspace_members").select("user_id").eq("workspace_id", wsAId),
      ],
      ["communities", clientB.from("communities").select("id").eq("workspace_id", wsAId)],
      ["channels", clientB.from("channels").select("id").eq("id", chanAId)],
      ["messages", clientB.from("messages").select("id").eq("id", msgAId)],
      [
        "community_secrets",
        clientB.from("community_secrets").select("community_id").eq("community_id", commAId),
      ],
      ["flows", clientB.from("flows").select("id").eq("workspace_id", wsAId)],
      [
        "flow_sessions",
        clientB.from("flow_sessions").select("id").eq("workspace_id", wsAId),
      ],
      [
        "webhook_endpoints",
        clientB.from("webhook_endpoints").select("id").eq("workspace_id", wsAId),
      ],
      [
        "ai_connections",
        clientB.from("ai_connections").select("id").eq("workspace_id", wsAId),
      ],
    ];

    for (const [label, q] of crossReadsB) {
      const { data } = await q;
      if (Array.isArray(data) && data.length > 0) {
        throw new Error(
          `[RLS VAZAMENTO LEITURA] Usuário B leu ${data.length} linha(s) de ${label} pertencente ao Workspace A!`
        );
      }
    }

    // 7. Testes de ESCRITA (INSERT / UPDATE / DELETE) por User B contra dados do Workspace A
    await assertWriteBlocked(
      "INSERT em workspace_members de wsA",
      clientB
        .from("workspace_members")
        .insert({ workspace_id: wsAId, user_id: userBId, role: "owner" })
        .select("user_id")
    );
    await assertWriteBlocked(
      "UPDATE em workspaces wsA",
      clientB
        .from("workspaces")
        .update({ name: "PWNED_WS" })
        .eq("id", wsAId)
        .select("id")
    );
    await assertWriteBlocked(
      "DELETE em workspaces wsA",
      clientB.from("workspaces").delete().eq("id", wsAId).select("id")
    );
    await assertWriteBlocked(
      "INSERT em communities de wsA",
      clientB
        .from("communities")
        .insert({
          workspace_id: wsAId,
          platform: "telegram",
          external_id: `evil_${nonce}`,
          name: "Evil Comm",
        })
        .select("id")
    );
    await assertWriteBlocked(
      "UPDATE em communities commA",
      clientB
        .from("communities")
        .update({ name: "PWNED_COMM" })
        .eq("id", commAId)
        .select("id")
    );
    await assertWriteBlocked(
      "DELETE em communities commA",
      clientB.from("communities").delete().eq("id", commAId).select("id")
    );
    await assertWriteBlocked(
      "INSERT em channels de commA",
      clientB
        .from("channels")
        .insert({
          community_id: commAId,
          external_id: `evil_ch_${nonce}`,
          name: "evil",
        })
        .select("id")
    );
    await assertWriteBlocked(
      "UPDATE em channels chanA",
      clientB
        .from("channels")
        .update({ name: "evil" })
        .eq("id", chanAId)
        .select("id")
    );
    await assertWriteBlocked(
      "DELETE em channels chanA",
      clientB.from("channels").delete().eq("id", chanAId).select("id")
    );
    await assertWriteBlocked(
      "INSERT em messages de commA",
      clientB
        .from("messages")
        .insert({
          community_id: commAId,
          channel_id: chanAId,
          external_message_id: `evil_m_${nonce}`,
          author_external_id: "evil",
          author_name: "Evil",
          content: "evil",
          direction: "inbound",
        })
        .select("id")
    );
    await assertWriteBlocked(
      "UPDATE em messages msgA",
      clientB
        .from("messages")
        .update({ content: "PWNED_MSG" })
        .eq("id", msgAId)
        .select("id")
    );
    await assertWriteBlocked(
      "DELETE em messages msgA",
      clientB.from("messages").delete().eq("id", msgAId).select("id")
    );
    await assertWriteBlocked(
      "INSERT em community_secrets de commA",
      clientB
        .from("community_secrets")
        .insert({
          community_id: commAId,
          encrypted_bot_token: "v1:evil.evil.evil",
          webhook_secret_hash: "evil",
        })
        .select("community_id")
    );
    await assertWriteBlocked(
      "UPDATE em community_secrets de commA",
      clientB
        .from("community_secrets")
        .update({ encrypted_bot_token: "PWNED" })
        .eq("community_id", commAId)
        .select("community_id")
    );
    await assertWriteBlocked(
      "INSERT em flows de wsA",
      clientB
        .from("flows")
        .insert({
          workspace_id: wsAId,
          nome: "Evil Flow",
          passos: [{ id: "f", tipo: "fim" }],
        })
        .select("id")
    );
    await assertWriteBlocked(
      "UPDATE em flows flowA",
      clientB
        .from("flows")
        .update({ nome: "PWNED_FLOW" })
        .eq("id", flowAId)
        .select("id")
    );
    await assertWriteBlocked(
      "DELETE em flows flowA",
      clientB.from("flows").delete().eq("id", flowAId).select("id")
    );
    await assertWriteBlocked(
      "INSERT em webhook_endpoints de wsA",
      clientB
        .from("webhook_endpoints")
        .insert({
          workspace_id: wsAId,
          url: "https://evil.example.com",
          encrypted_secret: "v1:evil.evil.evil",
          event_types: ["*"],
        })
        .select("id")
    );
    await assertWriteBlocked(
      "UPDATE em webhook_endpoints webhookA",
      clientB
        .from("webhook_endpoints")
        .update({ url: "https://evil.example.com" })
        .eq("id", webhookAId)
        .select("id")
    );
    await assertWriteBlocked(
      "DELETE em webhook_endpoints webhookA",
      clientB.from("webhook_endpoints").delete().eq("id", webhookAId).select("id")
    );
    await assertWriteBlocked(
      "INSERT em ai_connections de wsA",
      clientB
        .from("ai_connections")
        .insert({
          workspace_id: wsAId,
          provider: "openai",
          model: "gpt-4o-mini",
          encrypted_api_key: "v1:evil.evil.evil",
        })
        .select("id")
    );
    await assertWriteBlocked(
      "UPDATE em ai_connections aiConnA",
      clientB
        .from("ai_connections")
        .update({ model: "evil" })
        .eq("id", aiConnAId)
        .select("id")
    );
    await assertWriteBlocked(
      "DELETE em ai_connections aiConnA",
      clientB.from("ai_connections").delete().eq("id", aiConnAId).select("id")
    );

    // 8. Storage: leitura, upload, overwrite e delete bloqueados para User B
    for (const bucket of PRIVATE_BUCKETS) {
      const { data: listed } = await clientB.storage.from(bucket).list(wsAId);
      if (Array.isArray(listed) && listed.length > 0) {
        throw new Error(
          `[STORAGE VAZAMENTO] Usuário B listou objetos de Workspace A em ${bucket}!`
        );
      }
      const { data: downloaded } = await clientB.storage
        .from(bucket)
        .download(storagePath);
      if (downloaded) {
        throw new Error(
          `[STORAGE VAZAMENTO] Usuário B baixou objeto de Workspace A em ${bucket}!`
        );
      }
      const { error: uploadAsBErr } = await clientB.storage
        .from(bucket)
        .upload(`${wsAId}/${commAId}/evil-${nonce}.txt`, Buffer.from("evil"), {
          upsert: true,
        });
      if (!uploadAsBErr) {
        throw new Error(
          `[STORAGE VAZAMENTO ESCRITA] Usuário B gravou objeto na pasta do Workspace A em ${bucket}!`
        );
      }
      const { data: removedAsB, error: removeAsBErr } = await clientB.storage
        .from(bucket)
        .remove([storagePath]);
      if (!removeAsBErr && Array.isArray(removedAsB) && removedAsB.length > 0) {
        throw new Error(
          `[STORAGE VAZAMENTO DELETE] Usuário B apagou objeto do Workspace A em ${bucket}!`
        );
      }
    }

    // Verifica via service_role que os registros originais de Workspace A seguem intactos
    const [{ data: checkWsA }, { data: checkMsgA }, { data: checkFlowA }, { data: checkWhA }] =
      await Promise.all([
        admin.from("workspaces").select("name").eq("id", wsAId).single(),
        admin.from("messages").select("content").eq("id", msgAId).single(),
        admin.from("flows").select("nome").eq("id", flowAId).single(),
        admin.from("webhook_endpoints").select("url").eq("id", webhookAId).single(),
      ]);

    if (
      checkWsA?.name !== wsAName ||
      checkMsgA?.content !== msgContent ||
      checkFlowA?.nome !== flowName ||
      checkWhA?.url !== webhookUrl
    ) {
      throw new Error(
        "[INTEGRIDADE FALHOU] Dados do Workspace A foram adulterados durante tentativas do Usuário B!"
      );
    }

    for (const bucket of PRIVATE_BUCKETS) {
      const { data: intactObj, error: intactErr } = await admin.storage
        .from(bucket)
        .download(storagePath);
      if (intactErr || !intactObj) {
        throw new Error(
          `[INTEGRIDADE STORAGE FALHOU] Objeto do Workspace A sumiu ou foi corrompido em ${bucket}!`
        );
      }
    }

    // 9. Rotas /api/*: sem sessão = 401/403 e com sessão do Usuário B apontando IDs de A = 403/404 ou zero dados de A
    if (appBaseUrl) {
      const cleanBase = appBaseUrl.replace(/\/+$/, "");

      for (const ep of [
        `/api/flows/${flowAId}`,
        `/api/flows`,
        `/api/webhooks`,
        `/api/ai/settings`,
        `/api/people`,
        `/api/tickets`,
        `/api/media/${storagePath}`,
      ]) {
        const res = await fetch(`${cleanBase}${ep}`);
        if (res.status !== 401 && res.status !== 403) {
          throw new Error(
            `[API VAZAMENTO ANÔNIMO] ${ep} retornou status ${res.status} sem sessão.`
          );
        }
      }

      const cookieHeaderB = await buildSsrSessionCookieHeader(
        url,
        anonKey,
        authB.session,
        { painefy_workspace_id: wsAId }
      );

      for (const [method, ep] of [
        ["GET", `/api/flows/${flowAId}`],
        ["POST", `/api/webhooks/${webhookAId}/test`],
        ["DELETE", `/api/communities/${commAId}`],
        ["GET", `/api/media/${storagePath}`],
      ]) {
        const res = await fetch(`${cleanBase}${ep}`, {
          method,
          headers: { Cookie: cookieHeaderB },
          redirect: "manual",
        });
        if (res.status !== 403 && res.status !== 404) {
          throw new Error(
            `[API VAZAMENTO CROSS-WORKSPACE] ${method} ${ep} como Usuário B retornou status ${res.status} (esperado 403/404).`
          );
        }
      }

      // Mesmo com cookie painefy_workspace_id=wsAId, listagens só podem enxergar wsB (nunca IDs de wsA)
      for (const [ep, forbiddenIds] of [
        ["/api/flows", [flowAId, commAId]],
        ["/api/webhooks", [webhookAId]],
        ["/api/people", [wsAId]],
        ["/api/tickets", [commAId]],
      ]) {
        const res = await fetch(`${cleanBase}${ep}`, {
          headers: { Cookie: cookieHeaderB },
        });
        const bodyTxt = await res.text();
        for (const id of forbiddenIds) {
          if (bodyTxt.includes(id)) {
            throw new Error(
              `[API VAZAMENTO LISTAGEM] GET ${ep} como Usuário B retornou ID do Workspace A (${id})!`
            );
          }
        }
      }

      const aiRes = await fetch(`${cleanBase}/api/ai/settings`, {
        headers: { Cookie: cookieHeaderB },
      });
      if (aiRes.ok) {
        const aiTxt = await aiRes.text();
        if (aiTxt.includes(wsAId) || aiTxt.includes(aiConnAId)) {
          throw new Error(
            "[API VAZAMENTO AI] GET /api/ai/settings como Usuário B expôs conexão de IA do Workspace A!"
          );
        }
      }

      console.log(
        "[RLS Live API] OK — Usuário B bloqueado (403/404) ao acessar IDs/mídias de Workspace A."
      );
    }

    console.log(
      "[RLS Live Cross-Tenant] OK — Controle positivo (A), bloqueio leitura/escrita (B), integridade e Storage validados."
    );
  } finally {
    if (storagePath) {
      for (const bucket of PRIVATE_BUCKETS) {
        await admin.storage
          .from(bucket)
          .remove([storagePath])
          .catch(() => {});
      }
    }
    if (wsAId) {
      await admin.from("workspaces").delete().eq("id", wsAId);
    }
    if (wsBId) {
      await admin.from("workspaces").delete().eq("id", wsBId);
    }
    if (userAId) {
      await admin.auth.admin.deleteUser(userAId).catch(() => {});
    }
    if (userBId) {
      await admin.auth.admin.deleteUser(userBId).catch(() => {});
    }
  }
}

const staticOnly = process.argv.includes("--static-only");
const tables = auditMigrationsRls();

if (staticOnly) {
  console.log("[RLS] Modo --static-only concluído (checagem ao vivo não solicitada).");
} else {
  const url = (
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ""
  ).replace(/\/+$/, "");
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || "";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  const appBaseUrl = process.env.APP_BASE_URL?.trim() || "";

  const missing = [];
  if (!url) missing.push("NEXT_PUBLIC_SUPABASE_URL (ou SUPABASE_URL)");
  if (!anonKey) missing.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  if (!serviceKey) missing.push("SUPABASE_SERVICE_ROLE_KEY");

  if (missing.length > 0) {
    console.error(
      `[RLS ERRO] Checagem ao vivo falhou porque faltam variáveis de ambiente de um projeto Supabase de DESENVOLVIMENTO: ${missing.join(
        ", "
      )}. Para rodar apenas a auditoria SQL local, passe --static-only (npm run test:rls:static).`
    );
    process.exit(1);
  }

  try {
    assertNotProductionTarget(url);
    await auditLiveAnonIsolation(url, anonKey, tables);
    await runLiveCrossWorkspaceTest(url, anonKey, serviceKey, appBaseUrl);
  } catch (err) {
    console.error(
      `[RLS ERRO] ${err instanceof Error ? err.message : String(err)}`
    );
    process.exit(1);
  }
}
