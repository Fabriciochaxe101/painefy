import { FLOW_ACTION_TYPES } from "@/lib/automations/actions";
import { ALLOWED_FLOW_STEP_ACTIONS } from "@/lib/flows/pure";

// Garante em compile-time que todas ações permitidas em fluxos pertencem à fonte única FLOW_ACTION_TYPES
type _CheckFlowActionSubset = (typeof ALLOWED_FLOW_STEP_ACTIONS)[number] extends (typeof FLOW_ACTION_TYPES)[number]
  ? true
  : never;
const _flowActionSubsetOk: _CheckFlowActionSubset = true;
void _flowActionSubsetOk;

export {
  ALLOWED_FLOW_STEP_ACTIONS,
  FLOW_LIMITS,
  PERGUNTAR_SUBTYPES,
  acoesStepSchema,
  aguardarEventoStepSchema,
  condicaoStepSchema,
  fimStepSchema,
  flowActionItemSchema,
  flowButtonSchema,
  flowConfigSchema,
  flowDefinitionSchema,
  flowStepSchema,
  flowTriggerSchema,
  getFlowDefinitionJsonSchema,
  isForbiddenCardField,
  mensagemStepSchema,
  mostrarCobrancaExternaStepSchema,
  perguntarOptionSchema,
  perguntarStepSchema,
  requisicaoHttpStepSchema,
  simulateFlowExecution,
  validateFlowDefinition,
  type FlowActionItem,
  type FlowConfig,
  type FlowDefinition,
  type FlowDefinitionInput,
  type FlowSimulationResult,
  type FlowStep,
  type FlowValidationResult,
  type PerguntarSubtype,
} from "@/lib/flows/pure";
