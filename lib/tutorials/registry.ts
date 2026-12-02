import { ROUTES } from "../routes.ts";
import type {
  TutorialCategory,
  TutorialDefinition,
  TutorialDifficulty,
  TutorialPlatform,
} from "./types.ts";

export const TUTORIAL_REGISTRY: readonly TutorialDefinition[] = [
  {
    id: "discord-connect-custom-bot",
    title: "Criar e conectar um bot próprio do Discord",
    description:
      "Passo a passo completo no Discord Developer Portal: criação do aplicativo, intents, convite OAuth2 e conexão segura no Painefy.",
    category: "comunidades",
    platform: "discord",
    relatedRoute: ROUTES.comunidades,
    prerequisites: ["Conta no Discord com permissão de Administrador no servidor"],
    difficulty: "iniciante",
    interfaceVersion: "Discord Developer Portal (2026) · Painefy v1",
    tags: [
      "bot proprio",
      "developer portal",
      "token",
      "oauth2",
      "intents",
      "conectar discord",
    ],
    steps: [
      {
        id: "dev-portal-home",
        title: "1. Acessar o Portal de Desenvolvedores",
        explanation:
          "No Discord Developer Portal (Applications), clique em \"New Application\" para registrar um novo aplicativo para o seu bot.",
        expectedResult: "O modal de criação de aplicativo é aberto.",
        mockupKind: "discord_dev_portal",
        mockupState: {
          screen: "applications",
          fields: { appName: "" },
          highlightNote: "Clique em New Application",
        },
        demoActions: [
          { targetId: "dev-new-app-btn", kind: "move", durationMs: 450 },
          { targetId: "dev-new-app-btn", kind: "highlight", durationMs: 350 },
          { targetId: "dev-new-app-btn", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "dev-new-app-btn",
          action: "click",
          prompt: "Clique em \"New Application\" para iniciar.",
          wrongHint: "O botão azul \"New Application\" fica no canto superior direito do portal.",
        },
      },
      {
        id: "dev-create-app",
        title: "2. Criar a aplicação",
        explanation:
          "Digite um nome identificável (ex.: \"Meu Bot\") no campo Name, aceite os termos do Discord e clique em \"Create\".",
        expectedResult: "A aplicação é criada e abre o painel de configurações.",
        mockupKind: "discord_dev_portal",
        mockupState: {
          screen: "create_modal",
          fields: { appName: "" },
        },
        demoActions: [
          { targetId: "dev-app-name-input", kind: "move", durationMs: 350 },
          { targetId: "dev-app-name-input", kind: "type", value: "Meu Bot", durationMs: 850 },
          { targetId: "dev-create-confirm-btn", kind: "move", durationMs: 350 },
          { targetId: "dev-create-confirm-btn", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "dev-create-confirm-btn",
          action: "click",
          prompt: "Preencha o nome \"Meu Bot\" e clique em \"Create\".",
          wrongHint: "Digite qualquer nome no campo e clique no botão azul \"Create\".",
        },
      },
      {
        id: "dev-open-bot-tab",
        title: "3. Abrir a seção Bot",
        explanation:
          "No menu lateral esquerdo do aplicativo, clique em \"Bot\" para acessar o token e as permissões de Gateway.",
        expectedResult: "A página Bot é exibida com opções de token e intents.",
        mockupKind: "discord_dev_portal",
        mockupState: {
          screen: "general_info",
          fields: { appName: "Meu Bot" },
        },
        demoActions: [
          { targetId: "dev-nav-bot", kind: "move", durationMs: 400 },
          { targetId: "dev-nav-bot", kind: "highlight", durationMs: 350 },
          { targetId: "dev-nav-bot", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "dev-nav-bot",
          action: "click",
          prompt: "No menu lateral esquerdo, clique em \"Bot\".",
          wrongHint: "Selecione a aba \"Bot\" na barra lateral esquerda.",
        },
      },
      {
        id: "dev-enable-intents",
        title: "4. Configurar os Intents necessários",
        explanation:
          "Ative \"Server Members Intent\" (para CRM e boas-vindas) e \"Message Content Intent\" (para ler comandos e mensagens no Inbox) e salve.",
        expectedResult: "Os dois intents privilegiados ficam ativados.",
        mockupKind: "discord_dev_portal",
        mockupState: {
          screen: "bot_settings",
          fields: { membersIntent: false, messageContentIntent: false },
          scrollTop: 120,
        },
        demoActions: [
          { targetId: "dev-intent-members", kind: "scroll", durationMs: 350 },
          { targetId: "dev-intent-members", kind: "move", durationMs: 350 },
          { targetId: "dev-intent-members", kind: "toggle", durationMs: 400 },
          { targetId: "dev-intent-content", kind: "move", durationMs: 350 },
          { targetId: "dev-intent-content", kind: "toggle", durationMs: 400 },
        ],
        interactive: {
          targetId: "dev-intent-content",
          action: "toggle",
          prompt: "Ative a chave \"Message Content Intent\".",
          wrongHint: "Clique no switch de \"Message Content Intent\" na seção Privileged Gateway Intents.",
        },
      },
      {
        id: "dev-copy-token",
        title: "5. Gerar e copiar o Token (nunca compartilhe)",
        explanation:
          "Clique em \"Reset Token\" para gerar o token do bot (exibido apenas uma vez). Guarde-o com segurança para colar no Painefy.",
        expectedResult: "Um token fictício de demonstração é copiado para uso no Painefy.",
        mockupKind: "discord_dev_portal",
        mockupState: {
          screen: "bot_token",
          fields: { tokenVisible: false, demoToken: "MTIzNDU2Nzg5MDEyMzQ1Njc4OQ.G0xDemo.TokenFicticioNaoReal" },
        },
        demoActions: [
          { targetId: "dev-reset-token-btn", kind: "move", durationMs: 400 },
          { targetId: "dev-reset-token-btn", kind: "click", durationMs: 450 },
          { targetId: "dev-copy-token-btn", kind: "move", durationMs: 350 },
          { targetId: "dev-copy-token-btn", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "dev-copy-token-btn",
          action: "click",
          prompt: "Clique em \"Copy Token\" (token fictício apenas para simulação).",
          wrongHint: "Clique no botão \"Copy Token\" logo abaixo do campo de token.",
        },
      },
      {
        id: "dev-oauth2-scopes",
        title: "6. Preparar o convite OAuth2",
        explanation:
          "Acesse \"OAuth2 → URL Generator\" e marque os escopos \"bot\" e \"applications.commands\" para habilitar comandos de barra.",
        expectedResult: "O painel de seleção de permissões do bot aparece logo abaixo.",
        mockupKind: "discord_dev_portal",
        mockupState: {
          screen: "oauth2",
          fields: { scopeBot: false, scopeCommands: false },
        },
        demoActions: [
          { targetId: "dev-scope-bot", kind: "move", durationMs: 350 },
          { targetId: "dev-scope-bot", kind: "toggle", durationMs: 350 },
          { targetId: "dev-scope-commands", kind: "move", durationMs: 350 },
          { targetId: "dev-scope-commands", kind: "toggle", durationMs: 350 },
        ],
        interactive: {
          targetId: "dev-scope-bot",
          action: "toggle",
          prompt: "Marque o checkbox \"bot\" em Scopes.",
          wrongHint: "Na grade Scopes, selecione a opção \"bot\".",
        },
      },
      {
        id: "dev-oauth2-perms",
        title: "7. Selecionar permissões do bot",
        explanation:
          "Em Bot Permissions, marque apenas as permissões necessárias (Manage Roles, Manage Channels, Manage Messages, Kick/Ban/Moderate Members, Send Messages). Evite Administrator se não for indispensável.",
        expectedResult: "A URL de convite é gerada no rodapé do OAuth2.",
        mockupKind: "discord_dev_portal",
        mockupState: {
          screen: "oauth2_perms",
          fields: {
            permManageRoles: false,
            permManageMessages: false,
            permSendMessages: true,
          },
        },
        demoActions: [
          { targetId: "dev-perm-manage-roles", kind: "move", durationMs: 350 },
          { targetId: "dev-perm-manage-roles", kind: "toggle", durationMs: 350 },
          { targetId: "dev-perm-manage-msgs", kind: "move", durationMs: 350 },
          { targetId: "dev-perm-manage-msgs", kind: "toggle", durationMs: 350 },
        ],
        interactive: {
          targetId: "dev-perm-manage-roles",
          action: "toggle",
          prompt: "Marque \"Manage Roles\" para que o bot possa gerenciar cargos.",
          wrongHint: "Marque o checkbox \"Manage Roles\" na lista Bot Permissions.",
        },
      },
      {
        id: "dev-invite-guild",
        title: "8. Adicionar o bot ao servidor Discord",
        explanation:
          "Abra o link gerado no OAuth2, selecione seu servidor de destino e clique em \"Authorize\".",
        expectedResult: "O bot passa a aparecer na lista de membros e cargos do seu servidor.",
        mockupKind: "discord_dev_portal",
        mockupState: {
          screen: "oauth2_authorize",
          fields: { selectedGuild: "Comunidade Demo" },
        },
        demoActions: [
          { targetId: "dev-guild-select", kind: "move", durationMs: 350 },
          { targetId: "dev-guild-select", kind: "select", value: "Comunidade Demo", durationMs: 450 },
          { targetId: "dev-authorize-btn", kind: "move", durationMs: 350 },
          { targetId: "dev-authorize-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "dev-authorize-btn",
          action: "click",
          prompt: "Clique em \"Authorize\" para adicionar o bot ao servidor simulado.",
          wrongHint: "Clique no botão azul \"Authorize\" no rodapé da janela.",
        },
      },
      {
        id: "painefy-connect-custom",
        title: "9. Retornar ao Painefy e conectar o bot",
        explanation:
          "No Painefy (Comunidades → Adicionar comunidade → Discord), escolha \"Bot próprio\", cole o ID do servidor e o token cifrado com AES-256-GCM no servidor.",
        expectedResult: "O bot é validado via API do Discord e salvo com segurança.",
        mockupKind: "painefy_surface",
        mockupState: {
          screen: "connect_discord_custom",
          fields: { mode: "custom", guildId: "", token: "" },
        },
        demoActions: [
          { targetId: "pf-custom-guild-id", kind: "move", durationMs: 350 },
          { targetId: "pf-custom-guild-id", kind: "type", value: "123456789012345678", durationMs: 700 },
          { targetId: "pf-custom-token", kind: "move", durationMs: 350 },
          { targetId: "pf-custom-token", kind: "type", value: "••••••••TokenDemo", durationMs: 700 },
          { targetId: "pf-custom-submit", kind: "move", durationMs: 350 },
          { targetId: "pf-custom-submit", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-custom-submit",
          action: "click",
          prompt: "Clique em \"Conectar bot próprio\" para concluir a simulação.",
          wrongHint: "Clique no botão azul \"Conectar bot próprio\".",
        },
        guided: {
          tourId: "communities-add-btn",
          route: ROUTES.comunidades,
          title: "Adicionar comunidade",
          description: "Clique aqui para abrir o assistente de conexão de servidores Discord e Telegram.",
          advanceOnClick: true,
        },
      },
      {
        id: "painefy-verify-connection",
        title: "10. Verificar diagnóstico e permissões",
        explanation:
          "Após conectar, clique em \"Permissões & Segurança\" no card do servidor para executar o diagnóstico em tempo real de cargos, canais e intents.",
        expectedResult: "O painel exibe o status real do bot e eventuais ajustes recomendados.",
        mockupKind: "painefy_surface",
        mockupState: {
          screen: "permissions_diagnose_ok",
        },
        demoActions: [
          { targetId: "pf-recheck-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-recheck-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-recheck-btn",
          action: "click",
          prompt: "Clique em \"Verificar novamente\" no diagnóstico simulado.",
          wrongHint: "Clique no botão \"Verificar novamente\".",
        },
        guided: {
          tourId: "communities-list",
          route: ROUTES.comunidades,
          title: "Card da comunidade e Permissões",
          description: "Aqui você vê o status do bot e acessa \"Permissões & Segurança\" ou \"Verificar de novo\".",
        },
      },
    ],
  },
  {
    id: "discord-connect-official",
    title: "Conectar servidor Discord com o bot oficial",
    description:
      "Convide o bot oficial do Painefy em 1 clique via OAuth2 ou vincule pelo ID do servidor.",
    category: "comunidades",
    platform: "discord",
    relatedRoute: ROUTES.comunidades,
    prerequisites: ["Permissão de Administrador no servidor Discord"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy v1",
    tags: ["bot oficial", "convite", "discord", "vincular servidor"],
    steps: [
      {
        id: "official-invite",
        title: "1. Abrir Comunidades e clicar em Convidar bot",
        explanation:
          "Em Comunidades → Adicionar comunidade → Discord, use o botão \"Convidar bot para o Discord\" mantendo as permissões pré-marcadas.",
        expectedResult: "O servidor é autenticado via OAuth2 e volta automaticamente para o Painefy.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "connect_discord_official" },
        demoActions: [
          { targetId: "pf-invite-official-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-invite-official-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-invite-official-btn",
          action: "click",
          prompt: "Clique em \"Convidar bot para o Discord\".",
          wrongHint: "Clique no botão azul principal \"Convidar bot para o Discord\".",
        },
        guided: {
          tourId: "communities-add-btn",
          route: ROUTES.comunidades,
          title: "Abrir conexão Discord",
          description: "Clique em \"Adicionar comunidade\" para acessar o link oficial de convite ou conectar um bot próprio.",
          advanceOnClick: true,
        },
      },
    ],
  },
  {
    id: "discord-fix-role-hierarchy",
    title: "Como corrigir permissões e hierarquia de cargos no Discord",
    description:
      "Resolva o erro em que o bot não consegue atribuir ou remover cargos (ex.: VIP) porque o cargo do bot está abaixo na lista.",
    category: "permissoes",
    platform: "discord",
    relatedRoute: ROUTES.comunidades,
    prerequisites: ["Bot conectado ao servidor Discord"],
    difficulty: "iniciante",
    interfaceVersion: "Discord Server Settings (2026) · Painefy v1",
    tags: [
      "cargo",
      "hierarquia",
      "dar cargo",
      "vip",
      "missing permissions",
      "manage roles",
    ],
    steps: [
      {
        id: "hierarchy-understand",
        title: "1. Entender por que o bot está bloqueado",
        explanation:
          "No Discord, um cargo gerenciado (do bot) só pode atribuir ou remover cargos que estejam ABAIXO dele na ordem visual de Configurações do Servidor → Cargos.",
        expectedResult: "Você identifica qual cargo está acima do cargo do bot.",
        mockupKind: "discord_server_settings",
        mockupState: {
          screen: "roles",
          fields: { botAboveVip: false },
        },
        demoActions: [
          { targetId: "ds-role-vip", kind: "move", durationMs: 400 },
          { targetId: "ds-role-vip", kind: "highlight", durationMs: 600 },
          { targetId: "ds-role-bot", kind: "move", durationMs: 400 },
          { targetId: "ds-role-bot", kind: "highlight", durationMs: 600 },
        ],
        interactive: {
          targetId: "ds-role-bot",
          action: "click",
          prompt: "Clique no cargo do bot (\"Painefy Bot\") na lista abaixo de \"VIP\".",
          wrongHint: "Localize o cargo \"Painefy Bot\" abaixo de \"VIP\" e clique nele.",
        },
      },
      {
        id: "hierarchy-drag",
        title: "2. Arrastar o cargo do bot para cima",
        explanation:
          "Nas Configurações do Servidor do Discord → Cargos (ou no Editor de Cargos em Permissões & Segurança no Painefy), mova o cargo do bot para cima dos cargos que ele gerencia (como VIP).",
        expectedResult: "O cargo do bot fica acima do cargo VIP e pode atribuí-lo sem erro.",
        mockupKind: "discord_server_settings",
        mockupState: {
          screen: "roles",
          fields: { botAboveVip: false },
        },
        demoActions: [
          { targetId: "ds-role-bot-move-up", kind: "move", durationMs: 400 },
          { targetId: "ds-role-bot-move-up", kind: "drag_up", durationMs: 600 },
        ],
        interactive: {
          targetId: "ds-role-bot-move-up",
          action: "drag_up",
          prompt: "Clique em \"Subir posição\" ao lado do cargo do bot para movê-lo acima do VIP.",
          wrongHint: "Use o botão de seta para cima no cargo \"Painefy Bot\".",
        },
      },
      {
        id: "hierarchy-recheck",
        title: "3. Verificar novamente no Painefy",
        explanation:
          "Volte à tela Permissões & Segurança do servidor e clique em \"Verificar novamente\" para confirmar que a hierarquia está saudável.",
        expectedResult: "O alerta crítico de hierarquia desaparece do diagnóstico.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "permissions_diagnose_ok" },
        demoActions: [
          { targetId: "pf-recheck-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-recheck-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-recheck-btn",
          action: "click",
          prompt: "Clique em \"Verificar novamente\".",
          wrongHint: "Clique no botão \"Verificar novamente\" no topo do diagnóstico.",
        },
        guided: {
          tourId: "permissions-diagnose-btn",
          route: ROUTES.comunidades,
          title: "Verificar permissões",
          description: "Abra \"Permissões & Segurança\" no servidor Discord para testar a hierarquia ao vivo.",
        },
      },
    ],
  },
  {
    id: "discord-permissions-diagnose",
    title: "Diagnóstico de permissões e editor de cargos no Painefy",
    description:
      "Use o módulo Permissões & Segurança para auditar permissões do bot, criar/editar cargos e comparar riscos antes de aplicar.",
    category: "permissoes",
    platform: "discord",
    relatedRoute: ROUTES.comunidades,
    prerequisites: ["Servidor Discord conectado com cargo de Admin/Owner no Painefy"],
    difficulty: "intermediario",
    interfaceVersion: "Painefy Permissões & Segurança v1",
    tags: ["diagnostico", "permissoes", "missing permissions", "cargos", "administrador"],
    steps: [
      {
        id: "perm-diag-run",
        title: "1. Analisar problemas detectados",
        explanation:
          "O diagnóstico verifica permissões globais do bot, acesso aos canais, hierarquia de cargos, intents e compatibilidade com suas automações ativas.",
        expectedResult: "Lista clara de problemas críticos e recomendações.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "permissions_diagnose_issue" },
        demoActions: [
          { targetId: "pf-diag-fix-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-diag-fix-btn", kind: "highlight", durationMs: 500 },
        ],
        interactive: {
          targetId: "pf-recheck-btn",
          action: "click",
          prompt: "Clique em \"Verificar novamente\" para atualizar o diagnóstico.",
          wrongHint: "Clique no botão \"Verificar novamente\" no cartão de diagnóstico.",
        },
      },
      {
        id: "perm-role-edit",
        title: "2. Ativar permissões sem exageros",
        explanation:
          "No Editor de Cargos, selecione apenas as permissões necessárias (evite marcar \"Administrator\" para bots ou cargos comuns) e confira a prévia antes de salvar.",
        expectedResult: "Permissões ajustadas com snapshot automático e registro em auditoria.",
        mockupKind: "discord_server_settings",
        mockupState: {
          screen: "role_permissions",
          fields: { manageMessages: false, manageRoles: false, administrator: false },
        },
        demoActions: [
          { targetId: "ds-perm-manage-msgs", kind: "move", durationMs: 350 },
          { targetId: "ds-perm-manage-msgs", kind: "toggle", durationMs: 400 },
          { targetId: "ds-perm-manage-roles", kind: "move", durationMs: 350 },
          { targetId: "ds-perm-manage-roles", kind: "toggle", durationMs: 400 },
        ],
        interactive: {
          targetId: "ds-perm-manage-msgs",
          action: "toggle",
          prompt: "Ative \"Gerenciar Mensagens\" (Manage Messages).",
          wrongHint: "Clique na chave \"Gerenciar Mensagens\" na lista de permissões.",
        },
      },
    ],
  },
  {
    id: "discord-channel-overwrites",
    title: "Editor de permissões de canais, categorias e simulador efetivo",
    description:
      "Configure sobrescritas de canais/categorias, sincronize com a categoria pai e simule a permissão efetiva final de qualquer cargo ou membro.",
    category: "permissoes",
    platform: "discord",
    relatedRoute: ROUTES.comunidades,
    prerequisites: ["Bot com permissão Manage Channels / Manage Roles"],
    difficulty: "avancado",
    interfaceVersion: "Painefy Permissões & Segurança v1",
    tags: ["canais", "sobrescritas", "overwrites", "simulador", "missing access", "categoria"],
    steps: [
      {
        id: "channel-overwrite-allow",
        title: "1. Liberar acesso do bot ao canal privado",
        explanation:
          "Quando um canal privado nega \"Ver Canal\" para @everyone, adicione uma sobrescrita permitindo \"Ver Canal\" e \"Enviar Mensagens\" para o cargo do bot.",
        expectedResult: "O bot passa a enxergar o canal e o erro Missing Access (50001) é resolvido.",
        mockupKind: "discord_server_settings",
        mockupState: {
          screen: "channel_overwrites",
          fields: { botViewChannel: "inherit" },
        },
        demoActions: [
          { targetId: "ds-ow-view-allow", kind: "move", durationMs: 400 },
          { targetId: "ds-ow-view-allow", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "ds-ow-view-allow",
          action: "click",
          prompt: "Clique no botão verde (Permitir) em \"Ver Canal\" para o bot.",
          wrongHint: "Clique no ícone verde ✓ na linha \"Ver Canal\".",
        },
      },
      {
        id: "channel-simulator",
        title: "2. Simular permissão efetiva e fazer backup",
        explanation:
          "Use o Simulador Efetivo para conferir a combinação real (Base + Admin + @everyone + Cargos + Membro) e crie um Snapshot antes de alterações grandes.",
        expectedResult: "Você valida o acesso exato e mantém um ponto de restauração seguro.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "permissions_simulator" },
        demoActions: [
          { targetId: "pf-snapshot-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-snapshot-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-snapshot-btn",
          action: "click",
          prompt: "Clique em \"Criar snapshot agora\".",
          wrongHint: "Clique no botão \"Criar snapshot agora\" para registrar o estado atual.",
        },
      },
    ],
  },
  {
    id: "telegram-connect-bot",
    title: "Criar bot no Telegram (@BotFather), Privacy Mode e Grupo",
    description:
      "Crie seu bot no @BotFather, desative o Privacy Mode para ler mensagens em grupos, conecte ao Painefy e promova o bot a administrador.",
    category: "comunidades",
    platform: "telegram",
    relatedRoute: ROUTES.comunidades,
    prerequisites: ["Conta no Telegram"],
    difficulty: "iniciante",
    interfaceVersion: "Telegram Bot API · @BotFather",
    tags: ["telegram", "botfather", "newbot", "setprivacy", "grupo", "admin", "webhook"],
    steps: [
      {
        id: "tg-newbot",
        title: "1. Criar bot com /newbot no @BotFather",
        explanation:
          "Abra o chat oficial @BotFather no Telegram, envie /newbot, escolha o nome de exibição e o @username terminando em \"bot\".",
        expectedResult: "O @BotFather gera e exibe o HTTP API Token do seu bot.",
        mockupKind: "telegram_botfather",
        mockupState: {
          screen: "chat",
          fields: { commandSent: "", privacyDisabled: false },
        },
        demoActions: [
          { targetId: "tg-bf-input", kind: "move", durationMs: 350 },
          { targetId: "tg-bf-input", kind: "type", value: "/newbot", durationMs: 650 },
          { targetId: "tg-bf-send", kind: "move", durationMs: 300 },
          { targetId: "tg-bf-send", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "tg-bf-send",
          action: "click",
          prompt: "Clique em \"Enviar\" no chat simulado do @BotFather para executar /newbot.",
          wrongHint: "Clique no botão azul de enviar mensagem no rodapé do chat do @BotFather.",
        },
      },
      {
        id: "tg-setprivacy",
        title: "2. Desativar Privacy Mode (/setprivacy → Disable)",
        explanation:
          "Envie /setprivacy no @BotFather, selecione o bot e clique em \"Disable\" para que o bot receba mensagens normais de grupos (não apenas comandos).",
        expectedResult: "Privacy Mode fica desativado. Se o bot já estava no grupo, remova e readicione.",
        mockupKind: "telegram_botfather",
        mockupState: {
          screen: "setprivacy",
          fields: { privacyDisabled: false },
        },
        demoActions: [
          { targetId: "tg-bf-disable-btn", kind: "move", durationMs: 400 },
          { targetId: "tg-bf-disable-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "tg-bf-disable-btn",
          action: "click",
          prompt: "Clique no botão \"Disable\" no teclado do @BotFather.",
          wrongHint: "Selecione a opção \"Disable\" exibida abaixo da mensagem do @BotFather.",
        },
      },
      {
        id: "tg-connect-painefy",
        title: "3. Colar o token no Painefy e promover no grupo",
        explanation:
          "Cole o token em Comunidades → Adicionar comunidade → Telegram. Depois adicione o bot ao seu grupo e promova-o a Administrador.",
        expectedResult: "O webhook oficial do Telegram é registrado e validado automaticamente.",
        mockupKind: "painefy_surface",
        mockupState: {
          screen: "connect_telegram",
          fields: { token: "" },
        },
        demoActions: [
          { targetId: "pf-tg-token-input", kind: "move", durationMs: 350 },
          { targetId: "pf-tg-token-input", kind: "type", value: "123456:ABCDemoToken", durationMs: 750 },
          { targetId: "pf-tg-connect-btn", kind: "move", durationMs: 350 },
          { targetId: "pf-tg-connect-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-tg-connect-btn",
          action: "click",
          prompt: "Clique em \"Conectar bot Telegram\".",
          wrongHint: "Clique no botão azul \"Conectar bot Telegram\".",
        },
        guided: {
          tourId: "communities-add-btn",
          route: ROUTES.comunidades,
          title: "Conectar Telegram",
          description: "Clique em \"Adicionar comunidade\" e selecione a aba Telegram para colar seu token do @BotFather.",
          advanceOnClick: true,
        },
      },
    ],
  },
  {
    id: "commands-setup",
    title: "Criar comandos, variáveis e sincronizar Slash Commands",
    description:
      "Crie comandos como !regras ou /vip com resposta dinâmica e sincronize no Discord e no menu do Telegram.",
    category: "comandos",
    platform: "geral",
    relatedRoute: ROUTES.comandos,
    prerequisites: ["Pelo menos uma comunidade conectada"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy v1",
    tags: ["comandos", "slash commands", "telegram", "variaveis", "trigger"],
    steps: [
      {
        id: "cmd-create",
        title: "1. Preencher gatilho e resposta",
        explanation:
          "Informe o gatilho sem espaços (ex.: regras), a comunidade de destino e o texto da resposta. Você pode usar variáveis como {{user}}.",
        expectedResult: "O comando é salvo e sincronizado na plataforma.",
        mockupKind: "painefy_surface",
        mockupState: {
          screen: "commands",
          fields: { trigger: "", response: "" },
        },
        demoActions: [
          { targetId: "pf-cmd-trigger", kind: "move", durationMs: 350 },
          { targetId: "pf-cmd-trigger", kind: "type", value: "regras", durationMs: 550 },
          { targetId: "pf-cmd-response", kind: "move", durationMs: 350 },
          { targetId: "pf-cmd-response", kind: "type", value: "Olá {{user}}, confira as regras fixadas!", durationMs: 850 },
          { targetId: "pf-cmd-save", kind: "move", durationMs: 350 },
          { targetId: "pf-cmd-save", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "pf-cmd-save",
          action: "click",
          prompt: "Clique em \"Criar e sincronizar comando\" na simulação.",
          wrongHint: "Clique no botão azul \"Criar e sincronizar comando\".",
        },
        guided: {
          tourId: "commands-new-btn",
          route: ROUTES.comandos,
          title: "Novo comando",
          description: "Use este botão para abrir o formulário de criação de comando e sincronização automática.",
          advanceOnClick: true,
        },
      },
    ],
  },
  {
    id: "automations-setup",
    title: "Configurar automações (boas-vindas, anti-spam e cargos)",
    description:
      "Crie regras automáticas para dar boas-vindas, bloquear links/spam e atribuir cargos em entrada ou por botão.",
    category: "automacoes",
    platform: "geral",
    relatedRoute: ROUTES.automacoes,
    prerequisites: ["Comunidade conectada", "No Discord, cargo do bot acima do cargo atribuído"],
    difficulty: "intermediario",
    interfaceVersion: "Painefy v1",
    tags: ["automacoes", "boas-vindas", "anti-spam", "cargos", "gatilhos"],
    steps: [
      {
        id: "auto-rule",
        title: "1. Escolher gatilho e ação segura",
        explanation:
          "Selecione o evento disparador (ex.: Membro entrou ou Mensagem recebida) e adicione ações como enviar boas-vindas, aplicar timeout ou atribuir cargo.",
        expectedResult: "A automação passa a executar em tempo real pelo worker.",
        mockupKind: "painefy_surface",
        mockupState: {
          screen: "automations",
          fields: { trigger: "member_joined", action: "send_welcome" },
        },
        demoActions: [
          { targetId: "pf-auto-trigger", kind: "move", durationMs: 350 },
          { targetId: "pf-auto-trigger", kind: "select", value: "member_joined", durationMs: 400 },
          { targetId: "pf-auto-save", kind: "move", durationMs: 350 },
          { targetId: "pf-auto-save", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-auto-save",
          action: "click",
          prompt: "Clique em \"Ativar automação\" no mockup.",
          wrongHint: "Clique no botão azul \"Ativar automação\".",
        },
        guided: {
          tourId: "automations-new-btn",
          route: ROUTES.automacoes,
          title: "Criar automação",
          description: "Clique aqui para configurar gatilhos de entrada, anti-spam ou cargos automáticos.",
          advanceOnClick: true,
        },
      },
    ],
  },
  {
    id: "flows-visual-setup",
    title: "Criar, simular e publicar Fluxos Visuais",
    description:
      "Monte fluxos passo a passo com perguntas, condições, variáveis, webhooks HMAC, simulador e publicação.",
    category: "fluxos",
    platform: "geral",
    relatedRoute: ROUTES.fluxos,
    prerequisites: ["Comunidade conectada"],
    difficulty: "intermediario",
    interfaceVersion: "Painefy Fluxos v1",
    tags: ["fluxos", "condicoes", "variaveis", "webhook", "simulador", "publicar"],
    steps: [
      {
        id: "flow-build-test",
        title: "1. Editar passos, testar no simulador e publicar",
        explanation:
          "Adicione passos de Mensagem, Pergunta ou Condição, conecte as saídas, valide no Simulador de Chat e clique em \"Publicar e Ativar\".",
        expectedResult: "O fluxo fica ativo e pronto para responder membros no Discord e Telegram.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "flows" },
        demoActions: [
          { targetId: "pf-flow-simulate", kind: "move", durationMs: 400 },
          { targetId: "pf-flow-simulate", kind: "click", durationMs: 450 },
          { targetId: "pf-flow-publish", kind: "move", durationMs: 400 },
          { targetId: "pf-flow-publish", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-flow-simulate",
          action: "click",
          prompt: "Clique em \"Testar no simulador\" primeiro antes de publicar.",
          wrongHint: "Clique no botão \"Testar no simulador\" no mockup do editor de fluxos.",
        },
        guided: {
          tourId: "flows-new-btn",
          route: ROUTES.fluxos,
          title: "Novo fluxo ou modelo pronto",
          description: "Comece por um fluxo em branco, um modelo pronto ou gere um rascunho com IA.",
          advanceOnClick: true,
        },
      },
    ],
  },
  {
    id: "inbox-workflow",
    title: "Atender membros no Inbox (arquivos, respostas citadas e IA)",
    description:
      "Responda canais por categoria, cite mensagens, envie imagens/arquivos pelo clipe e use sugestões de resposta por IA.",
    category: "inbox",
    platform: "geral",
    relatedRoute: ROUTES.inbox,
    prerequisites: ["Comunidade conectada com canal sincronizado"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy Inbox v1",
    tags: ["inbox", "responder", "arquivos", "anexo", "clipe", "citar", "ia"],
    steps: [
      {
        id: "inbox-reply-attach",
        title: "1. Enviar resposta e anexos por categoria",
        explanation:
          "Selecione o canal dentro da categoria correta na esquerda, use o clipe (ou Ctrl+V) para anexar até 5 arquivos (10 MB cada) ou clique na varinha de IA para sugerir resposta.",
        expectedResult: "A mensagem e os arquivos chegam diretamente no Discord ou Telegram.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "inbox", fields: { draft: "" } },
        demoActions: [
          { targetId: "pf-inbox-attach", kind: "move", durationMs: 350 },
          { targetId: "pf-inbox-attach", kind: "highlight", durationMs: 400 },
          { targetId: "pf-inbox-input", kind: "move", durationMs: 350 },
          { targetId: "pf-inbox-input", kind: "type", value: "Olá! Já estou verificando seu pedido.", durationMs: 850 },
          { targetId: "pf-inbox-send", kind: "move", durationMs: 350 },
          { targetId: "pf-inbox-send", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "pf-inbox-send",
          action: "click",
          prompt: "Clique no botão azul de enviar no mockup do Inbox.",
          wrongHint: "Clique no botão circular azul de envio à direita do campo de texto.",
        },
        guided: {
          tourId: "inbox-list",
          route: ROUTES.inbox,
          title: "Lista de canais por categoria",
          description: "Escolha um servidor e abra a categoria desejada para ver apenas os canais dela.",
        },
      },
    ],
  },
  {
    id: "members-crm",
    title: "Localizar membros, usar tags/notas, moderar e exportar LGPD",
    description:
      "Gerencie perfis unificados no CRM da comunidade, aplique moderação segura e exporte dados conforme a LGPD.",
    category: "membros",
    platform: "geral",
    relatedRoute: ROUTES.membros,
    prerequisites: ["Membros sincronizados no workspace"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy CRM v1",
    tags: ["membros", "crm", "tags", "notas", "moderar", "ban", "mute", "lgpd", "exportar"],
    steps: [
      {
        id: "crm-tag-moderate",
        title: "1. Organizar tags e moderar com segurança",
        explanation:
          "Busque o membro pelo nome/@usuário, adicione tags (ex.: VIP, Suporte), notas internas e, quando necessário, aplique Timeout, Kick ou Ban registrados em auditoria.",
        expectedResult: "O histórico completo e ações ficam documentados no workspace.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "members", fields: { tag: "" } },
        demoActions: [
          { targetId: "pf-member-tag-input", kind: "move", durationMs: 350 },
          { targetId: "pf-member-tag-input", kind: "type", value: "vip", durationMs: 500 },
          { targetId: "pf-member-save", kind: "move", durationMs: 350 },
          { targetId: "pf-member-save", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "pf-member-save",
          action: "click",
          prompt: "Clique em \"Salvar ficha\" no mockup do CRM.",
          wrongHint: "Clique no botão \"Salvar ficha\".",
        },
        guided: {
          tourId: "members-search",
          route: ROUTES.membros,
          title: "Busca de membros",
          description: "Pesquise rapidamente qualquer membro de Discord ou Telegram conectado ao workspace.",
        },
      },
    ],
  },
  {
    id: "tickets-workflow",
    title: "Abrir, acompanhar e encerrar Tickets",
    description:
      "Gerencie chamados abertos por membros via !ticket ou pelo painel até o encerramento.",
    category: "tickets",
    platform: "geral",
    relatedRoute: ROUTES.tickets,
    prerequisites: ["Comunidade conectada"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy Tickets v1",
    tags: ["tickets", "chamado", "suporte", "encerrar", "abrir ticket"],
    steps: [
      {
        id: "ticket-manage",
        title: "1. Acompanhar e encerrar chamado",
        explanation:
          "Membros podem digitar !ticket no Discord ou abrir via fluxo. No painel, filtre por Abertos, atenda pelo Inbox e clique em \"Encerrar ticket\" ao concluir.",
        expectedResult: "O ticket muda para Fechado e mantém o histórico preservado.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "tickets" },
        demoActions: [
          { targetId: "pf-ticket-close-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-ticket-close-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-ticket-close-btn",
          action: "click",
          prompt: "Clique em \"Encerrar ticket\" no chamado simulado.",
          wrongHint: "Clique no botão \"Encerrar ticket\".",
        },
        guided: {
          tourId: "tickets-header",
          route: ROUTES.tickets,
          title: "Central de Tickets",
          description: "Aqui você acompanha chamados abertos, responsáveis e encerra atendimentos concluídos.",
        },
      },
    ],
  },
  {
    id: "server-builder-ai",
    title: "Montar estrutura de servidor com Templates ou IA",
    description:
      "Escolha um template por nicho ou gere com IA, simule as alterações sem risco, aprove e aplique com opção de desfazer.",
    category: "servidor",
    platform: "geral",
    relatedRoute: ROUTES.servidor,
    prerequisites: ["Comunidade conectada", "Chave de IA BYOK (opcional para geração livre)"],
    difficulty: "intermediario",
    interfaceVersion: "Painefy Montador IA v1",
    tags: ["montador", "servidor", "template", "blueprint", "simular", "desfazer"],
    steps: [
      {
        id: "builder-simulate-apply",
        title: "1. Selecionar modelo e simular antes de aplicar",
        explanation:
          "Nunca aplicamos mudanças cegas: escolha um modelo pronto ou gere por IA, clique em \"Simular plano\" para conferir categorias, canais e cargos, e então aprove.",
        expectedResult: "As categorias e canais são criados de forma idempotente e com opção de desfazer.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "server_builder" },
        demoActions: [
          { targetId: "pf-builder-simulate", kind: "move", durationMs: 400 },
          { targetId: "pf-builder-simulate", kind: "click", durationMs: 450 },
          { targetId: "pf-builder-approve", kind: "move", durationMs: 400 },
          { targetId: "pf-builder-approve", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-builder-simulate",
          action: "click",
          prompt: "Clique em \"Simular alterações\" primeiro.",
          wrongHint: "Clique no botão \"Simular alterações\" para pré-visualizar o plano.",
        },
        guided: {
          tourId: "builder-header",
          route: ROUTES.servidor,
          title: "Montador IA",
          description: "Selecione a comunidade e escolha entre Modelos Prontos, Gerar com IA ou Importar JSON.",
        },
      },
    ],
  },
  {
    id: "integrations-byok-ai",
    title: "Configurar chave própria de IA (BYOK) e orçamento mensal",
    description:
      "Conecte Anthropic, OpenAI ou Google Gemini com a sua própria chave criptografada (AES-256-GCM) e defina limite mensal de segurança.",
    category: "ia_integracoes",
    platform: "geral",
    relatedRoute: ROUTES.configuracoesIa,
    prerequisites: ["Chave de API ativa na Anthropic, OpenAI ou Google AI Studio"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy BYOK v1",
    tags: ["ia", "byok", "chave api", "openai", "anthropic", "gemini", "orcamento"],
    steps: [
      {
        id: "byok-save",
        title: "1. Informar provedor, chave e teto mensal",
        explanation:
          "O Painefy não cobra nem usa IA própria: sua chave é cifrada com AES-256-GCM e apenas os 4 últimos caracteres ficam visíveis. Defina um teto mensal para receber alertas aos 80% e travar aos 100%.",
        expectedResult: "Recursos de sugestão, tradução, moderação e Montador IA ficam disponíveis.",
        mockupKind: "painefy_surface",
        mockupState: {
          screen: "byok_ai",
          fields: { provider: "openai", key: "", budget: "500" },
        },
        demoActions: [
          { targetId: "pf-byok-key-input", kind: "move", durationMs: 350 },
          { targetId: "pf-byok-key-input", kind: "type", value: "sk-demo-chave-ficticia-9999", durationMs: 750 },
          { targetId: "pf-byok-save", kind: "move", durationMs: 350 },
          { targetId: "pf-byok-save", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "pf-byok-save",
          action: "click",
          prompt: "Clique em \"Salvar chave criptografada\" na simulação.",
          wrongHint: "Clique no botão azul \"Salvar chave criptografada\".",
        },
        guided: {
          tourId: "ai-settings-header",
          route: ROUTES.configuracoesIa,
          title: "Configurações de IA (BYOK)",
          description: "Aqui você conecta e testa sua chave própria com limite mensal.",
        },
      },
    ],
  },
  {
    id: "integrations-webhooks",
    title: "Criar Chaves de API v1, Webhooks HMAC e Servidor MCP",
    description:
      "Gere chaves de API com escopos mínimos, configure webhooks assinados com HMAC-SHA256 e integre Claude/Cursor via MCP.",
    category: "ia_integracoes",
    platform: "geral",
    relatedRoute: ROUTES.configuracoesWebhooks,
    prerequisites: ["Papel de Admin ou Owner no workspace", "Plano Criador ou Pro para Webhooks/MCP"],
    difficulty: "avancado",
    interfaceVersion: "Painefy API v1 & MCP",
    tags: ["api", "webhooks", "hmac", "ssrf", "mcp", "desenvolvedores", "claude", "cursor"],
    steps: [
      {
        id: "webhook-create-test",
        title: "1. Cadastrar URL HTTPS e testar assinatura HMAC",
        explanation:
          "Informe uma URL pública HTTPS (IPs privados são bloqueados contra SSRF), selecione os eventos desejados e use \"Testar entrega\" para validar a assinatura X-Painefy-Signature.",
        expectedResult: "O endpoint recebe o evento assinado com HMAC-SHA256.",
        mockupKind: "painefy_surface",
        mockupState: {
          screen: "webhooks",
          fields: { url: "" },
        },
        demoActions: [
          { targetId: "pf-wh-url-input", kind: "move", durationMs: 350 },
          { targetId: "pf-wh-url-input", kind: "type", value: "https://api.exemplo.com/webhook", durationMs: 800 },
          { targetId: "pf-wh-test-btn", kind: "move", durationMs: 350 },
          { targetId: "pf-wh-test-btn", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "pf-wh-test-btn",
          action: "click",
          prompt: "Clique em \"Criar e testar webhook\" no mockup.",
          wrongHint: "Clique no botão \"Criar e testar webhook\".",
        },
        guided: {
          tourId: "webhooks-header",
          route: ROUTES.configuracoesWebhooks,
          title: "Webhooks & Integrações",
          description: "Cadastre URLs HTTPS públicas, gerencie entregas e valide a assinatura HMAC.",
        },
      },
    ],
  },
  {
    id: "settings-security-team",
    title: "Equipe (RBAC), 2FA, Auditoria e Retenção LGPD",
    description:
      "Convide membros com papéis granulares, ative autenticação em dois fatores (2FA), consulte logs imutáveis e defina retenção de dados.",
    category: "configuracoes",
    platform: "geral",
    relatedRoute: ROUTES.configuracoesSeguranca,
    prerequisites: ["Conta autenticada no Painefy"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy Segurança v1",
    tags: ["equipe", "rbac", "2fa", "totp", "auditoria", "retencao", "lgpd", "seguranca"],
    steps: [
      {
        id: "security-2fa-rbac",
        title: "1. Proteger conta com 2FA e papéis RBAC",
        explanation:
          "Em Configurações → Segurança ative o 2FA (TOTP) com QR Code; em Equipe convide moderadores/atendentes sem dar acesso de Admin desnecessário; e em Privacidade ajuste o prazo de expurgo.",
        expectedResult: "Seu workspace fica protegido com mínimo privilégio e conformidade LGPD.",
        mockupKind: "painefy_surface",
        mockupState: {
          screen: "security_2fa",
          fields: { totpEnabled: false },
        },
        demoActions: [
          { targetId: "pf-2fa-enable-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-2fa-enable-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-2fa-enable-btn",
          action: "click",
          prompt: "Clique em \"Ativar 2FA (TOTP)\" na simulação.",
          wrongHint: "Clique no botão azul \"Ativar 2FA (TOTP)\".",
        },
        guided: {
          tourId: "settings-nav",
          route: ROUTES.configuracoesSeguranca,
          title: "Navegação de Segurança e Privacidade",
          description: "Alterne aqui entre Equipe, Segurança (2FA), Auditoria e Privacidade LGPD.",
        },
      },
    ],
  },
  {
    id: "discord-intents-setup",
    title: "Configurar Privileged Gateway Intents no Discord Developer Portal",
    description:
      "Ative Server Members Intent e Message Content Intent no seu bot próprio para liberar Inbox em tempo real, comandos e automações (evita erro WS 4014).",
    category: "permissoes",
    platform: "discord",
    relatedRoute: ROUTES.comunidades,
    prerequisites: ["Aplicação de bot criada no Discord Developer Portal"],
    difficulty: "iniciante",
    interfaceVersion: "Discord Developer Portal (2026) · Painefy v1",
    tags: ["intents", "4014", "message content", "server members", "bot proprio", "developer portal"],
    steps: [
      {
        id: "intents-toggle-portal",
        title: "1. Habilitar Server Members e Message Content Intents",
        explanation:
          "No Discord Developer Portal → Bot → Privileged Gateway Intents, ative Server Members Intent e Message Content Intent e salve as alterações.",
        expectedResult: "O bot próprio passa a receber mensagens, comandos de prefixo e eventos de entrada/saída via Gateway.",
        mockupKind: "discord_dev_portal",
        mockupState: {
          screen: "bot",
          fields: { membersIntent: false, contentIntent: false },
        },
        demoActions: [
          { targetId: "dev-intent-members", kind: "move", durationMs: 400 },
          { targetId: "dev-intent-members", kind: "toggle", durationMs: 350 },
          { targetId: "dev-intent-content", kind: "move", durationMs: 400 },
          { targetId: "dev-intent-content", kind: "toggle", durationMs: 350 },
        ],
        interactive: {
          targetId: "dev-intent-content",
          action: "toggle",
          prompt: "Ative o switch \"Message Content Intent\" no mockup.",
          wrongHint: "Clique na opção \"Message Content Intent\" dentro do mockup do Bot.",
        },
      },
    ],
  },
  {
    id: "bots-reconnect-recovery",
    title: "Reconectar bot offline ou atualizar token com segurança",
    description:
      "Saiba como revalidar webhooks Telegram, ressincronizar canais Discord e trocar tokens expirados sem perder histórico ou canais configurados.",
    category: "comunidades",
    platform: "geral",
    relatedRoute: ROUTES.comunidades,
    prerequisites: ["Comunidade já cadastrada no workspace"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy Multi-Bot v1",
    tags: ["reconectar", "offline", "verificar de novo", "token expirado", "recuperacao"],
    steps: [
      {
        id: "reconnect-verify-step",
        title: "1. Revalidar conexão e ressincronizar estrutura",
        explanation:
          "Em Comunidades, clique em \"Verificar de novo\". O Painefy usa o bot configurado (oficial, próprio ou Telegram) para validar acesso, canais e registrar o status real.",
        expectedResult: "Canais são atualizados e os avisos resolvidos desaparecem.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "bot_reconnect" },
        demoActions: [
          { targetId: "pf-reconnect-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-reconnect-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-reconnect-btn",
          action: "click",
          prompt: "Clique em \"Verificar de novo / Reconectar bot\" no mockup.",
          wrongHint: "Clique no botão azul \"Verificar de novo / Reconectar bot\".",
        },
        guided: {
          tourId: "communities-list",
          route: ROUTES.comunidades,
          title: "Ações de reconexão da comunidade",
          description: "Use Verificar de novo no card da comunidade para revalidar conexão e canais.",
        },
      },
    ],
  },
  {
    id: "messaging-multi-bot",
    title: "Enviar mensagens pelo bot configurado (Oficial vs. Próprio)",
    description:
      "Entenda como Inbox, Outbox, Comandos, Automações e Tickets enviam mensagens respeitando a identidade exata do bot da comunidade sem fallback silencioso.",
    category: "inbox",
    platform: "discord",
    relatedRoute: ROUTES.inbox,
    prerequisites: ["Servidor Discord conectado com bot ativo"],
    difficulty: "intermediario",
    interfaceVersion: "Painefy Multi-Bot v1",
    tags: ["enviar mensagem", "multi-bot", "bot proprio", "outbox", "inbox"],
    steps: [
      {
        id: "messaging-send-check",
        title: "1. Enviar mensagem usando o bot da comunidade",
        explanation:
          "Toda resposta no Inbox, comando, fluxo ou ticket resolve estritamente o token da comunidade. Se um bot próprio estiver desconectado, o envio bloqueia com aviso claro sem usar o bot oficial escondido.",
        expectedResult: "Os membros veem a resposta vinda exatamente do bot configurado no servidor.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "inbox", fields: { draft: "" } },
        demoActions: [
          { targetId: "pf-inbox-input", kind: "move", durationMs: 350 },
          { targetId: "pf-inbox-input", kind: "type", value: "Mensagem enviada pelo seu bot!", durationMs: 750 },
          { targetId: "pf-inbox-send", kind: "move", durationMs: 350 },
          { targetId: "pf-inbox-send", kind: "click", durationMs: 400 },
        ],
        interactive: {
          targetId: "pf-inbox-send",
          action: "click",
          prompt: "Clique em Enviar para simular a entrega pelo bot da comunidade.",
          wrongHint: "Clique no botão azul de envio no compositor simulado.",
        },
      },
    ],
  },
  {
    id: "config-test-guide",
    title: "Testar configurações com um clique (Simulação e Teste Real)",
    description:
      "Valide comandos, automações, webhooks, fluxos e bots usando primeiro a simulação sem efeitos reais e depois o teste real controlado.",
    category: "configuracoes",
    platform: "geral",
    relatedRoute: ROUTES.automacoes,
    prerequisites: ["Pelo menos uma regra, comando, fluxo ou bot configurado"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy Config Tester v1",
    tags: ["testar configuracao", "simulacao", "dry-run", "teste real", "validar"],
    steps: [
      {
        id: "test-dry-run-step",
        title: "1. Executar simulação segura (Dry-Run)",
        explanation:
          "Clique em \"Testar configuração\" para simular eventos sintéticos e conferir condições e ações previstas sem enviar mensagens reais nem disparar webhooks.",
        expectedResult: "Você confirma toda a lógica antes de impactar qualquer membro.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "config_test" },
        demoActions: [
          { targetId: "pf-test-dry-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-test-dry-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-test-dry-btn",
          action: "click",
          prompt: "Clique em \"Simular novamente (Sem efeitos reais)\".",
          wrongHint: "Clique no botão de simulação sem efeitos reais.",
        },
      },
      {
        id: "test-real-controlled-step",
        title: "2. Executar teste real controlado (opcional)",
        explanation:
          "Após aprovar a simulação, selecione uma comunidade e canal autorizado, marque a confirmação explícita e clique em \"Executar teste real\" para validar a entrega ao vivo.",
        expectedResult: "Um registro auditável confirma entrega e permissões em tempo real.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "config_test" },
        demoActions: [
          { targetId: "pf-test-real-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-test-real-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-test-real-btn",
          action: "click",
          prompt: "Clique em \"Executar teste real controlado\" no mockup.",
          wrongHint: "Clique no botão azul \"Executar teste real controlado\".",
        },
      },
    ],
  },
  {
    id: "bots-monitoring",
    title: "Monitorar saúde, latência, eventos e alertas dos bots",
    description:
      "Acompanhe status real (Online, Offline, Reconectando, Erro de autenticação), fila pendente, latência Gateway, conflitos e histórico completo.",
    category: "permissoes",
    platform: "geral",
    relatedRoute: ROUTES.comunidadesMonitoramento,
    prerequisites: ["Comunidade conectada no Painefy"],
    difficulty: "intermediario",
    interfaceVersion: "Painefy Monitoramento v1",
    tags: ["monitoramento", "saude", "latencia", "alertas", "historico", "worker", "offline"],
    steps: [
      {
        id: "monitoring-audit-step",
        title: "1. Inspecionar telemetria e auditar bot ao vivo",
        explanation:
          "Em Comunidades → Monitoramento veja latência, eventos processados, falhas 24h, permissões, intents e cliques em \"Auditar agora\" ou \"Testar configuração\".",
        expectedResult: "Qualquer desconexão, rate limit ou token inválido é identificado imediatamente.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "bots_monitoring" },
        demoActions: [
          { targetId: "pf-mon-audit-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-mon-audit-btn", kind: "click", durationMs: 450 },
          { targetId: "pf-mon-test-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-mon-test-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-mon-audit-btn",
          action: "click",
          prompt: "Clique em \"Auditar agora\" no painel de monitoramento simulado.",
          wrongHint: "Clique no botão \"Auditar agora\" à esquerda.",
        },
        guided: {
          tourId: "monitoring-worker-card",
          route: ROUTES.comunidadesMonitoramento,
          title: "Status do Worker Multi-Bot",
          description: "Aqui você vê se o Worker está online, quantas sessões Gateway estão conectadas e a latência média.",
        },
      },
    ],
  },
  {
    id: "common-errors-troubleshooting",
    title: "Corrigir erros frequentes (401, 4014, 50013, 50001 e Hierarquia)",
    description:
      "Guia interativo para diagnosticar rapidamente os códigos mais comuns do Discord e Telegram com ação direta em cada tela.",
    category: "permissoes",
    platform: "geral",
    relatedRoute: ROUTES.comunidades,
    prerequisites: ["Comunidade configurada"],
    difficulty: "iniciante",
    interfaceVersion: "Painefy Ajuda Contextual v1",
    tags: ["erro", "401", "4014", "50013", "50001", "setprivacy", "missing permissions", "missing access"],
    steps: [
      {
        id: "errors-diagnose-step",
        title: "1. Identificar código e abrir correção guiada",
        explanation:
          "Todo alerta ou falha de teste exibe o código exato (401 token inválido, 4014 intents, 50013 permissão ausente, 50001 sem acesso, role_hierarchy) e o botão \"Me ensine a corrigir\".",
        expectedResult: "Você vai direto para a etapa que resolve o bloqueio sem tentar no escuro.",
        mockupKind: "painefy_surface",
        mockupState: { screen: "common_errors" },
        demoActions: [
          { targetId: "pf-err-fix-btn", kind: "move", durationMs: 400 },
          { targetId: "pf-err-fix-btn", kind: "click", durationMs: 450 },
        ],
        interactive: {
          targetId: "pf-err-fix-btn",
          action: "click",
          prompt: "Clique em \"Me ensine a corrigir\" para simular o atalho contextual.",
          wrongHint: "Clique no botão azul \"Me ensine a corrigir\".",
        },
      },
    ],
  },
] as const;

export function getTutorialById(
  id: string | null | undefined
): TutorialDefinition | null {
  if (!id) return null;
  return TUTORIAL_REGISTRY.find((t) => t.id === id) ?? null;
}

const PORTUGUESE_SEARCH_STOPWORDS = new Set([
  "a",
  "ao",
  "aos",
  "as",
  "com",
  "como",
  "consegue",
  "consigo",
  "da",
  "das",
  "de",
  "do",
  "dos",
  "e",
  "em",
  "esta",
  "eu",
  "fazer",
  "meu",
  "minha",
  "na",
  "nao",
  "nas",
  "no",
  "nos",
  "o",
  "os",
  "ou",
  "para",
  "por",
  "porque",
  "pra",
  "qual",
  "que",
  "se",
  "seu",
  "sua",
  "um",
  "uma",
]);

function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function searchTutorials(options: {
  query?: string;
  platform?: TutorialPlatform | "all";
  category?: TutorialCategory | "all";
  difficulty?: TutorialDifficulty | "all";
}): TutorialDefinition[] {
  const rawTokens = normalizeSearchText(options.query ?? "")
    .split(/[^a-z0-9_]+/)
    .filter(Boolean);
  const meaningfulTokens = rawTokens.filter(
    (tk) => tk.length >= 2 && !PORTUGUESE_SEARCH_STOPWORDS.has(tk)
  );
  const tokens = meaningfulTokens.length > 0 ? meaningfulTokens : rawTokens;

  const filtered = TUTORIAL_REGISTRY.filter((tut) => {
    if (
      options.platform &&
      options.platform !== "all" &&
      tut.platform !== options.platform
    ) {
      return false;
    }
    if (
      options.category &&
      options.category !== "all" &&
      tut.category !== options.category
    ) {
      return false;
    }
    if (
      options.difficulty &&
      options.difficulty !== "all" &&
      tut.difficulty !== options.difficulty
    ) {
      return false;
    }
    return true;
  });

  if (tokens.length === 0) {
    return filtered;
  }

  const normalizedQuery = normalizeSearchText(options.query ?? "");

  const scored = filtered
    .map((tut) => {
      const titleNorm = normalizeSearchText(tut.title);
      const tagsNorm = tut.tags.map(normalizeSearchText);
      const bodyNorm = normalizeSearchText(
        [
          tut.description,
          tut.category,
          tut.platform,
          ...tut.steps.map((s) => `${s.title} ${s.explanation}`),
        ].join(" ")
      );
      const fullHaystack = `${titleNorm} ${tagsNorm.join(" ")} ${bodyNorm}`;

      let matched = 0;
      let score = 0;

      for (const tk of tokens) {
        if (!fullHaystack.includes(tk)) continue;
        matched += 1;
        if (titleNorm.includes(tk)) score += 6;
        if (tagsNorm.some((tag) => tag.includes(tk))) score += 5;
        if (bodyNorm.includes(tk)) score += 2;
      }

      if (normalizedQuery.length >= 4) {
        if (titleNorm.includes(normalizedQuery)) score += 15;
        if (tagsNorm.some((tag) => normalizedQuery.includes(tag))) score += 12;
      }

      return { tut, matched, score };
    })
    .filter((item) => item.matched === tokens.length);

  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.tut);
}

export function getTutorialsForRoute(pathname: string): TutorialDefinition[] {
  return TUTORIAL_REGISTRY.filter(
    (t) =>
      pathname === t.relatedRoute ||
      pathname.startsWith(`${t.relatedRoute}/`) ||
      (pathname.includes("/permissoes") && t.category === "permissoes")
  );
}
