import { z } from "zod";

const serverEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z
    .string()
    .url("NEXT_PUBLIC_APP_URL deve ser uma URL válida (ex.: https://seu-painel.vercel.app).")
    .optional(),
  NEXT_PUBLIC_SUPABASE_URL: z
    .string()
    .url("NEXT_PUBLIC_SUPABASE_URL é obrigatória e deve ser uma URL Supabase válida."),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z
    .string()
    .min(20, "NEXT_PUBLIC_SUPABASE_ANON_KEY é obrigatória."),
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .min(20, "SUPABASE_SERVICE_ROLE_KEY é obrigatória no servidor."),
  BOT_TOKENS_ENCRYPTION_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      "BOT_TOKENS_ENCRYPTION_KEY deve conter 64 caracteres hexadecimais (32 bytes)."
    ),
});

let cachedValidated = false;

/**
 * Valida variáveis críticas do servidor na inicialização com erro legível em PT-BR.
 * Seguro contra execução durante coleta estática sem env local quando SKIP_ENV_VALIDATION=1.
 */
export function validateServerEnv(): void {
  if (cachedValidated || process.env.SKIP_ENV_VALIDATION === "1") return;

  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = Object.entries(parsed.error.flatten().fieldErrors)
      .map(([k, errs]) => `  - ${k}: ${(errs ?? []).join("; ")}`)
      .join("\n");
    console.warn(
      `[Painefy Env] Variáveis de ambiente ausentes ou inválidas:\n${details}`
    );
    return;
  }

  cachedValidated = true;
}
