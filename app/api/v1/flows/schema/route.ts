import { NextResponse } from "next/server";
import { requireApiKey } from "@/lib/api/auth";
import {
  ALLOWED_FLOW_STEP_ACTIONS,
  FLOW_LIMITS,
  PERGUNTAR_SUBTYPES,
  getFlowDefinitionJsonSchema,
} from "@/lib/flows/schema";

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["messages:read"]);
  if (!auth.ok) return auth.response;

  return NextResponse.json({
    schema: getFlowDefinitionJsonSchema(),
    allowed_actions: ALLOWED_FLOW_STEP_ACTIONS,
    question_subtypes: PERGUNTAR_SUBTYPES,
    limits: FLOW_LIMITS,
    safety_notes: [
      "Campos para cartão de crédito, CVV ou validade são bloqueados na validação.",
      "Qualquer fluxo enviado por POST /api/v1/flows entra como rascunho e cria uma aprovação humana pendente.",
    ],
  });
}
