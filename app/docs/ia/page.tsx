import type { Metadata } from "next";
import Link from "next/link";
import { Bot, Cpu, KeyRound, ShieldCheck } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";

export const metadata: Metadata = {
  title: `Guia de Conexão de IA, MCP e API | ${BRAND.name}`,
  description:
    "Como conectar sua própria chave de IA (Anthropic, OpenAI ou Gemini), usar o servidor MCP e integrar pela API v1 com aprovação humana obrigatória.",
};

export default function AiDocsPage() {
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="primary">IA, MCP &amp; API v1</Badge>
          <Badge variant="success">Aprovação humana obrigatória</Badge>
        </div>
        <h1 className="heading-page text-text-primary">
          Conectar IAs ao {BRAND.name}
        </h1>
        <p className="text-sm text-text-secondary sm:text-base">
          Três formas de trabalhar com inteligência artificial mantendo governança, RBAC e trilha de auditoria completas.
        </p>
      </div>

      {/* 3 Formas */}
      <div id="formas" className="scroll-mt-24 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="space-y-2 p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent-soft-text">
            <Bot className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-text-primary">
            1. Chave própria de IA
          </h2>
              <p className="text-xs leading-relaxed text-text-secondary">
                Em{" "}
                <strong className="text-text-primary">
                  Configurações → IA
                </strong>
                , cadastre sua própria chave da{" "}
                <strong className="text-text-primary">
                  Anthropic, OpenAI ou Google Gemini
                </strong>{" "}
                (você paga direto ao provedor). Ela fica cifrada em AES-256-GCM e alimenta resumos, sugestões, FAQ, tradução, Montador e Fluxos com limite mensal de segurança.
              </p>
        </Card>

        <Card className="space-y-2 p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent-soft-text">
            <KeyRound className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-text-primary">
            2. Chave de API e MCP
          </h2>
          <p className="text-xs leading-relaxed text-text-secondary">
            Disponível nos planos Criador e Pro. Gere uma chave{" "}
            <code className="text-text-primary">pk_live_...</code> com escopos específicos para conectar agentes ao endpoint{" "}
            <code className="text-text-primary">/api/mcp</code> ou à API REST{" "}
            <code className="text-text-primary">/api/v1/*</code>.
          </p>
        </Card>

        <Card className="space-y-2 p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent-soft-text">
            <Cpu className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-text-primary">
            3. Colar plano JSON
          </h2>
          <p className="text-xs leading-relaxed text-text-secondary">
            No Montador de Servidor e no editor de Fluxos, copie o prompt universal, gere o JSON na IA de sua preferência e cole no painel para validação imediata e simulação antes de aplicar.
          </p>
        </Card>
      </div>

      {/* Configuração MCP */}
      <Card id="mcp" className="scroll-mt-24 space-y-4 p-6">
        <h2 className="text-lg font-semibold text-text-primary">
          Configuração do servidor MCP (/api/mcp)
        </h2>
        <p className="text-sm text-text-secondary">
          Use sua chave de API (<code className="text-text-primary">pk_live_...</code>) no cabeçalho{" "}
          <code className="text-text-primary">Authorization: Bearer ...</code> ao adicionar o servidor HTTP Streamable em clientes compatíveis com MCP:
        </p>
        <pre className="overflow-x-auto rounded-xl bg-surface p-4 text-xs text-text-primary">
{`{
  "mcpServers": {
    "painefy": {
      "url": "https://SEU_DOMINIO/api/mcp",
      "headers": {
        "Authorization": "Bearer pk_live_SUA_CHAVE_AQUI"
      }
    }
  }
}`}
        </pre>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border-default bg-surface p-3.5 text-xs">
            <p className="font-semibold text-text-primary">
              Ferramentas do Montador (Blueprint v1)
            </p>
            <ul className="mt-2 space-y-1 text-text-secondary">
              <li><code>get_server_builder_schema</code></li>
              <li><code>get_community_structure</code> (somente cargos e canais)</li>
              <li><code>propose_server_blueprint</code> (escopo <code>serverbuilder:write</code>)</li>
              <li><code>get_blueprint_status</code></li>
            </ul>
          </div>
          <div className="rounded-xl border border-border-default bg-surface p-3.5 text-xs">
            <p className="font-semibold text-text-primary">
              Ferramentas de Fluxos de Conversa
            </p>
            <ul className="mt-2 space-y-1 text-text-secondary">
              <li><code>get_flow_schema</code></li>
              <li><code>list_flows</code></li>
              <li><code>propose_flow</code> (escopo <code>flows:write</code>)</li>
              <li>Sem leitura de mensagens privadas de sessão</li>
            </ul>
          </div>
        </div>
      </Card>

      {/* Aprovação Humana */}
      <Card id="aprovacao" className="scroll-mt-24 space-y-3 border-accent/20 bg-primary p-6">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-text-primary">
          <ShieldCheck className="h-5 w-5 text-accent" />
          Segurança: IA propõe, humano aprova
        </h2>
        <p className="text-sm leading-relaxed text-text-secondary">
          Nenhuma chamada de IA externa altera seu servidor ou ativa fluxos diretamente. Toda proposta feita via{" "}
          <code className="text-text-primary">propose_server_blueprint</code>,{" "}
          <code className="text-text-primary">propose_flow</code> ou{" "}
          <code className="text-text-primary">POST /api/v1/flows</code> fica salva em rascunho e cria um item pendente em{" "}
          <strong className="text-text-primary">/painel/aprovacoes</strong>, exigindo aprovação de um administrador com auditoria registrada.
        </p>
        <div className="flex flex-wrap gap-3 pt-2 text-xs">
          <Link href="/docs/fluxos" className="font-medium text-accent hover:underline">
            Ver documentação de Fluxos HTTP →
          </Link>
          <Link href="/api/v1/openapi.json" className="font-medium text-accent hover:underline">
            Ver OpenAPI 3.1 (JSON) →
          </Link>
        </div>
      </Card>
    </div>
  );
}
