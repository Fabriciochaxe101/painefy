import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// 1) .env.local da raiz do projeto (o mesmo do site)
dotenv.config({ path: path.resolve(here, "../../.env.local") });
// 2) worker/.env, se existir (complemento)
dotenv.config({ path: path.resolve(here, "../.env") });

// O site usa NEXT_PUBLIC_SUPABASE_URL; o worker espera SUPABASE_URL
if (!process.env.SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_URL) {
  process.env.SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
}