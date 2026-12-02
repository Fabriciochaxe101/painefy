import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import {
  LegalDocumentLayout,
  type LegalSection,
} from "@/components/legal/LegalDocumentLayout";

export const metadata: Metadata = {
  title: `Acordo de Tratamento de Dados (DPA) | ${BRAND.name}`,
  description: `Anexo de Tratamento de Dados (Operador LGPD) da plataforma ${BRAND.name}.`,
};

const SECTIONS: LegalSection[] = [
  {
    id: "objeto-papel",
    title: "1. Papel de Operador e instruções documentadas",
    content: (
      <p>
        Este Acordo de Tratamento de Dados (DPA) integra os Termos de Uso. Ao
        conectar comunidades ao {BRAND.name}, o Cliente atua como{" "}
        <strong>Controlador</strong> e a {LEGAL_CONFIG.companyName} atua como{" "}
        <strong>Operadora</strong>, tratando dados exclusivamente conforme as
        configurações do workspace e estes Termos.
      </p>
    ),
  },
  {
    id: "suboperadores",
    title: "2. Suboperadores autorizados e provedores de IA BYOK",
    content: (
      <div className="space-y-3">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Supabase Inc.: banco PostgreSQL, autenticação e armazenamento de mídia (Storage).</li>
          <li>Vercel / Railway ou Fly.io: hospedagem da aplicação Web e worker Discord.</li>
          <li>Asaas: processamento de cobranças e assinaturas SaaS do próprio painel.</li>
          <li>Resend: envio de e-mails transacionais.</li>
          <li>Sentry (Functional Software, Inc.): monitoramento opcional de erros técnicos (com scrubbing de segredos, e-mails e mensagens).</li>
        </ul>
        <p>
          A {BRAND.name} não fornece inteligência artificial própria nem inclui provedores de IA em sua lista de suboperadores. Recursos de IA operam exclusivamente com chave de API e provedor escolhidos diretamente pelo Cliente (Anthropic, OpenAI ou Google Gemini), que envia os dados configurados diretamente a esse provedor sob sua própria responsabilidade como Controlador.
        </p>
      </div>
    ),
  },
  {
    id: "medidas-seguranca",
    title: "3. Medidas técnicas e organizacionais de segurança",
    content: (
      <p>
        Mantemos criptografia TLS em trânsito, AES-256-GCM para segredos de
        bots no banco, isolamento lógico por Row Level Security (RLS), controle
        de acesso RBAC por papel, autenticação multifator TOTP e trilha de
        auditoria imutável de ações críticas e expurgos LGPD.
      </p>
    ),
  },
  {
    id: "incidentes",
    title: "4. Notificação de incidentes de segurança",
    content: (
      <p>
        Em caso de incidente de segurança relevante que possa acarretar risco ou
        dano relevante aos titulares, a Operadora notificará o Controlador sem
        demora injustificada, em até 48 horas após a confirmação do evento, com
        descrição da natureza dos dados afetados e medidas de mitigação.
        Contato do Encarregado (DPO): {LEGAL_CONFIG.dpoEmail}.
      </p>
    ),
  },
];

export default function DpaPage() {
  return (
    <LegalDocumentLayout
      title="Acordo de Tratamento de Dados (DPA)"
      badge="Anexo LGPD para Clientes"
      version={LEGAL_CONFIG.privacyVersion}
      effectiveDate={LEGAL_CONFIG.privacyEffectiveDate}
      summary="Compromissos de operação, suboperadores, segurança e notificação de incidentes aplicáveis às comunidades conectadas ao Painefy."
      sections={SECTIONS}
    />
  );
}
