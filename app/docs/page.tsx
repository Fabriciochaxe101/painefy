import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, ExternalLink, HelpCircle } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { HelpCenterWidget } from "@/components/help/HelpCenterWidget";

export const metadata: Metadata = {
  title: `Central de Ajuda e API Docs | ${BRAND.name}`,
  description: `Guias passo a passo de Discord, Telegram, automações e documentação da API v1 do ${BRAND.name}.`,
};

const GUIDES = [
  {
    title: "1. Como conectar o Discord",
    steps: [
      "Acesse Painel → Comunidades e clique em Adicionar comunidade → Discord.",
      "Use o botão Convidar bot oficial para abrir a tela OAuth2 do Discord e selecione seu servidor.",
      "Mantenha as permissões solicitadas marcadas (ou ative dentro do Discord em Configurações do Servidor → Cargos → cargo do bot): Ver canais, Gerenciar canais, Gerenciar cargos, Gerenciar servidor, Criar convite, Expulsar, aprovar e rejeitar membros, Banir membros, Membros de castigo, Enviar mensagens e criar postagens, Inserir links, Gerenciar mensagens e Ver histórico de mensagens.",
      "Use o guia visual em Painel → Comunidades → Permissões & Segurança para conferir quais chaves do Discord já estão ativas e subir o cargo do bot na hierarquia.",
      "No Discord Developer Portal, garanta que Message Content Intent e Server Members Intent estão ativados no bot.",
    ],
  },
  {
    title: "2. Como conectar o Telegram",
    steps: [
      "Abra o @BotFather no Telegram, envie /newbot e copie o token gerado.",
      "Ainda no @BotFather, envie /setprivacy, escolha o bot e selecione Disable para ler mensagens de grupos.",
      "No Painefy, cole o token em Adicionar comunidade → Telegram (o webhook seguro é registrado automaticamente).",
      "Adicione o bot no seu grupo/supergrupo, envie 1 mensagem de teste e promova-o a administrador com direitos de Alterar dados do grupo, Apagar mensagens, Banir usuários, Convidar usuários por link, Fixar mensagens e Gerenciar tópicos (use o guia visual em Comunidades → Permissões & Segurança para conferir em tempo real).",
    ],
  },
  {
    title: "3. Cargos, Automações & Tickets",
    steps: [
      "Discord: caso use ações de atribuir/remover cargo em Automações ou Hooks de Entrada, deixe o cargo do bot ACIMA desses cargos em Configurações do Servidor → Cargos.",
      "Telegram: mantenha o bot como administrador com permissões de apagar mensagens e restringir membros para aplicar anti-link, anti-spam e captcha de entrada.",
      "Use o Inbox unificado, Comandos e Tickets para centralizar o atendimento da sua comunidade.",
    ],
  },
  {
    title: "4. Montador IA & MCP Externo",
    steps: [
      "Acesse Painel → Montador IA (/painel/servidor) para gerar estruturas Discord e Telegram com IA do painel, modelos por nicho ou JSON colado.",
      "Para usar Claude Desktop, Cursor ou outra IA externa via MCP (/api/mcp), gere uma chave API em Desenvolvedores com o escopo serverbuilder:write.",
      "A IA externa pode ler a estrutura via inspect_server_structure e propor um plano via propose_blueprint.",
      "Por segurança, nenhum plano aplica alterações direto: ele aparece no painel para simulação e aprovação humana explícita.",
    ],
  },
];

const TROUBLESHOOTING = [
  {
    q: "Bot aparece como Connecting, Offline ou Fora do ar",
    a: "O status 'connecting' ou 'offline' no Discord reflete o worker Gateway em tempo real (/worker e /status). Mesmo em 'connecting', ações via API REST (enviar mensagens no Inbox, inspect_server_structure e aplicar blueprints aprovados) funcionam se as permissões do bot estiverem corretas. No Telegram, clique em Verificar de novo em Comunidades para revalidar getWebhookInfo.",
  },
  {
    q: "Mudanças de canais ou configurações do servidor falham no Montador IA / MCP",
    a: "Além de Enviar mensagens e Gerenciar cargos, criar/editar categorias e canais exige a permissão 'Gerenciar canais' (MANAGE_CHANNELS) e ajustes gerais exigem 'Gerenciar servidor' (MANAGE_GUILD). Ative-as em Configurações do Servidor → Cargos no Discord (ou reconvide o bot pelo Painefy). Veja todos os detalhes em /docs/ia#permissoes.",
  },
  {
    q: "Bot não lê mensagens no grupo do Telegram",
    a: "No @BotFather envie /setprivacy e selecione Disable. Atenção: após alterar o Privacy Mode, o Telegram exige remover o bot do grupo e adicioná-lo novamente para aplicar a mudança.",
  },
  {
    q: "Mensagens apagadas no aplicativo Telegram continuam aparecendo no Inbox?",
    a: "A Bot API do Telegram não notifica webhooks quando usuários apagam mensagens no app. Quando a exclusão é executada pelo próprio Painefy, a remoção reflete na hora.",
  },
  {
    q: "O bot não consegue atribuir ou remover um cargo no Discord",
    a: "Verifique em Comunidades se há o aviso de Hierarquia de Cargos: no Discord, arraste o cargo do bot acima do cargo configurado nas automações ou hooks.",
  },
];

const ENDPOINTS = [
  { method: "GET", path: "/api/v1/communities", scope: "messages:read", desc: "Lista comunidades conectadas do workspace." },
  { method: "GET", path: "/api/v1/channels", scope: "messages:read", desc: "Lista canais (filtro opcional ?community_id=)." },
  { method: "GET", path: "/api/v1/messages", scope: "messages:read", desc: "Mensagens paginadas por ?channel_id=&cursor=." },
  { method: "POST", path: "/api/v1/messages", scope: "messages:write", desc: "Envia resposta para um canal via fila outbox." },
  { method: "GET", path: "/api/v1/members", scope: "members:read", desc: "Lista membros com busca (?q=) e cursor." },
  { method: "GET", path: "/api/v1/members/:id", scope: "members:read", desc: "Perfil unificado e histórico recente do membro." },
  { method: "POST", path: "/api/v1/members/:id/moderate", scope: "members:moderate", desc: "Aplica mute, kick, ban ou unban com motivo." },
  { method: "GET/POST", path: "/api/v1/commands", scope: "commands:write", desc: "Lista e cria comandos automáticos." },
  { method: "PATCH/DELETE", path: "/api/v1/commands/:id", scope: "commands:write", desc: "Edita ou remove comando existente." },
  { method: "GET", path: "/api/v1/stats/overview?range=7d|30d", scope: "stats:read", desc: "Mensagens, membros ativos, entradas/saídas e rankings." },
  { method: "GET", path: "/api/v1/events", scope: "events:read", desc: "Feed de eventos do workspace com cursor." },
  { method: "GET", path: "/api/v1/server-builder/schema", scope: "messages:read", desc: "JSON Schema Blueprint v1, presets de permissões e limites." },
  { method: "GET", path: "/api/v1/server-builder/communities/:id/structure", scope: "messages:read", desc: "Estrutura atual sanitizada (cargos/canais/tópicos) sem mensagens." },
  { method: "GET/POST", path: "/api/v1/server-builder/blueprints", scope: "serverbuilder:write", desc: "Lista ou propõe Blueprint v1 (sempre exige aprovação humana)." },
  { method: "GET", path: "/api/v1/server-builder/blueprints/:id", scope: "messages:read", desc: "Status de aprovação e progresso da execução do Blueprint." },
  { method: "GET", path: "/api/v1/flows/schema", scope: "messages:read", desc: "JSON Schema oficial, subtipos de pergunta e ações permitidas em Fluxos." },
  { method: "GET/POST", path: "/api/v1/flows", scope: "flows:write", desc: "Lista fluxos ou propõe novo rascunho para aprovação humana em /painel/aprovacoes." },
];

export default function ApiDocsPage() {
  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <h1 className="heading-page text-text-primary">
            Central de Ajuda &amp; API · {BRAND.name}
          </h1>
          <p className="text-base text-text-secondary">
            Guias de configuração para Discord, Telegram e automações, além da referência da API v1.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link href="/docs/ia">
            <Button variant="secondary" size="sm">
              Guia de IA &amp; MCP
            </Button>
          </Link>
          <Link href="/docs/fluxos">
            <Button variant="secondary" size="sm">
              Contrato Fluxos HTTP
            </Button>
          </Link>
          <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">
            <Button
              variant="outline"
              size="sm"
              leftIcon={<BookOpen className="h-4 w-4" />}
              rightIcon={<ExternalLink className="h-4 w-4" />}
            >
              OpenAPI JSON
            </Button>
          </a>
        </div>
      </div>

      {/* Central de Ajuda Interativa com busca, demonstrações e tours */}
      <HelpCenterWidget />

      {/* Guias práticos */}
      <section id="guias" className="scroll-mt-24 grid gap-6 md:grid-cols-2">
        {GUIDES.map((g) => (
          <Card key={g.title} padding="lg" className="space-y-3 rounded-3xl">
            <h2 className="text-base font-semibold text-text-primary">
              {g.title}
            </h2>
            <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-text-secondary">
              {g.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </Card>
        ))}
      </section>

      {/* FAQ de solução de problemas */}
      <Card id="faq" padding="lg" className="scroll-mt-24 space-y-4 rounded-3xl">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-5 w-5 text-accent" />
          <h2 className="heading-section text-text-primary">
            FAQ de problemas comuns
          </h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {TROUBLESHOOTING.map((item) => (
            <div
              key={item.q}
              className="rounded-2xl border border-border-default bg-surface p-4 text-xs"
            >
              <p className="font-semibold text-text-primary">{item.q}</p>
              <p className="mt-1.5 leading-relaxed text-text-secondary">
                {item.a}
              </p>
            </div>
          ))}
        </div>
      </Card>

      {/* Documentação da API */}
      <Card id="curl" padding="lg" className="scroll-mt-24 space-y-4">
        <h2 className="heading-section text-text-primary">
          Autenticação e exemplos curl (API v1)
        </h2>
        <pre className="overflow-x-auto rounded-2xl border border-border-default bg-surface p-4 font-mono text-xs text-text-primary">
{`# Listar métricas dos últimos 7 dias
curl -H "Authorization: Bearer pk_live_SUA_CHAVE" \\
  "https://seu-painel.vercel.app/api/v1/stats/overview?range=7d"

# Enviar mensagem em um canal
curl -X POST "https://seu-painel.vercel.app/api/v1/messages" \\
  -H "Authorization: Bearer pk_live_SUA_CHAVE" \\
  -H "Content-Type: application/json" \\
  -d '{"community_id":"<UUID>","channel_id":"<UUID>","content":"Salve galera!"}'`}
        </pre>
      </Card>

      <Card id="endpoints" padding="none" className="scroll-mt-24 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="h-[52px] border-b border-border-default bg-surface text-xs font-medium uppercase tracking-wider text-text-secondary">
                <th className="px-6">Método</th>
                <th className="px-6">Endpoint</th>
                <th className="px-6">Escopo</th>
                <th className="px-6">Descrição</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {ENDPOINTS.map((ep) => (
                <tr key={ep.path} className="h-[60px]">
                  <td className="px-6 py-3 font-mono text-xs font-semibold text-accent">
                    {ep.method}
                  </td>
                  <td className="px-6 py-3 font-mono text-xs text-text-primary">
                    {ep.path}
                  </td>
                  <td className="px-6 py-3">
                    <Badge variant="neutral">{ep.scope}</Badge>
                  </td>
                  <td className="px-6 py-3 text-sm text-text-secondary">
                    {ep.desc}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
