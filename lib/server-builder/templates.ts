import type { BlueprintV1 } from "@/lib/server-builder/schema";

export interface NicheTemplate {
  id: string;
  nome: string;
  categoria: string;
  descricao: string;
  platforms: Array<"discord" | "telegram">;
  highlights: string[];
  blueprint: BlueprintV1;
}

export const SERVER_BUILDER_TEMPLATES: NicheTemplate[] = [
  {
    id: "comunidade_geral",
    nome: "Comunidade de Criador / Geral",
    categoria: "Criadores",
    descricao:
      "Estrutura equilibrada com verificação por botão, menu de cargos, chat geral, fórum de ideias, voz temporária e tópicos para Telegram.",
    platforms: ["discord", "telegram"],
    highlights: ["Verificação por botão", "Menu de cargos", "Fórum de ideias", "Voz temporária"],
    blueprint: {
      version: "1",
      titulo: "Comunidade de Criador",
      discord: {
        roles: [
          {
            key: "role_mod",
            nome: "Moderador",
            cor: "#10b981",
            preset: "moderacao",
            hoist: true,
            mencionavel: false,
          },
          {
            key: "role_membro",
            nome: "Membro Verificado",
            cor: "#6366f1",
            preset: "membros",
            hoist: false,
            mencionavel: false,
          },
          {
            key: "role_avisos",
            nome: "Notificações",
            cor: "#f59e0b",
            preset: "somente_leitura",
            hoist: false,
            mencionavel: true,
          },
        ],
        categorias: [
          {
            key: "cat_inicio",
            nome: "Boas-vindas e Regras",
            privada: false,
            canais: [
              {
                key: "ch_regras",
                tipo: "texto",
                nome: "regras",
                topico: "Leia as regras e clique no botão para liberar o servidor.",
                modo_lento: 0,
                preset: "verificacao",
                limite_usuarios: 0,
              },
              {
                key: "ch_avisos",
                tipo: "anuncios",
                nome: "avisos",
                topico: "Novidades, lives e comunicados oficiais.",
                modo_lento: 0,
                preset: "somente_leitura",
                limite_usuarios: 0,
              },
              {
                key: "ch_cargos",
                tipo: "texto",
                nome: "escolha-seus-cargos",
                topico: "Pegue seus cargos de notificação e interesses.",
                modo_lento: 0,
                preset: "verificacao",
                limite_usuarios: 0,
              },
            ],
          },
          {
            key: "cat_convivio",
            nome: "Comunidade",
            privada: false,
            canais: [
              {
                key: "ch_geral",
                tipo: "texto",
                nome: "bate-papo",
                topico: "Conversa livre com respeito.",
                modo_lento: 5,
                preset: "membros",
                limite_usuarios: 0,
              },
              {
                key: "ch_ideias",
                tipo: "forum",
                nome: "sugestoes-e-ideias",
                topico: "Publique sugestões para novos conteúdos.",
                modo_lento: 15,
                preset: "membros",
                limite_usuarios: 0,
              },
              {
                key: "ch_lobby",
                tipo: "voz",
                nome: "Criar Sala de Voz",
                topico: "",
                modo_lento: 0,
                preset: "voz",
                limite_usuarios: 0,
              },
            ],
          },
          {
            key: "cat_staff",
            nome: "Moderação",
            privada: true,
            canais: [
              {
                key: "ch_staff_chat",
                tipo: "texto",
                nome: "staff-interno",
                topico: "Alinhamento privado da moderação.",
                modo_lento: 0,
                preset: "equipe_privado",
                limite_usuarios: 0,
              },
            ],
          },
        ],
        mensagens: [
          {
            canal_key: "ch_regras",
            tipo: "regras",
            conteudo:
              "Bem-vindo à comunidade! Mantenha o respeito, evite spam ou links não autorizados e clique abaixo para confirmar sua entrada.",
            botoes: [
              {
                label: "Aceitar regras e entrar",
                style: "success",
                role_key: "role_membro",
                action: "verify",
              },
            ],
          },
          {
            canal_key: "ch_cargos",
            tipo: "menu_cargos",
            conteudo: "Escolha quais notificações deseja receber no servidor:",
            botoes: [
              {
                label: "Receber avisos de novidades",
                style: "primary",
                role_key: "role_avisos",
                action: "toggle_role",
              },
            ],
          },
        ],
        configuracoes: {
          verificacao: "media",
          canal_sistema_key: "ch_avisos",
          notificacoes_padrao: "apenas_mencoes",
        },
        voz: {
          salas_temporarias: {
            canal_lobby_key: "ch_lobby",
            padrao_nome: "Sala de {user}",
            limite: 8,
          },
        },
        automacoes: [
          {
            template_id: "anti_spam",
            nome: "Proteção anti-spam no chat",
            params: { max_msgs: 6, interval_sec: 8 },
          },
        ],
        comandos: [
          {
            gatilho: "regras",
            resposta: "Confira todas as diretrizes no canal #regras.",
          },
        ],
      },
      telegram: {
        chat: {
          titulo: "Comunidade Oficial",
          descricao: "Espaço oficial para avisos, networking e discussões da comunidade.",
          texto_regras:
            "Regras da comunidade: 1) Respeito acima de tudo. 2) Sem spam ou correntes. 3) Dúvidas no tópico adequado.",
          mensagem_fixada:
            "Bem-vindo! Use /regras para consultar as diretrizes e acompanhe os tópicos fixados.",
          permissoes: "membros",
          topicos: [
            { nome: "Avisos e Novidades" },
            { nome: "Bate-papo Geral" },
            { nome: "Sugestões e Ideias" },
          ],
          comandos: [
            {
              gatilho: "regras",
              resposta: "Respeite os membros, evite spam e mantenha o foco nos tópicos.",
            },
            {
              gatilho: "ajuda",
              resposta: "Marque a moderação ou envie sua dúvida no tópico de suporte.",
            },
          ],
          boas_vindas: {
            texto: "Olá {user}! Seja bem-vindo ao grupo oficial.",
            captcha: true,
          },
        },
      },
      destrutivo: [],
    },
  },
  {
    id: "saas_suporte",
    nome: "Produto SaaS & Suporte",
    categoria: "Negócios",
    descricao:
      "Ideal para software, apps e assinaturas: canal de novidades, changelog, fórum de bugs, suporte com botão de ticket e FAQ no Telegram.",
    platforms: ["discord", "telegram"],
    highlights: ["Botão de abrir ticket", "Fórum de bugs", "Canal de anúncios", "Moderação privada"],
    blueprint: {
      version: "1",
      titulo: "Central de Produto & Suporte",
      discord: {
        roles: [
          {
            key: "role_suporte",
            nome: "Atendimento",
            cor: "#0ea5e9",
            preset: "moderacao",
            hoist: true,
            mencionavel: true,
          },
          {
            key: "role_cliente",
            nome: "Cliente",
            cor: "#22c55e",
            preset: "membros",
            hoist: false,
            mencionavel: false,
          },
        ],
        categorias: [
          {
            key: "cat_produto",
            nome: "Produto e Novidades",
            privada: false,
            canais: [
              {
                key: "ch_anuncios",
                tipo: "anuncios",
                nome: "novidades-e-changelog",
                topico: "Lançamentos, atualizações e status do produto.",
                modo_lento: 0,
                preset: "somente_leitura",
                limite_usuarios: 0,
              },
              {
                key: "ch_bemvindo",
                tipo: "texto",
                nome: "comece-aqui",
                topico: "Guia rápido e links úteis.",
                modo_lento: 0,
                preset: "verificacao",
                limite_usuarios: 0,
              },
            ],
          },
          {
            key: "cat_ajuda",
            nome: "Suporte e Feedback",
            privada: false,
            canais: [
              {
                key: "ch_ticket",
                tipo: "texto",
                nome: "abrir-atendimento",
                topico: "Clique no botão para falar com a equipe em um ticket privado.",
                modo_lento: 30,
                preset: "verificacao",
                limite_usuarios: 0,
              },
              {
                key: "ch_duvidas",
                tipo: "forum",
                nome: "duvidas-e-bugs",
                topico: "Descreva seu caso com prints para receber resposta rápida.",
                modo_lento: 10,
                preset: "membros",
                limite_usuarios: 0,
              },
              {
                key: "ch_showcase",
                tipo: "texto",
                nome: "comunidade-geral",
                topico: "Troca de experiências entre clientes.",
                modo_lento: 5,
                preset: "membros",
                limite_usuarios: 0,
              },
            ],
          },
          {
            key: "cat_interno",
            nome: "Equipe Interna",
            privada: true,
            canais: [
              {
                key: "ch_triagem",
                tipo: "texto",
                nome: "triagem-suporte",
                topico: "Alertas internos de tickets e incidentes.",
                modo_lento: 0,
                preset: "equipe_privado",
                limite_usuarios: 0,
              },
            ],
          },
        ],
        mensagens: [
          {
            canal_key: "ch_bemvindo",
            tipo: "boas_vindas",
            conteudo:
              "Bem-vindo à comunidade oficial! Confirme seu acesso clicando no botão abaixo para participar dos canais de suporte e feedback.",
            botoes: [
              {
                label: "Confirmar acesso",
                style: "success",
                role_key: "role_cliente",
                action: "verify",
              },
            ],
          },
          {
            canal_key: "ch_ticket",
            tipo: "embed",
            conteudo:
              "Precisa de ajuda com conta, faturamento ou erro técnico? Clique abaixo para abrir um chamado privado com nosso time.",
            botoes: [
              {
                label: "Abrir ticket de suporte",
                style: "primary",
                action: "ticket",
              },
            ],
          },
        ],
        configuracoes: {
          verificacao: "media",
          canal_sistema_key: "ch_anuncios",
          notificacoes_padrao: "apenas_mencoes",
        },
        automacoes: [
          {
            template_id: "anti_link",
            nome: "Bloquear links suspeitos no chat",
            params: { allowed_domains: [] },
          },
        ],
        comandos: [
          {
            gatilho: "suporte",
            resposta: "Para atendimento privado, acesse o canal #abrir-atendimento.",
          },
          {
            gatilho: "status",
            resposta: "Acompanhe atualizações e status no canal #novidades-e-changelog.",
          },
        ],
      },
      telegram: {
        chat: {
          titulo: "Suporte e Clientes",
          descricao: "Canal oficial de suporte, dúvidas técnicas e novidades do produto.",
          texto_regras:
            "Para agilizar seu atendimento, nunca compartilhe senhas ou tokens no grupo público.",
          mensagem_fixada:
            "Central de Suporte ativa. Use /suporte ou /status para respostas rápidas.",
          permissoes: "membros",
          topicos: [
            { nome: "Changelog e Status" },
            { nome: "Dúvidas e Suporte" },
            { nome: "Sugestões de Melhorias" },
          ],
          comandos: [
            {
              gatilho: "suporte",
              resposta: "Descreva sua dúvida no tópico 'Dúvidas e Suporte' com máximo de detalhes.",
            },
            {
              gatilho: "status",
              resposta: "Confira o tópico 'Changelog e Status' para avisos de manutenção.",
            },
          ],
          boas_vindas: {
            texto: "Bem-vindo {user}! Descreva sua dúvida no tópico de suporte sempre que precisar.",
            captcha: false,
          },
        },
      },
      destrutivo: [],
    },
  },
  {
    id: "gamer_cla",
    nome: "Comunidade Gamer / Clã",
    categoria: "Games",
    descricao:
      "Cargos de plataforma (PC/Console), lobby de voz temporário automático para squads, fórum LFG e canais de torneios.",
    platforms: ["discord", "telegram"],
    highlights: ["Lobby voz para squads", "Cargos PC / Console", "Anti-spam", "Fórum LFG"],
    blueprint: {
      version: "1",
      titulo: "Arena & Squads",
      discord: {
        roles: [
          {
            key: "role_capitao",
            nome: "Capitão / Mod",
            cor: "#ef4444",
            preset: "moderacao",
            hoist: true,
            mencionavel: true,
          },
          {
            key: "role_pc",
            nome: "Jogador PC",
            cor: "#3b82f6",
            preset: "membros",
            hoist: false,
            mencionavel: false,
          },
          {
            key: "role_console",
            nome: "Console / Mobile",
            cor: "#a855f7",
            preset: "membros",
            hoist: false,
            mencionavel: false,
          },
        ],
        categorias: [
          {
            key: "cat_lobby",
            nome: "Base do Clã",
            privada: false,
            canais: [
              {
                key: "ch_regras_gamer",
                tipo: "texto",
                nome: "regras-e-cargos",
                topico: "Escolha sua plataforma abaixo e entre nos squads.",
                modo_lento: 0,
                preset: "verificacao",
                limite_usuarios: 0,
              },
              {
                key: "ch_torneios",
                tipo: "anuncios",
                nome: "torneios-e-patch",
                topico: "Agenda de campeonatos e notas de atualização.",
                modo_lento: 0,
                preset: "somente_leitura",
                limite_usuarios: 0,
              },
            ],
          },
          {
            key: "cat_jogos",
            nome: "Partidas e Voz",
            privada: false,
            canais: [
              {
                key: "ch_lfg",
                tipo: "forum",
                nome: "procurando-time",
                topico: "Poste seu rank, horário e plataforma para montar squad.",
                modo_lento: 15,
                preset: "membros",
                limite_usuarios: 0,
              },
              {
                key: "ch_clips",
                tipo: "texto",
                nome: "jogadas-e-clips",
                topico: "Compartilhe suas melhores jogadas.",
                modo_lento: 5,
                preset: "membros",
                limite_usuarios: 0,
              },
              {
                key: "ch_voice_hub",
                tipo: "voz",
                nome: "Criar Squad (Voz)",
                topico: "",
                modo_lento: 0,
                preset: "voz",
                limite_usuarios: 0,
              },
            ],
          },
        ],
        mensagens: [
          {
            canal_key: "ch_regras_gamer",
            tipo: "menu_cargos",
            conteudo:
              "Respeite todos os jogadores e evite toxicidade. Escolha sua plataforma para liberar e personalizar seu perfil:",
            botoes: [
              {
                label: "Jogo no PC",
                style: "primary",
                role_key: "role_pc",
                action: "toggle_role",
              },
              {
                label: "Console / Mobile",
                style: "secondary",
                role_key: "role_console",
                action: "toggle_role",
              },
            ],
          },
        ],
        configuracoes: {
          verificacao: "baixa",
          canal_sistema_key: "ch_torneios",
          notificacoes_padrao: "apenas_mencoes",
        },
        voz: {
          salas_temporarias: {
            canal_lobby_key: "ch_voice_hub",
            padrao_nome: "Squad de {user}",
            limite: 5,
          },
        },
        automacoes: [
          {
            template_id: "anti_spam",
            nome: "Anti-flood nas partidas",
            params: { max_msgs: 6, interval_sec: 6 },
          },
        ],
        comandos: [
          {
            gatilho: "squad",
            resposta: "Entre em 'Criar Squad (Voz)' para gerar uma sala privada temporária.",
          },
        ],
      },
      telegram: {
        chat: {
          titulo: "Clã e Partidas",
          descricao: "Organização de squads, campeonatos e avisos de patch.",
          texto_regras: "Fair play em primeiro lugar. Sem flood ou ofensas.",
          mensagem_fixada: "Use o tópico 'Procurando Time' para montar sua equipe hoje!",
          permissoes: "membros",
          topicos: [
            { nome: "Campeonatos e Avisos" },
            { nome: "Procurando Time (LFG)" },
            { nome: "Clipes e Geral" },
          ],
          comandos: [
            {
              gatilho: "lfg",
              resposta: "Informe seu nick, modo de jogo e horário no tópico Procurando Time.",
            },
          ],
          boas_vindas: {
            texto: "Bem-vindo {user}! Diga qual jogo e plataforma você joga.",
            captcha: true,
          },
        },
      },
      destrutivo: [],
    },
  },
  {
    id: "curso_mentoria",
    nome: "Curso, Mentoria & Alunos",
    categoria: "Educação",
    descricao:
      "Mural oficial de aulas, fórum de dúvidas por módulo, networking e palco para mentorias ao vivo.",
    platforms: ["discord", "telegram"],
    highlights: ["Palco ao vivo", "Fórum de dúvidas", "Mural somente leitura", "Voz para estudo"],
    blueprint: {
      version: "1",
      titulo: "Comunidade de Alunos",
      discord: {
        roles: [
          {
            key: "role_tutor",
            nome: "Monitor / Tutor",
            cor: "#8b5cf6",
            preset: "moderacao",
            hoist: true,
            mencionavel: true,
          },
          {
            key: "role_aluno",
            nome: "Aluno",
            cor: "#10b981",
            preset: "membros",
            hoist: false,
            mencionavel: false,
          },
        ],
        categorias: [
          {
            key: "cat_mural",
            nome: "Mural da Turma",
            privada: false,
            canais: [
              {
                key: "ch_mural_avisos",
                tipo: "anuncios",
                nome: "cronograma-e-aulas",
                topico: "Datas de encontros ao vivo e links de materiais.",
                modo_lento: 0,
                preset: "somente_leitura",
                limite_usuarios: 0,
              },
              {
                key: "ch_apresentacao",
                tipo: "texto",
                nome: "apresente-se",
                topico: "Conte seu nome, área e objetivo no curso.",
                modo_lento: 10,
                preset: "membros",
                limite_usuarios: 0,
              },
            ],
          },
          {
            key: "cat_estudo",
            nome: "Estudos e Networking",
            privada: false,
            canais: [
              {
                key: "ch_duvidas_aula",
                tipo: "forum",
                nome: "duvidas-das-aulas",
                topico: "Crie um tópico indicando o número da aula.",
                modo_lento: 10,
                preset: "membros",
                limite_usuarios: 0,
              },
              {
                key: "ch_palco",
                tipo: "palco",
                nome: "Mentoria ao Vivo",
                topico: "",
                modo_lento: 0,
                preset: "voz",
                limite_usuarios: 0,
              },
              {
                key: "ch_estudo_voz",
                tipo: "voz",
                nome: "Sala de Estudo",
                topico: "",
                modo_lento: 0,
                preset: "voz",
                limite_usuarios: 0,
              },
            ],
          },
        ],
        mensagens: [
          {
            canal_key: "ch_apresentacao",
            tipo: "boas_vindas",
            conteudo:
              "Seja bem-vindo à turma! Apresente-se neste canal e clique abaixo para receber seu cargo de Aluno.",
            botoes: [
              {
                label: "Sou Aluno · Liberar acesso",
                style: "success",
                role_key: "role_aluno",
                action: "verify",
              },
            ],
          },
        ],
        configuracoes: {
          verificacao: "media",
          canal_sistema_key: "ch_mural_avisos",
          notificacoes_padrao: "apenas_mencoes",
        },
        voz: {
          salas_temporarias: {
            canal_lobby_key: "ch_estudo_voz",
            padrao_nome: "Grupo de Estudo · {user}",
            limite: 10,
          },
        },
        automacoes: [],
        comandos: [
          {
            gatilho: "cronograma",
            resposta: "Todas as datas das aulas ficam fixadas em #cronograma-e-aulas.",
          },
        ],
      },
      telegram: {
        chat: {
          titulo: "Turma e Mentoria",
          descricao: "Avisos de aulas ao vivo, dúvidas dos módulos e networking.",
          texto_regras:
            "Mantenha as dúvidas organizadas por tópico e evite divulgação comercial sem autorização.",
          mensagem_fixada: "Cronograma atualizado! Use /cronograma para ver os horários.",
          permissoes: "membros",
          topicos: [
            { nome: "Cronograma e Materiais" },
            { nome: "Dúvidas das Aulas" },
            { nome: "Networking e Resultados" },
          ],
          comandos: [
            {
              gatilho: "cronograma",
              resposta: "Confira o tópico 'Cronograma e Materiais' para ver as próximas aulas.",
            },
          ],
          boas_vindas: {
            texto: "Bem-vindo à turma, {user}! Conte pra gente qual sua meta com o curso.",
            captcha: false,
          },
        },
      },
      destrutivo: [],
    },
  },
  {
    id: "cripto_trading",
    nome: "Análises, Trading & Web3",
    categoria: "Mercado",
    descricao:
      "Segurança reforçada contra golpes e links falsos, sala de análises somente leitura, verificação rígida e captcha no Telegram.",
    platforms: ["discord", "telegram"],
    highlights: ["Anti-link rígido", "Verificação alta", "Canal de alertas", "Captcha obrigatório"],
    blueprint: {
      version: "1",
      titulo: "Comunidade de Análises & Web3",
      discord: {
        roles: [
          {
            key: "role_mod_sec",
            nome: "Guardião / Mod",
            cor: "#f59e0b",
            preset: "moderacao",
            hoist: true,
            mencionavel: false,
          },
          {
            key: "role_verificado",
            nome: "Verificado",
            cor: "#10b981",
            preset: "membros",
            hoist: false,
            mencionavel: false,
          },
        ],
        categorias: [
          {
            key: "cat_seguranca",
            nome: "Segurança e Análises",
            privada: false,
            canais: [
              {
                key: "ch_seguranca",
                tipo: "texto",
                nome: "verificacao-e-seguranca",
                topico: "A equipe NUNCA chama no privado pedindo chaves ou depósitos.",
                modo_lento: 0,
                preset: "verificacao",
                limite_usuarios: 0,
              },
              {
                key: "ch_analises",
                tipo: "anuncios",
                nome: "analises-e-alertas",
                topico: "Leituras de mercado e comunicados oficiais.",
                modo_lento: 0,
                preset: "somente_leitura",
                limite_usuarios: 0,
              },
            ],
          },
          {
            key: "cat_mercado",
            nome: "Discussão de Mercado",
            privada: false,
            canais: [
              {
                key: "ch_mercado_chat",
                tipo: "texto",
                nome: "chat-mercado",
                topico: "Discussões de cenário. Proibido spam ou links externos.",
                modo_lento: 15,
                preset: "membros",
                limite_usuarios: 0,
              },
              {
                key: "ch_teses",
                tipo: "forum",
                nome: "teses-e-estudos",
                topico: "Compartilhe gráficos e estudos estruturados.",
                modo_lento: 30,
                preset: "membros",
                limite_usuarios: 0,
              },
            ],
          },
        ],
        mensagens: [
          {
            canal_key: "ch_seguranca",
            tipo: "regras",
            conteudo:
              "AVISO DE SEGURANÇA: Administradores jamais enviam DM pedindo transferência ou seed phrase. Clique abaixo para liberar o acesso.",
            botoes: [
              {
                label: "Li os avisos e quero verificar",
                style: "success",
                role_key: "role_verificado",
                action: "verify",
              },
            ],
          },
        ],
        configuracoes: {
          verificacao: "alta",
          canal_sistema_key: "ch_analises",
          notificacoes_padrao: "apenas_mencoes",
        },
        automacoes: [
          {
            template_id: "anti_link",
            nome: "Bloqueio estrito de links externos",
            params: { allowed_domains: [] },
          },
          {
            template_id: "anti_spam",
            nome: "Anti-flood de mercado",
            params: { max_msgs: 4, interval_sec: 10 },
          },
        ],
        comandos: [
          {
            gatilho: "seguranca",
            resposta: "Nunca clique em links enviados por DM. Sempre confira #verificacao-e-seguranca.",
          },
        ],
      },
      telegram: {
        chat: {
          titulo: "Análises e Mercado",
          descricao: "Alertas oficiais e discussões moderadas. Equipe nunca chama no privado primeiro.",
          texto_regras:
            "Proibido enviar links de terceiros, divulgação de grupos ou pedir transferências.",
          mensagem_fixada:
            "Alerta de segurança: admins nunca pedem senhas, códigos ou transferências no privado.",
          permissoes: "membros",
          topicos: [
            { nome: "Análises Oficiais" },
            { nome: "Chat de Mercado" },
          ],
          comandos: [
            {
              gatilho: "seguranca",
              resposta: "Desconfie sempre de mensagens no privado oferecendo lucros garantidos.",
            },
          ],
          boas_vindas: {
            texto: "Bem-vindo {user}! Complete o captcha para liberar o envio de mensagens.",
            captcha: true,
          },
        },
      },
      destrutivo: [],
    },
  },
];

export function getServerBuilderTemplateById(
  id: string
): NicheTemplate | undefined {
  return SERVER_BUILDER_TEMPLATES.find((t) => t.id === id);
}
