import type { FlowDefinitionInput } from "@/lib/flows/pure";

export interface FlowTemplate {
  id: string;
  nome: string;
  categoria: string;
  descricao: string;
  definition: FlowDefinitionInput;
}

export const FLOW_TEMPLATES: FlowTemplate[] = [
  {
    id: "external_checkout",
    nome: "Coleta de dados + checkout externo",
    categoria: "Checkout externo",
    descricao:
      "Coleta nome, telefone e a opção desejada, envia ao seu sistema externo via HTTPS assinado, exibe o QR/checkout e confirma via webhook.",
    definition: {
      nome: "Pedido com Checkout Externo",
      descricao:
        "Fluxo em etapas conectado ao seu sistema externo para registrar pedido e checkout.",
      gatilho: {
        tipo: "botao",
        label_botao: "Fazer pedido",
      },
      config: {
        timeout_minutos: 20,
        max_inicios_por_usuario_hora: 3,
        consentimento_obrigatorio: true,
        retencao_horas: 24,
        aviso_privacidade:
          "Seus dados (nome e telefone) são usados apenas para enviar esta solicitação ao sistema externo configurado e apagados após a conclusão ou em até 24h.",
        dominios_permitidos: [],
      },
      passos: [
        {
          id: "boas_vindas",
          tipo: "mensagem",
          texto: "Vamos registrar o seu pedido! Responda às próximas perguntas rápidas.",
          botoes: [],
          next_passo: "p_nome",
        },
        {
          id: "p_nome",
          tipo: "perguntar",
          chave: "nome",
          rotulo: "Qual é o seu nome completo?",
          subtipo: "texto",
          obrigatorio: true,
          min: 3,
          max: 120,
          max_tentativas: 3,
          next_passo: "p_tel",
        },
        {
          id: "p_tel",
          tipo: "perguntar",
          chave: "telefone",
          rotulo: "Seu WhatsApp/telefone com DDD:",
          subtipo: "telefone_br",
          obrigatorio: true,
          max_tentativas: 3,
          next_passo: "p_opcao",
        },
        {
          id: "p_opcao",
          tipo: "perguntar",
          chave: "opcao_desejada",
          rotulo: "Qual é a opção desejada para este pedido?",
          subtipo: "texto",
          obrigatorio: true,
          min: 1,
          max: 120,
          max_tentativas: 3,
          next_passo: "chamar_sistema",
        },
        {
          id: "chamar_sistema",
          tipo: "requisicao_http",
          url: "https://seu-sistema.exemplo.com/api/painefy-checkout",
          body_template: { acao: "criar_pedido" },
          output_map: {
            reference: "reference",
            pix_code: "pix_code",
            checkout_url: "checkout_url",
            expires_at: "expires_at",
            message: "message",
          },
          erro_passo: "erro_http",
          next_passo: "exibir_cobranca",
        },
        {
          id: "exibir_cobranca",
          tipo: "mostrar_cobranca_externa",
          titulo: "Conclua no sistema externo",
          texto:
            "Pedido #{{reference}} para {{nome}} (opção: {{opcao_desejada}}). Utilize o QR Code ou link oficial abaixo:",
          pix_code_var: "pix_code",
          checkout_url_var: "checkout_url",
          expires_at_var: "expires_at",
          mostrar_botao_ja_paguei: true,
          next_passo: "aguardar_confirmacao",
        },
        {
          id: "aguardar_confirmacao",
          tipo: "aguardar_evento",
          evento: "payment_confirmed",
          referencia_var: "reference",
          timeout_minutos: 20,
          next_passo: "fim_ok",
        },
        {
          id: "erro_http",
          tipo: "fim",
          texto:
            "Não foi possível gerar sua cobrança agora: {{http_user_message}}",
        },
        {
          id: "fim_ok",
          tipo: "fim",
          texto:
            "Pagamento confirmado (#{{confirmed_reference}})! Seus dados da conversa já foram removidos.",
        },
      ],
    },
  },
  {
    id: "event_registration",
    nome: "Inscrição em evento",
    categoria: "Eventos",
    descricao:
      "Confirma participação, coleta nome e e-mail do participante e envia confirmação ou link de convite.",
    definition: {
      nome: "Inscrição em Evento",
      descricao: "Cadastro simples para lives, torneios ou workshops.",
      gatilho: {
        tipo: "comando",
        comando: "/evento",
        label_botao: "Inscrever-se no evento",
      },
      config: {
        timeout_minutos: 15,
        max_inicios_por_usuario_hora: 3,
        consentimento_obrigatorio: true,
        retencao_horas: 24,
        aviso_privacidade:
          "Seu nome e e-mail serão usados apenas para confirmar sua inscrição no evento e removidos após o envio.",
        dominios_permitidos: [],
      },
      passos: [
        {
          id: "p_nome",
          tipo: "perguntar",
          chave: "nome",
          rotulo: "Como gostaria de ser chamado(a) no evento?",
          subtipo: "texto",
          obrigatorio: true,
          min: 2,
          max: 80,
          max_tentativas: 3,
          next_passo: "p_email",
        },
        {
          id: "p_email",
          tipo: "perguntar",
          chave: "email",
          rotulo: "Informe seu e-mail para receber o lembrete:",
          subtipo: "email",
          obrigatorio: true,
          max_tentativas: 3,
          next_passo: "p_formato",
        },
        {
          id: "p_formato",
          tipo: "perguntar",
          chave: "formato",
          rotulo: "Como pretende acompanhar?",
          subtipo: "escolha",
          obrigatorio: true,
          opcoes: [
            { label: "Ao vivo no palco/chat", valor: "ao_vivo" },
            { label: "Assistir gravação depois", valor: "gravacao" },
          ],
          max_tentativas: 3,
          next_passo: "acao_evento",
        },
        {
          id: "acao_evento",
          tipo: "acoes",
          acoes: [{ type: "emit_event" }],
          next_passo: "fim_inscricao",
        },
        {
          id: "fim_inscricao",
          tipo: "fim",
          texto:
            "Inscrição confirmada para {{nome}} ({{formato}})! Até lá.",
        },
      ],
    },
  },
  {
    id: "support_ticket_triage",
    nome: "Triagem de suporte (cria ticket)",
    categoria: "Suporte",
    descricao:
      "Classifica urgência, coleta descrição do problema e abre automaticamente um ticket para os atendentes.",
    definition: {
      nome: "Triagem de Suporte",
      descricao: "Organiza pedidos de ajuda antes de abrir o chamado.",
      gatilho: {
        tipo: "botao",
        label_botao: "Abrir atendimento guiado",
      },
      config: {
        timeout_minutos: 15,
        max_inicios_por_usuario_hora: 5,
        consentimento_obrigatorio: false,
        retencao_horas: 24,
        aviso_privacidade:
          "As informações enviadas serão encaminhadas à equipe de suporte para resolver seu chamado.",
        dominios_permitidos: [],
      },
      passos: [
        {
          id: "p_categoria",
          tipo: "perguntar",
          chave: "categoria",
          rotulo: "Sobre qual assunto você precisa de ajuda?",
          subtipo: "escolha",
          obrigatorio: true,
          opcoes: [
            { label: "Acesso / Conta", valor: "acesso" },
            { label: "Dúvida técnica", valor: "tecnico" },
            { label: "Denúncia / Moderação", valor: "moderacao" },
          ],
          max_tentativas: 3,
          next_passo: "p_resumo",
        },
        {
          id: "p_resumo",
          tipo: "perguntar",
          chave: "resumo",
          rotulo: "Descreva brevemente o que aconteceu:",
          subtipo: "texto",
          obrigatorio: true,
          min: 10,
          max: 800,
          max_tentativas: 3,
          next_passo: "criar_ticket",
        },
        {
          id: "criar_ticket",
          tipo: "acoes",
          acoes: [
            {
              type: "create_ticket",
              titulo: "[{{categoria}}] Atendimento guiado",
            },
          ],
          next_passo: "fim_ticket",
        },
        {
          id: "fim_ticket",
          tipo: "fim",
          texto:
            "Chamado aberto na categoria {{categoria}}! Nossa equipe responderá em breve.",
        },
      ],
    },
  },
  {
    id: "moderator_application",
    nome: "Candidatura a moderador",
    categoria: "Equipe",
    descricao:
      "Avalia idade mínima, disponibilidade semanal e motivação, enviando a inscrição aprovada por webhook ou DM.",
    definition: {
      nome: "Candidatura à Equipe de Moderação",
      descricao: "Recrutamento estruturado de voluntários e moderadores.",
      gatilho: {
        tipo: "botao",
        label_botao: "Candidatar-se à staff",
      },
      config: {
        timeout_minutos: 20,
        max_inicios_por_usuario_hora: 2,
        consentimento_obrigatorio: true,
        retencao_horas: 48,
        aviso_privacidade:
          "Suas respostas serão usadas apenas pela administração para avaliar sua candidatura à moderação.",
        dominios_permitidos: [],
      },
      passos: [
        {
          id: "p_maior_idade",
          tipo: "perguntar",
          chave: "maior_18",
          rotulo: "Tenho 18 anos ou mais?",
          subtipo: "sim_nao",
          obrigatorio: true,
          max_tentativas: 3,
          next_passo: "checa_maior_idade",
        },
        {
          id: "checa_maior_idade",
          tipo: "condicao",
          var: "maior_18",
          operador: "igual",
          valor: true,
          then_passo: "p_disponibilidade",
          else_passo: "fim_menor",
        },
        {
          id: "p_disponibilidade",
          tipo: "perguntar",
          chave: "disponibilidade",
          rotulo: "Em qual turno costuma ficar mais online?",
          subtipo: "escolha",
          obrigatorio: true,
          opcoes: [
            { label: "Manhã", valor: "manha" },
            { label: "Tarde", valor: "tarde" },
            { label: "Noite / Madrugada", valor: "noite" },
          ],
          max_tentativas: 3,
          next_passo: "p_motivo",
        },
        {
          id: "p_motivo",
          tipo: "perguntar",
          chave: "motivo",
          rotulo: "Conte brevemente sua experiência anterior moderando comunidades:",
          subtipo: "texto",
          obrigatorio: true,
          min: 15,
          max: 800,
          max_tentativas: 3,
          next_passo: "registrar_staff",
        },
        {
          id: "registrar_staff",
          tipo: "acoes",
          acoes: [
            {
              type: "create_ticket",
              titulo: "Candidatura Moderação ({{disponibilidade}})",
            },
          ],
          next_passo: "fim_ok",
        },
        {
          id: "fim_menor",
          tipo: "fim",
          texto:
            "Obrigado pelo interesse! No momento exigimos 18 anos ou mais para o time de moderação.",
        },
        {
          id: "fim_ok",
          tipo: "fim",
          texto:
            "Candidatura registrada! A administração analisará seu perfil e entrará em contato.",
        },
      ],
    },
  },
  {
    id: "nps_survey",
    nome: "Pesquisa de satisfação (NPS)",
    categoria: "Feedback",
    descricao:
      "Pergunta nota de 0 a 10 e comentário opcional, ramificando conforme satisfação do membro.",
    definition: {
      nome: "Pesquisa rápida NPS",
      descricao: "Mede satisfação da comunidade após eventos ou atendimentos.",
      gatilho: {
        tipo: "palavra_chave",
        palavra_chave: "avaliar",
        label_botao: "Responder pesquisa rápida",
      },
      config: {
        timeout_minutos: 10,
        max_inicios_por_usuario_hora: 2,
        consentimento_obrigatorio: false,
        retencao_horas: 24,
        aviso_privacidade:
          "Suas respostas ajudam a melhorar a comunidade e expiram automaticamente após 24 horas.",
        dominios_permitidos: [],
      },
      passos: [
        {
          id: "p_nota",
          tipo: "perguntar",
          chave: "nota",
          rotulo: "De 0 a 10, o quanto você recomendaria nossa comunidade?",
          subtipo: "inteiro",
          obrigatorio: true,
          min: 0,
          max: 10,
          max_tentativas: 3,
          next_passo: "check_nota",
        },
        {
          id: "check_nota",
          tipo: "condicao",
          var: "nota",
          operador: "maior",
          valor: 7,
          then_passo: "fim_promotor",
          else_passo: "p_melhoria",
        },
        {
          id: "p_melhoria",
          tipo: "perguntar",
          chave: "melhoria",
          rotulo: "O que podemos melhorar para você dar uma nota maior?",
          subtipo: "texto",
          obrigatorio: false,
          max: 500,
          max_tentativas: 2,
          next_passo: "fim_feedback",
        },
        {
          id: "fim_promotor",
          tipo: "fim",
          texto:
            "Muito obrigado pela nota {{nota}}! Ficamos felizes em ter você aqui.",
        },
        {
          id: "fim_feedback",
          tipo: "fim",
          texto:
            "Obrigado pelo feedback honesto! Vamos analisar suas sugestões.",
        },
      ],
    },
  },
];

export function getFlowTemplateById(id: string): FlowTemplate | undefined {
  return FLOW_TEMPLATES.find((t) => t.id === id);
}
