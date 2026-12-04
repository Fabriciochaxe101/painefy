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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border border-border-default bg-surface p-3.5 text-xs">
            <p className="font-semibold text-text-primary">
              Leitura, Mensagens &amp; Moderação
            </p>
            <ul className="mt-2 space-y-1 text-text-secondary">
              <li><code>list_communities</code> e <code>list_channels</code></li>
              <li><code>get_messages</code> e <code>search_messages</code></li>
              <li><code>list_members</code>, <code>get_member_profile</code> e <code>get_events</code></li>
              <li><code>get_workspace_stats</code> e <code>get_summary</code></li>
              <li><code>get_platform_requirements</code> (permissões e status)</li>
              <li><code>send_message</code>, <code>delete_message</code>, <code>mute_member</code>, <code>kick_member</code>, <code>ban_member</code>, <code>unban_member</code></li>
              <li><code>list_commands</code>, <code>get_command_schema</code>, <code>upsert_command</code> (<code>!comando</code> ou <code>/comando</code> rico com embed/botões/cooldown) e <code>sync_commands</code></li>
            </ul>
            <p className="mt-2 text-[11px] text-text-secondary">
              Comandos iniciados com <code>/</code> são registrados automaticamente no menu <code>/</code> do Telegram (<code>setMyCommands</code>) e como Slash Commands na guild do Discord, retornando confirmação em <code>native_slash_sync</code>.
            </p>
          </div>
          <div className="rounded-xl border border-border-default bg-surface p-3.5 text-xs">
            <p className="font-semibold text-text-primary">
              Montador de Servidor (Blueprint v1)
            </p>
            <ul className="mt-2 space-y-1 text-text-secondary">
              <li><code>inspect_server_structure</code> (estrutura + diagnóstico de permissões)</li>
              <li><code>get_blueprint_schema</code> (schema JSON, presets e limites)</li>
              <li><code>simulate_blueprint</code> (simula diff sem aplicar)</li>
              <li><code>propose_blueprint</code> (escopo <code>serverbuilder:write</code>)</li>
              <li><code>get_blueprint_status</code></li>
            </ul>
          </div>
          <div className="rounded-xl border border-border-default bg-surface p-3.5 text-xs">
            <p className="font-semibold text-text-primary">
              Fluxos de Conversa
            </p>
            <ul className="mt-2 space-y-1 text-text-secondary">
              <li><code>get_flow_schema</code> (esquema completo + <code>condicao</code>, <code>multi_escolha</code>, <code>url</code> e colunas)</li>
              <li><code>simulate_flow</code> (simulação dry-run de caminhos e variáveis)</li>
              <li><code>list_flows</code>, <code>propose_flow</code> (escopo <code>flows:write</code>)</li>
              <li><code>get_flow_diagnostics</code> e <code>manage_flow</code> (pausar, atualizar rascunho ou propor ativação/versão)</li>
              <li>Zero acesso a dados pessoais (PII) de sessões</li>
            </ul>
          </div>
        </div>
      </Card>

      {/* Permissões & Status dos Bots */}
      <Card id="permissoes" className="scroll-mt-24 space-y-5 p-6">
        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold text-text-primary">
            Permissões necessárias nos bots e significado de status
          </h2>
          <p className="text-sm text-text-secondary">
            Os nomes abaixo são exatamente os mesmos que aparecem dentro do aplicativo do Discord (em{" "}
            <strong className="text-text-primary">
              Configurações do Servidor → Cargos → cargo do bot → Permissões
            </strong>
            ). No Painefy, você também tem um{" "}
            <strong className="text-text-primary">espelho visual em tempo real</strong> em{" "}
            <code className="text-text-primary">Comunidades → Permissões &amp; Segurança</code>{" "}
            mostrando quais chaves já estão ativas e quais faltam.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-3 rounded-xl border border-border-default bg-surface p-4 text-xs">
            <p className="text-sm font-semibold text-text-primary">
              Permissões gerais do servidor
            </p>
            <ul className="space-y-1.5 text-text-secondary">
              <li>
                <strong className="text-text-primary">Ver canais</strong> (<code>1024</code>): visualizar canais e monitorar eventos.
              </li>
              <li>
                <strong className="text-text-primary">Gerenciar canais</strong> (<code>16</code>): criar, editar ou excluir categorias e canais no Montador IA / MCP e Tickets.
              </li>
              <li>
                <strong className="text-text-primary">Gerenciar cargos</strong> (<code>268435456</code>): criar cargos, definir permissões por canal e aplicar automações/hooks.
              </li>
              <li>
                <strong className="text-text-primary">Ver o registro de auditoria</strong> (<code>128</code>): opcional para consultar eventos de auditoria do Discord.
              </li>
              <li>
                <strong className="text-text-primary">Gerenciar servidor</strong> (<code>32</code>): alterar nível de verificação e canal do sistema em blueprints.
              </li>
              <li>
                <strong className="text-text-primary">Hierarquia:</strong> arraste o cargo do bot <strong>acima</strong> dos cargos que ele vai gerenciar.
              </li>
            </ul>
          </div>

          <div className="space-y-3 rounded-xl border border-border-default bg-surface p-4 text-xs">
            <p className="text-sm font-semibold text-text-primary">
              Permissões da assinatura
            </p>
            <ul className="space-y-1.5 text-text-secondary">
              <li>
                <strong className="text-text-primary">Criar convite</strong> (<code>1</code>): verificação de saúde do bot.
              </li>
              <li>
                <strong className="text-text-primary">Expulsar, aprovar e rejeitar membros</strong> (<code>2</code>): ação de expulsar no Inbox, Automações e MCP.
              </li>
              <li>
                <strong className="text-text-primary">Banir membros</strong> (<code>4</code>): banir e desbanir membros.
              </li>
              <li>
                <strong className="text-text-primary">Membros de castigo</strong> (<code>1099511627776</code>): aplicar castigo (timeout temporário).
              </li>
            </ul>
          </div>

          <div className="space-y-3 rounded-xl border border-border-default bg-surface p-4 text-xs">
            <p className="text-sm font-semibold text-text-primary">
              Permissões de canal de texto
            </p>
            <ul className="space-y-1.5 text-text-secondary">
              <li>
                <strong className="text-text-primary">Enviar mensagens e criar postagens</strong> (<code>2048</code>): responder no Inbox, comandos, fluxos e regras.
              </li>
              <li>
                <strong className="text-text-primary">Enviar mensagens em tópicos e postagens</strong> (<code>274877906944</code>): responder em tópicos e canais de fórum.
              </li>
              <li>
                <strong className="text-text-primary">Inserir links</strong> (<code>16384</code>): exibir embeds e cartões formatados.
              </li>
              <li>
                <strong className="text-text-primary">Gerenciar mensagens</strong> (<code>8192</code>): apagar mensagens no Inbox, anti-spam e MCP.
              </li>
              <li>
                <strong className="text-text-primary">Ver histórico de mensagens</strong> (<code>65536</code>): sincronizar histórico e contexto para a IA.
              </li>
            </ul>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2 rounded-xl border border-border-default bg-surface p-4 text-xs">
            <p className="text-sm font-semibold text-text-primary">
              O que significa <code>bot_status</code> (ex.: <code>connecting</code>)?
            </p>
            <ul className="space-y-1.5 text-text-secondary">
              <li>
                <strong className="text-text-primary">online:</strong> worker conectado em tempo real no Gateway/Webhook.
              </li>
              <li>
                <strong className="text-text-primary">connecting:</strong> conexão Gateway em tempo real aguardando worker ou reconectando. Operações via API REST (enviar mensagens no Inbox, <code>inspect_server_structure</code>, simulação e execução de blueprints após aprovação) continuam funcionando normalmente se as permissões acima estiverem ativas.
              </li>
              <li>
                <strong className="text-text-primary">offline / error:</strong> worker parado ou token/webhook inválido — confira <code>/status</code> e <code>/painel/comunidades</code>.
              </li>
            </ul>
          </div>

          <div className="space-y-2 rounded-xl border border-border-default bg-surface p-4 text-xs">
            <p className="text-sm font-semibold text-text-primary">
              Telegram · @BotFather, Administrador &amp; Tópicos (Fórum)
            </p>
            <ul className="space-y-1.5 text-text-secondary">
              <li>
                <strong className="text-text-primary">No @BotFather:</strong> envie <code>/setprivacy</code> → <code>Disable</code> para ler mensagens comuns do grupo (readicione o bot se já estiver no grupo).
              </li>
              <li>
                <strong className="text-text-primary">No Grupo (Editar → Administradores → @bot):</strong> ative <em>Alterar dados do grupo</em>, <em>Apagar mensagens</em>, <em>Banir usuários</em>, <em>Convidar usuários por link</em>, <em>Fixar mensagens</em> e <em>Gerenciar tópicos</em>.
              </li>
              <li>
                <strong className="text-text-primary">Tópicos &amp; Guia Visual:</strong> para criar/organizar tópicos via Painefy/MCP, ligue <em>Editar → Tópicos</em> no grupo do Telegram. Confira o espelho visual ao vivo em <code>Comunidades → Permissões &amp; Segurança</code>.
              </li>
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
