import { NextResponse } from "next/server";
import { APP_CONFIG } from "@/lib/config";

export async function GET(request: Request) {
  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") ||
    new URL(request.url).origin;

  const spec = {
    openapi: "3.1.0",
    info: {
      title: `${APP_CONFIG.name} API v1`,
      version: "1.0.0",
      description:
        "API pública do Painefy para gestão de comunidades (Discord e Telegram). Autentique usando Authorization: Bearer pk_live_...",
    },
    servers: [{ url: `${origin}/api/v1` }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "pk_live_...",
        },
      },
    },
    security: [{ BearerAuth: [] }],
    paths: {
      "/communities": {
        get: {
          summary: "Listar comunidades conectadas",
          responses: { "200": { description: "Lista de comunidades" } },
        },
      },
      "/channels": {
        get: {
          summary: "Listar canais",
          parameters: [
            { name: "community_id", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Lista de canais" } },
        },
      },
      "/messages": {
        get: {
          summary: "Listar mensagens com cursor",
          parameters: [
            { name: "channel_id", in: "query", schema: { type: "string" } },
            { name: "cursor", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer" } },
          ],
          responses: { "200": { description: "Mensagens paginadas" } },
        },
        post: {
          summary: "Enviar mensagem via outbox",
          responses: { "201": { description: "Enviada" }, "202": { description: "Enfileirada" } },
        },
      },
      "/members": {
        get: {
          summary: "Listar membros",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "cursor", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Membros paginados" } },
        },
      },
      "/members/{id}": {
        get: {
          summary: "Detalhes e mensagens recentes do membro",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "Dados do membro" } },
        },
      },
      "/members/{id}/moderate": {
        post: {
          summary: "Moderar membro (mute, kick, ban, unban)",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "Ação executada" }, "202": { description: "Enfileirada" } },
        },
      },
      "/commands": {
        get: { summary: "Listar comandos", responses: { "200": { description: "Comandos" } } },
        post: { summary: "Criar comando", responses: { "201": { description: "Criado" } } },
      },
      "/commands/{id}": {
        patch: { summary: "Atualizar comando", responses: { "200": { description: "Atualizado" } } },
        delete: { summary: "Excluir comando", responses: { "200": { description: "Removido" } } },
      },
      "/stats/overview": {
        get: {
          summary: "Métricas consolidadas (7d ou 30d)",
          parameters: [
            { name: "range", in: "query", schema: { type: "string", enum: ["7d", "30d"] } },
          ],
          responses: { "200": { description: "Resumo de métricas" } },
        },
      },
      "/events": {
        get: {
          summary: "Listar eventos do workspace",
          parameters: [
            { name: "type", in: "query", schema: { type: "string" } },
            { name: "cursor", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Eventos paginados" } },
        },
      },
      "/server-builder/schema": {
        get: {
          summary: "JSON Schema Blueprint v1, presets e limites",
          responses: { "200": { description: "Schema e predefinições" } },
        },
      },
      "/server-builder/communities/{id}/structure": {
        get: {
          summary: "Estrutura atual sanitizada (cargos, canais/tópicos) sem mensagens",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "Snapshot da comunidade" } },
        },
      },
      "/server-builder/blueprints": {
        get: {
          summary: "Listar planos propostos/salvos no Montador IA",
          responses: { "200": { description: "Lista de planos" } },
        },
        post: {
          summary: "Validar, simular ou propor Blueprint v1 para aprovação humana",
          responses: {
            "200": { description: "Resultado da simulação (simulate_only=true)" },
            "202": { description: "Proposto e aguardando aprovação humana" },
          },
        },
      },
      "/server-builder/blueprints/{id}": {
        get: {
          summary: "Consultar status de aprovação e progresso de aplicação",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "Blueprint e execuções" } },
        },
      },
      "/flows/schema": {
        get: {
          summary: "JSON Schema de Fluxos de Conversa, ações e subtipos permitidos",
          responses: { "200": { description: "Schema de Fluxos" } },
        },
      },
      "/flows": {
        get: {
          summary: "Listar fluxos do workspace",
          responses: { "200": { description: "Lista de fluxos" } },
        },
        post: {
          summary: "Propor novo fluxo em rascunho e enviar ativação para aprovação humana",
          responses: { "202": { description: "Rascunho criado e aguardando aprovação" } },
        },
      },
    },
  };

  return NextResponse.json(spec);
}
