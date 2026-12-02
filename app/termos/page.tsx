import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import {
  LegalDocumentLayout,
  type LegalSection,
} from "@/components/legal/LegalDocumentLayout";

export const metadata: Metadata = {
  title: `Termos de Uso | ${BRAND.name}`,
  description: `Termos de Uso da plataforma ${BRAND.name}.`,
};

const OPERATOR_DETAILS = [
  LEGAL_CONFIG.cnpj ? `CNPJ ${LEGAL_CONFIG.cnpj}` : null,
  LEGAL_CONFIG.address ? `com sede em ${LEGAL_CONFIG.address}` : null,
]
  .filter(Boolean)
  .join(", ");

const SECTIONS: LegalSection[] = [
  {
    id: "definicao",
    title: "1. Definição do serviço",
    content: (
      <p>
        O {BRAND.name}
        {LEGAL_CONFIG.companyName !== BRAND.name || OPERATOR_DETAILS
          ? `, operado por ${LEGAL_CONFIG.companyName}${OPERATOR_DETAILS ? ` (${OPERATOR_DETAILS})` : ""},`
          : ` (${LEGAL_CONFIG.contactEmail})`}{" "}
        oferece uma plataforma SaaS de atendimento unificado, moderação,
        automações, tickets e integrações via API/MCP para comunidades no
        Discord e Telegram por meio de bots oficiais.
      </p>
    ),
  },
  {
    id: "elegibilidade",
    title: "2. Quem pode usar (maioridade e capacidade civil)",
    content: (
      <p>
        O uso do painel é restrito a pessoas físicas com 18 anos ou mais (ou
        emancipadas com plena capacidade civil) e pessoas jurídicas regularmente
        constituídas, devidamente representadas.
      </p>
    ),
  },
  {
    id: "conta-seguranca",
    title: "3. Conta e segurança",
    content: (
      <p>
        Você é responsável pela guarda das credenciais de acesso, chaves de API,
        autenticação em dois fatores (2FA) e ações realizadas por membros
        convidados ao seu workspace. Nunca compartilhamos ou solicitamos senhas
        pessoais do Discord ou Telegram.
      </p>
    ),
  },
  {
    id: "planos-cobranca",
    title: "4. Planos, cobrança, cancelamento e reembolso",
    content: (
      <>
        <p>
          O {BRAND.name} disponibiliza o plano Grátis e planos pagos mensais ou
          anuais (Criador e Pro), processados pelo gateway Asaas. Ao solicitar
          upgrade, os novos limites do plano pago são liberados somente após a
          confirmação do pagamento.
        </p>
        <p>
          O cancelamento pode ser solicitado a qualquer momento em
          Configurações → Plano, interrompendo renovações futuras e mantendo o
          acesso ao plano pago até o término do ciclo já quitado, retornando
          automaticamente ao plano Grátis ao fim do período. Em caso de
          inadimplência na renovação após 3 dias de tolerância, o workspace
          retorna ao plano Grátis. Consumidores pessoa física têm direito ao
          arrependimento e reembolso integral em até 7 dias corridos após a
          primeira contratação paga (art. 49 do CDC), mediante solicitação para{" "}
          {LEGAL_CONFIG.contactEmail}.
        </p>
      </>
    ),
  },
  {
    id: "uso-aceitavel",
    title: "5. Uso aceitável e condutas proibidas",
    content: (
      <div className="space-y-2.5">
        <p>É estritamente proibido utilizar o {BRAND.name} para:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>(a)</strong> envio de spam ou mensagens em massa não
            solicitadas;
          </li>
          <li>
            <strong>(b)</strong> automação com contas pessoais (selfbots) ou
            violação dos Termos e Developer Policy do Discord e dos Termos de
            Serviço do Telegram;
          </li>
          <li>
            <strong>(c)</strong> divulgação ou comercialização de conteúdo
            ilegal, fraudes ou golpes financeiros;
          </li>
          <li>
            <strong>(d)</strong> utilizar o painel para realizar, divulgar ou
            operar sorteios, rifas, concursos ou promoções com prêmios sem a
            autorização legal exigida, sendo exclusiva de quem promove a
            responsabilidade pela regularidade legal e fiscal;
          </li>
          <li>
            <strong>(e)</strong> assédio, discurso de ódio ou invasão de
            privacidade.
          </li>
        </ul>
      </div>
    ),
  },
  {
    id: "responsabilidade-cliente",
    title: "6. Responsabilidade do cliente pela comunidade",
    content: (
      <p>
        O administrador do workspace é o Controlador dos dados dos membros de
        suas comunidades e compromete-se a informá-los de forma transparente
        (por exemplo, no canal de regras) sobre a coleta de identificadores e
        mensagens para suporte, moderação e automação de rotinas.
      </p>
    ),
  },
  {
    id: "terceiros",
    title: "7. Integrações de terceiros",
    content: (
      <div className="space-y-2">
        <p>
          O funcionamento das integrações depende da disponibilidade e das regras
          técnicas de plataformas externas (Discord, Telegram e processador de
          cobrança SaaS Asaas). Alterações nas APIs de terceiros podem impactar
          funcionalidades específicas sem configurar culpa da contratada.
        </p>
        <p>
          Os recursos de IA utilizam exclusivamente a chave de API e o provedor
          configurados diretamente pelo Cliente (Anthropic, OpenAI ou Google Gemini).
          A plataforma não fornece IA própria nem envia conteúdo a provedores de IA
          por iniciativa própria, cabendo ao Cliente os custos, a escolha do provedor
          e o dever de transparência perante os membros da sua comunidade.
        </p>
      </div>
    ),
  },
  {
    id: "disponibilidade",
    title: "8. Disponibilidade e ausência de SLA no plano grátis",
    content: (
      <p>
        Empregamos boas práticas de monitoramento contínuo (disponível na página
        /status), porém o plano Grátis é fornecido no estado em que se encontra,
        sem garantia contratual de SLA.
      </p>
    ),
  },
  {
    id: "suspensao",
    title: "9. Suspensão e encerramento",
    content: (
      <p>
        Contas envolvidas em violação às regras de uso aceitável, tentativas de
        burlar limites ou ameaças à segurança da plataforma poderão ser
        suspensas ou encerradas mediante notificação quando cabível.
      </p>
    ),
  },
  {
    id: "propriedade-limitacao",
    title: "10. Propriedade intelectual e limitação de responsabilidade",
    content: (
      <p>
        Todo o código, marca e interface do {BRAND.name} pertencem à{" "}
        {LEGAL_CONFIG.companyName}. Na extensão máxima permitida pela lei
        brasileira, nossa responsabilidade total limita-se ao montante pago pelo
        cliente nos últimos 3 meses anteriores ao evento.
      </p>
    ),
  },
  {
    id: "alteracoes-foro",
    title: "11. Alterações, lei aplicável e foro",
    content: (
      <p>
        Estes Termos podem ser atualizados com aviso no próximo acesso ao painel.
        Aplica-se a legislação da República Federativa do Brasil, elegendo-se{" "}
        {LEGAL_CONFIG.jurisdiction
          ? `o foro de ${LEGAL_CONFIG.jurisdiction}`
          : "o foro competente na legislação brasileira"}{" "}
        para dirimir eventuais controvérsias, ressalvado o foro do consumidor
        quando aplicável.
      </p>
    ),
  },
];

export default function TermosPage() {
  return (
    <LegalDocumentLayout
      title="Termos de Uso"
      badge="Documento Jurídico"
      version={LEGAL_CONFIG.termsVersion}
      effectiveDate={LEGAL_CONFIG.termsEffectiveDate}
      summary="Estes Termos regulam o uso da plataforma Painefy para gestão de comunidades Discord e Telegram."
      sections={SECTIONS}
    />
  );
}
