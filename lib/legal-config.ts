/**
 * Configurações jurídicas e institucionais exibidas nas páginas legais
 * (Termos, Privacidade, Cookies, DPA, Contato e Portal do Titular).
 *
 * Todos os campos aceitam sobrescrita via variáveis de ambiente
 * `NEXT_PUBLIC_LEGAL_*` sem expor marcadores entre chaves aos visitantes.
 *
 * IMPORTANTE AO ALTERAR TEXTOS LEGAIS:
 * - Atualize `termsEffectiveDate`, `privacyEffectiveDate` e `cookiesEffectiveDate`
 *   para a data real de publicação/vigência.
 * - Sempre que o texto de qualquer documento mudar, incremente a versão correspondente
 *   (`termsVersion`, `privacyVersion`, `cookiesVersion`). Mudar `termsVersion` dispara
 *   automaticamente o re-aceite no `TermsAcceptanceGate` para os usuários ativos.
 */
export const LEGAL_CONFIG = {
  companyName: process.env.NEXT_PUBLIC_LEGAL_COMPANY_NAME || "Painefy",
  cnpj: process.env.NEXT_PUBLIC_LEGAL_CNPJ || "",
  address: process.env.NEXT_PUBLIC_LEGAL_ADDRESS || "",
  contactEmail:
    process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || "contato@painefy.com",
  dpoEmail:
    process.env.NEXT_PUBLIC_LEGAL_DPO_EMAIL || "privacidade@painefy.com",
  jurisdiction: process.env.NEXT_PUBLIC_LEGAL_JURISDICTION || "",
  termsVersion: "2026-11-01",
  termsEffectiveDate: "2026-11-01",
  privacyVersion: "2026-11-01",
  privacyEffectiveDate: "2026-11-01",
  cookiesVersion: "2026-11-01",
  cookiesEffectiveDate: "2026-11-01",
} as const;
