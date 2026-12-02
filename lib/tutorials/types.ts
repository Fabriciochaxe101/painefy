export type TutorialCategory =
  | "comunidades"
  | "permissoes"
  | "comandos"
  | "automacoes"
  | "fluxos"
  | "inbox"
  | "membros"
  | "tickets"
  | "servidor"
  | "ia_integracoes"
  | "configuracoes";

export type TutorialPlatform = "discord" | "telegram" | "geral";

export type TutorialDifficulty = "iniciante" | "intermediario" | "avancado";

export type MockupKind =
  | "discord_dev_portal"
  | "discord_server_settings"
  | "telegram_botfather"
  | "painefy_surface";

export type TutorialPlaybackMode = "demo" | "interactive" | "guided";

export interface DemoAction {
  /** Identificador estável do elemento dentro do mockup (`data-mockup-id`) */
  targetId: string;
  kind:
    | "move"
    | "highlight"
    | "click"
    | "type"
    | "toggle"
    | "select"
    | "scroll"
    | "open_menu"
    | "drag_up";
  /** Texto fictício digitado caractere por caractere em `kind: "type"` */
  value?: string;
  /** Duração aproximada da ação em ms (para 1x) */
  durationMs?: number;
}

export interface InteractiveRequirement {
  targetId: string;
  action: "click" | "toggle" | "input" | "select" | "drag_up";
  expectedValue?: string;
  prompt: string;
  wrongHint: string;
}

export interface GuidedStepTarget {
  /** Atributo `data-tour="<tourId>"` no DOM real do Painefy */
  tourId: string;
  /** Rota esperada para esta etapa */
  route: string;
  title: string;
  description: string;
  /** Se verdadeiro, aguarda clique/foco no alvo real; caso contrário exibe "Próximo" */
  advanceOnClick?: boolean;
}

export interface TutorialStep {
  id: string;
  title: string;
  explanation: string;
  expectedResult: string;
  mockupKind: MockupKind;
  /** Estado inicial visual do mockup nesta etapa (tela, aba, valores fictícios) */
  mockupState: {
    screen: string;
    subScreen?: string;
    menuOpen?: boolean;
    fields?: Record<string, string | boolean>;
    highlightNote?: string;
    scrollTop?: number;
  };
  demoActions: DemoAction[];
  interactive?: InteractiveRequirement;
  guided?: GuidedStepTarget;
}

export interface TutorialDefinition {
  id: string;
  title: string;
  description: string;
  category: TutorialCategory;
  platform: TutorialPlatform;
  relatedRoute: string;
  prerequisites: string[];
  difficulty: TutorialDifficulty;
  /** Versão da interface externa/Painefy usada como referência */
  interfaceVersion: string;
  tags: string[];
  steps: TutorialStep[];
}

export interface TutorialProgressRecord {
  tutorialId: string;
  mode: TutorialPlaybackMode;
  currentStep: number;
  completed: boolean;
  updatedAt: string;
}

export const TUTORIAL_CATEGORY_LABELS: Record<TutorialCategory, string> = {
  comunidades: "Comunidades & Conexão",
  permissoes: "Permissões & Segurança",
  comandos: "Comandos",
  automacoes: "Automações",
  fluxos: "Fluxos Visuais",
  inbox: "Inbox & Atendimento",
  membros: "Membros & CRM",
  tickets: "Tickets",
  servidor: "Montador IA",
  ia_integracoes: "IA, API, Webhooks & MCP",
  configuracoes: "Configurações & Segurança",
};
