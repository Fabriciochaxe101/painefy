import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { LEGAL_CONFIG } from "@/lib/legal-config";
import {
  LegalDocumentLayout,
  type LegalSection,
} from "@/components/legal/LegalDocumentLayout";

export const metadata: Metadata = {
  title: `Política de Cookies | ${BRAND.name}`,
  description: `Tabela de cookies por categoria utilizada pela plataforma ${BRAND.name}.`,
};

const SECTIONS: LegalSection[] = [
  {
    id: "o-que-sao",
    title: "1. Como utilizamos cookies",
    content: (
      <p>
        Utilizamos cookies e armazenamento local estritamente necessários para
        autenticação, proteção de sessão e preferência de tema. Ferramentas de
        analytics permanecem bloqueadas até você autorizar expressamente no
        banner ou em &quot;Gerenciar cookies&quot;.
      </p>
    ),
  },
  {
    id: "tabela",
    title: "2. Tabela de cookies por categoria",
    content: (
      <div className="overflow-x-auto rounded-2xl border border-border-default">
        <table className="w-full text-left text-xs">
          <thead className="bg-surface text-text-primary">
            <tr>
              <th className="px-4 py-3 font-semibold">Nome / Chave</th>
              <th className="px-4 py-3 font-semibold">Categoria</th>
              <th className="px-4 py-3 font-semibold">Finalidade</th>
              <th className="px-4 py-3 font-semibold">Duração</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            <tr>
              <td className="px-4 py-3 font-mono">sb-*-auth-token</td>
              <td className="px-4 py-3">Essencial</td>
              <td className="px-4 py-3">Sessão autenticada do Supabase</td>
              <td className="px-4 py-3">Sessão / Refresh</td>
            </tr>
            <tr>
              <td className="px-4 py-3 font-mono">painefy_workspace_id</td>
              <td className="px-4 py-3">Essencial</td>
              <td className="px-4 py-3">Mantém o workspace selecionado ativo</td>
              <td className="px-4 py-3">Persistente</td>
            </tr>
            <tr>
              <td className="px-4 py-3 font-mono">painefy_cookie_consent_v1</td>
              <td className="px-4 py-3">Essencial</td>
              <td className="px-4 py-3">Salva suas escolhas de consentimento</td>
              <td className="px-4 py-3">Persistente</td>
            </tr>
            <tr>
              <td className="px-4 py-3 font-mono">Analytics (opcional)</td>
              <td className="px-4 py-3">Analytics</td>
              <td className="px-4 py-3">Métricas agregadas após consentimento</td>
              <td className="px-4 py-3">Até 12 meses</td>
            </tr>
          </tbody>
        </table>
      </div>
    ),
  },
];

export default function CookiesPage() {
  return (
    <LegalDocumentLayout
      title="Política de Cookies"
      badge="Transparência e Consentimento"
      version={LEGAL_CONFIG.cookiesVersion}
      effectiveDate={LEGAL_CONFIG.cookiesEffectiveDate}
      summary="Lista transparente das categorias de cookies e chaves locais utilizadas no Painefy."
      sections={SECTIONS}
    />
  );
}
