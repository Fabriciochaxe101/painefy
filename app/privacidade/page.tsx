import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import { ROUTES } from "@/lib/routes";
import {
  LegalDocumentLayout,
  type LegalSection,
} from "@/components/legal/LegalDocumentLayout";

export const metadata: Metadata = {
  title: `Política de Privacidade | ${BRAND.name}`,
  description: `Política de Privacidade e conformidade LGPD da plataforma ${BRAND.name}.`,
};

const CONTROLLER_DETAILS = [
  LEGAL_CONFIG.cnpj ? `CNPJ ${LEGAL_CONFIG.cnpj}` : null,
  LEGAL_CONFIG.address ? `endereço ${LEGAL_CONFIG.address}` : null,
]
  .filter(Boolean)
  .join(", ");

const SECTIONS: LegalSection[] = [
  {
    id: "papeis",
    title: "1. Quem somos e papéis na LGPD (Controlador vs. Operador)",
    content: (
      <p>
        A {LEGAL_CONFIG.companyName} (
        {CONTROLLER_DETAILS || LEGAL_CONFIG.dpoEmail}) atua como{" "}
        <strong>Controladora</strong> dos dados cadastrais e de cobrança dos
        usuários titulares de conta no {BRAND.name}, e como{" "}
        <strong>Operadora</strong> dos dados dos membros das comunidades
        conectadas pelo cliente (que permanece como Controlador da sua
        comunidade).
      </p>
    ),
  },
  {
    id: "dados-coletados",
    title: "2. Quais dados coletamos",
    content: (
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          <strong>Dados de conta e uso:</strong> nome, e-mail, provedor de
          autenticação (E-mail, Discord OAuth2 ou Telegram Login Widget), IP,
          user-agent e registros de aceite e auditoria.
        </li>
        <li>
          <strong>Dados de cobrança:</strong> razão social/nome, CPF/CNPJ e
          histórico de faturas (processados junto a provedores de pagamento).
        </li>
        <li>
          <strong>Dados de membros das comunidades:</strong> ID externo na
          plataforma, nome/@usuário, avatar, conteúdo e anexos de mensagens
          enviadas nos canais integrados, bem como datas de entrada e saída.
        </li>
      </ul>
    ),
  },
  {
    id: "finalidades-bases",
    title: "3. Finalidades e bases legais",
    content: (
      <p>
        Tratamos dados para execução de contrato (art. 7º, V da LGPD),
        cumprimento de obrigação legal/regulatória (art. 7º, II), proteção ao
        crédito e prevenção a fraudes, e legítimo interesse ou instruções do
        Controlador da comunidade para atendimento, moderação anti-spam e
        automação e registro de eventos da comunidade.
      </p>
    ),
  },
  {
    id: "compartilhamento",
    title: "4. Compartilhamento, IA do Cliente e transferência internacional",
    content: (
      <div className="space-y-3">
        <p>
          Compartilhamos apenas o estritamente necessário com provedores
          essenciais de infraestrutura (hospedagem Vercel e Railway/Fly.io, e banco de
          dados, autenticação e Storage Supabase), processador de cobrança SaaS do
          painel (Asaas), serviço de e-mail transacional (Resend) e monitoramento
          opcional de erros técnicos (Sentry, com remoção prévia de tokens,
          e-mails e conteúdo de mensagens). O tráfego de comunidades conectadas
          ocorre diretamente com Discord e Telegram conforme instrução do
          administrador. Alguns fornecedores operam fora do Brasil com cláusulas
          padrão e padrões equivalentes de segurança (transferência internacional
          conforme art. 33 da LGPD).
        </p>
        <p>
          <strong>Recursos de Inteligência Artificial (chave própria do Cliente):</strong>{" "}
          a plataforma não utiliza IA própria nem envia conteúdos a provedores de IA por conta própria. Quando o administrador conecta sua própria chave de API e escolhe um provedor (Anthropic, OpenAI ou Google Gemini) além de habilitar os recursos no workspace e na comunidade, o conteúdo selecionado é enviado diretamente ao provedor configurado com a credencial do Cliente. O Cliente atua como Controlador, sendo integralmente responsável por essa escolha de provedor e por informar os membros de sua comunidade.
        </p>
      </div>
    ),
  },
  {
    id: "retencao",
    title: "5. Retenção e exclusão automática",
    content: (
      <p>
        Cada workspace define em Configurações → Privacidade o período de
        retenção das mensagens (30, 90, 365 dias ou sem limite; padrão 365
        dias). Um job diário remove automaticamente registros e arquivos de
        mídia vencidos. Logs fiscais e de segurança mínimos podem ser retidos
        pelo prazo legal aplicável.
      </p>
    ),
  },
  {
    id: "direitos",
    title: "6. Direitos do titular (Art. 18 da LGPD)",
    content: (
      <p>
        Você pode solicitar confirmação de tratamento, acesso, cópia em formato
        estruturado (JSON), correção, oposição ou anonimização/eliminação pelo{" "}
        <Link
          href={ROUTES.privacidadeSolicitacoes}
          className="font-medium text-accent hover:underline"
        >
          Portal do Titular (/privacidade/solicitacoes)
        </Link>{" "}
        ou escrevendo diretamente ao nosso Encarregado (DPO) no e-mail{" "}
        <strong>{LEGAL_CONFIG.dpoEmail}</strong>. Prazo de resposta: até 15
        dias.
      </p>
    ),
  },
  {
    id: "seguranca-cookies",
    title: "7. Segurança, cookies e crianças/adolescentes",
    content: (
      <p>
        Adotamos criptografia em trânsito (TLS) e em repouso para segredos de
        bots (AES-256-GCM), isolamento por Row Level Security (RLS), autenticação
        2FA (TOTP) e trilhas de auditoria. O painel não é destinado a menores de
        18 anos. Consulte também nossa{" "}
        <Link href={ROUTES.cookies} className="font-medium text-accent hover:underline">
          Política de Cookies
        </Link>{" "}
        e o{" "}
        <Link
          href={ROUTES.privacidadeDpa}
          className="font-medium text-accent hover:underline"
        >
          Anexo DPA
        </Link>
        .
      </p>
    ),
  },
];

export default function PrivacidadePage() {
  return (
    <LegalDocumentLayout
      title="Política de Privacidade (LGPD)"
      badge="Privacidade e Proteção de Dados"
      version={LEGAL_CONFIG.privacyVersion}
      effectiveDate={LEGAL_CONFIG.privacyEffectiveDate}
      summary="Como a Painefy coleta, protege, retém e permite o exercício de direitos sobre dados pessoais conforme a Lei nº 13.709/2018 (LGPD)."
      sections={SECTIONS}
    />
  );
}
