import crypto from "node:crypto";
import { z } from "zod";
import {
  BLUEPRINT_PRESETS,
  VERIFICATION_PRESETS,
  sanitizeBlueprintText,
  sanitizeDiscordChannelName,
  sanitizeDiscordLabel,
} from "@/lib/server-builder/presets";

export const BLUEPRINT_LIMITS = {
  maxRoles: 40,
  maxCategories: 15,
  maxChannels: 100,
  discordMaxChannels: 500,
  discordMaxRoles: 250,
} as const;

const keySchema = z
  .string()
  .trim()
  .min(1, "Chave (key) obrigatória.")
  .max(64, "Chave (key) deve ter no máximo 64 caracteres.")
  .regex(
    /^[a-zA-Z0-9_-]+$/,
    "A chave (key) deve conter apenas letras, números, hífen ou sublinhado."
  );

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Cor do cargo deve estar no formato #RRGGBB.")
  .default("#6366f1");

export const discordRoleSchema = z.object({
  key: keySchema,
  nome: z
    .string()
    .trim()
    .min(1, "Nome do cargo é obrigatório.")
    .max(100)
    .transform((v) => sanitizeDiscordLabel(v, 100)),
  cor: hexColorSchema.optional().default("#6366f1"),
  preset: z.enum(BLUEPRINT_PRESETS),
  hoist: z.boolean().optional().default(false),
  mencionavel: z.boolean().optional().default(false),
});

export const discordChannelSchema = z.object({
  key: keySchema,
  tipo: z.enum(["texto", "voz", "palco", "forum", "anuncios"]),
  nome: z.string().trim().min(1, "Nome do canal é obrigatório.").max(100),
  topico: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default("")
    .transform((v) => (v ? sanitizeBlueprintText(v, 500) : "")),
  modo_lento: z.number().int().min(0).max(21600).optional().default(0),
  preset: z.enum(BLUEPRINT_PRESETS).optional().default("membros"),
  limite_usuarios: z.number().int().min(0).max(99).optional().default(0),
});

export const discordCategorySchema = z.object({
  key: keySchema,
  nome: z
    .string()
    .trim()
    .min(1, "Nome da categoria é obrigatório.")
    .max(100)
    .transform((v) => sanitizeDiscordLabel(v, 100)),
  privada: z.boolean().optional().default(false),
  canais: z
    .array(discordChannelSchema)
    .min(1, "Cada categoria precisa ter pelo menos 1 canal.")
    .max(50, "Máximo de 50 canais por categoria no Discord."),
});

export const discordMessageButtonSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .transform((v) => sanitizeDiscordLabel(v, 80)),
  style: z.enum(["primary", "secondary", "success"]).optional().default("primary"),
  role_key: keySchema.optional(),
  action: z.enum(["verify", "ticket", "toggle_role"]).optional().default("toggle_role"),
});

export const discordMessageSchema = z.object({
  canal_key: keySchema,
  tipo: z.enum(["regras", "boas_vindas", "embed", "menu_cargos"]),
  conteudo: z
    .string()
    .trim()
    .min(1, "Conteúdo da mensagem não pode ficar vazio.")
    .max(1800)
    .transform((v) => sanitizeBlueprintText(v, 1800)),
  botoes: z.array(discordMessageButtonSchema).max(5).optional().default([]),
});

export const discordAutomationSchema = z.object({
  template_id: z.enum([
    "boas_vindas",
    "anti_link",
    "anti_spam",
    "palavra_bloqueada",
  ]),
  nome: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => (v ? sanitizeDiscordLabel(v, 100) : undefined)),
  params: z.record(z.unknown()).optional().default({}),
});

export const blueprintCommandSchema = z.object({
  gatilho: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[a-z0-9_-]{2,32}$/i, "Gatilho de comando inválido."),
  resposta: z
    .string()
    .trim()
    .min(1)
    .max(1800)
    .transform((v) => sanitizeBlueprintText(v, 1800)),
});

export const destructiveOperationSchema = z.object({
  op: z.enum([
    "delete_channel",
    "delete_role",
    "rename_channel",
    "rename_role",
  ]),
  target_external_id: z.string().trim().min(5).max(40),
  novo_nome: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => (v ? sanitizeDiscordLabel(v, 100) : undefined)),
  motivo: z
    .string()
    .trim()
    .min(3)
    .max(200)
    .transform((v) => sanitizeBlueprintText(v, 200)),
});

export const discordBlueprintSectionSchema = z.object({
  roles: z
    .array(discordRoleSchema)
    .max(
      BLUEPRINT_LIMITS.maxRoles,
      `No máximo ${BLUEPRINT_LIMITS.maxRoles} cargos por plano.`
    )
    .optional()
    .default([]),
  categorias: z
    .array(discordCategorySchema)
    .max(
      BLUEPRINT_LIMITS.maxCategories,
      `No máximo ${BLUEPRINT_LIMITS.maxCategories} categorias por plano.`
    )
    .optional()
    .default([]),
  mensagens: z.array(discordMessageSchema).max(30).optional().default([]),
  configuracoes: z
    .object({
      verificacao: z.enum(VERIFICATION_PRESETS).optional().default("media"),
      canal_sistema_key: keySchema.optional(),
      notificacoes_padrao: z
        .enum(["todas", "apenas_mencoes"])
        .optional()
        .default("apenas_mencoes"),
    })
    .optional(),
  voz: z
    .object({
      salas_temporarias: z
        .object({
          canal_lobby_key: keySchema,
          padrao_nome: z
            .string()
            .trim()
            .min(3)
            .max(60)
            .default("Sala de {user}")
            .transform((v) => sanitizeDiscordLabel(v, 60)),
          limite: z.number().int().min(0).max(99).optional().default(0),
        })
        .optional(),
    })
    .optional(),
  automacoes: z.array(discordAutomationSchema).max(15).optional().default([]),
  comandos: z.array(blueprintCommandSchema).max(25).optional().default([]),
});

export const telegramBlueprintSectionSchema = z.object({
  chat: z.object({
    titulo: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .transform((v) => sanitizeDiscordLabel(v, 128)),
    descricao: z
      .string()
      .trim()
      .max(255)
      .optional()
      .default("")
      .transform((v) => sanitizeBlueprintText(v, 255)),
    texto_regras: z
      .string()
      .trim()
      .max(1800)
      .optional()
      .default("")
      .transform((v) => sanitizeBlueprintText(v, 1800)),
    mensagem_fixada: z
      .string()
      .trim()
      .max(1800)
      .optional()
      .default("")
      .transform((v) => sanitizeBlueprintText(v, 1800)),
    permissoes: z.enum(BLUEPRINT_PRESETS).optional().default("membros"),
    topicos: z
      .array(
        z.object({
          nome: z
            .string()
            .trim()
            .min(1)
            .max(128)
            .transform((v) => sanitizeDiscordLabel(v, 128)),
        })
      )
      .max(30)
      .optional()
      .default([]),
    comandos: z.array(blueprintCommandSchema).max(25).optional().default([]),
    boas_vindas: z
      .object({
        texto: z
          .string()
          .trim()
          .min(1)
          .max(1000)
          .transform((v) => sanitizeBlueprintText(v, 1000)),
        captcha: z.boolean().optional().default(false),
      })
      .optional(),
  }),
});

export const blueprintV1Schema = z
  .object({
    version: z.literal("1").optional().default("1"),
    titulo: z
      .string()
      .trim()
      .min(2)
      .max(140)
      .optional()
      .transform((v) => (v ? sanitizeDiscordLabel(v, 140) : undefined)),
    discord: discordBlueprintSectionSchema.optional(),
    telegram: telegramBlueprintSectionSchema.optional(),
    destrutivo: z.array(destructiveOperationSchema).max(25).optional().default([]),
  })
  .superRefine((val, ctx) => {
    if (!val.discord && !val.telegram) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "O plano precisa definir ao menos a seção 'discord' ou 'telegram'.",
      });
    }

    if (val.discord) {
      const totalChannels = val.discord.categorias.reduce(
        (acc, cat) => acc + cat.canais.length,
        0
      );
      if (totalChannels > BLUEPRINT_LIMITS.maxChannels) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["discord", "categorias"],
          message: `O plano possui ${totalChannels} canais; o limite máximo é ${BLUEPRINT_LIMITS.maxChannels} canais por plano.`,
        });
      }
    }
  })
  .transform((val) => {
    if (!val.discord) return val;
    return {
      ...val,
      discord: {
        ...val.discord,
        categorias: val.discord.categorias.map((cat) => ({
          ...cat,
          canais: cat.canais.map((ch) => ({
            ...ch,
            nome: sanitizeDiscordChannelName(ch.nome, ch.tipo),
          })),
        })),
      },
    };
  });

export type BlueprintV1 = z.infer<typeof blueprintV1Schema>;
export type DiscordBlueprintSection = z.infer<typeof discordBlueprintSectionSchema>;
export type DestructiveOperation = z.infer<typeof destructiveOperationSchema>;

export function computeBlueprintHash(blueprint: BlueprintV1): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(blueprint))
    .digest("hex");
}

/**
 * Extrai JSON de texto colado (suporta JSON puro ou bloco markdown ```json ... ```).
 */
export function extractJsonFromPastedText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

/**
 * JSON Schema Draft 2020-12 exportável para documentação, prompt e MCP.
 */
export function getBlueprintV1JsonSchema() {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Painefy Server Blueprint v1",
    type: "object",
    additionalProperties: false,
    properties: {
      version: { type: "string", enum: ["1"], default: "1" },
      titulo: { type: "string", minLength: 2, maxLength: 140 },
      discord: {
        type: "object",
        additionalProperties: false,
        properties: {
          roles: {
            type: "array",
            maxItems: BLUEPRINT_LIMITS.maxRoles,
            items: {
              type: "object",
              required: ["key", "nome", "preset"],
              additionalProperties: false,
              properties: {
                key: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" },
                nome: { type: "string", minLength: 1, maxLength: 100 },
                cor: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
                preset: { type: "string", enum: [...BLUEPRINT_PRESETS] },
                hoist: { type: "boolean" },
                mencionavel: { type: "boolean" },
              },
            },
          },
          categorias: {
            type: "array",
            maxItems: BLUEPRINT_LIMITS.maxCategories,
            items: {
              type: "object",
              required: ["key", "nome", "canais"],
              additionalProperties: false,
              properties: {
                key: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" },
                nome: { type: "string", minLength: 1, maxLength: 100 },
                privada: { type: "boolean" },
                canais: {
                  type: "array",
                  minItems: 1,
                  maxItems: 50,
                  items: {
                    type: "object",
                    required: ["key", "tipo", "nome"],
                    additionalProperties: false,
                    properties: {
                      key: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" },
                      tipo: {
                        type: "string",
                        enum: ["texto", "voz", "palco", "forum", "anuncios"],
                      },
                      nome: { type: "string", minLength: 1, maxLength: 100 },
                      topico: { type: "string", maxLength: 500 },
                      modo_lento: { type: "integer", minimum: 0, maximum: 21600 },
                      preset: { type: "string", enum: [...BLUEPRINT_PRESETS] },
                      limite_usuarios: { type: "integer", minimum: 0, maximum: 99 },
                    },
                  },
                },
              },
            },
          },
          mensagens: {
            type: "array",
            maxItems: 30,
            items: {
              type: "object",
              required: ["canal_key", "tipo", "conteudo"],
              additionalProperties: false,
              properties: {
                canal_key: { type: "string" },
                tipo: {
                  type: "string",
                  enum: ["regras", "boas_vindas", "embed", "menu_cargos"],
                },
                conteudo: { type: "string", minLength: 1, maxLength: 1800 },
                botoes: {
                  type: "array",
                  maxItems: 5,
                  items: {
                    type: "object",
                    required: ["label"],
                    properties: {
                      label: { type: "string", maxLength: 80 },
                      style: { type: "string", enum: ["primary", "secondary", "success"] },
                      role_key: { type: "string" },
                      action: { type: "string", enum: ["verify", "ticket", "toggle_role"] },
                    },
                  },
                },
              },
            },
          },
          configuracoes: {
            type: "object",
            properties: {
              verificacao: { type: "string", enum: [...VERIFICATION_PRESETS] },
              canal_sistema_key: { type: "string" },
              notificacoes_padrao: {
                type: "string",
                enum: ["todas", "apenas_mencoes"],
              },
            },
          },
          voz: {
            type: "object",
            properties: {
              salas_temporarias: {
                type: "object",
                required: ["canal_lobby_key"],
                properties: {
                  canal_lobby_key: { type: "string" },
                  padrao_nome: { type: "string", maxLength: 60 },
                  limite: { type: "integer", minimum: 0, maximum: 99 },
                },
              },
            },
          },
          automacoes: {
            type: "array",
            maxItems: 15,
            items: {
              type: "object",
              required: ["template_id"],
              properties: {
                template_id: {
                  type: "string",
                  enum: ["boas_vindas", "anti_link", "anti_spam", "palavra_bloqueada"],
                },
                nome: { type: "string", maxLength: 100 },
                params: { type: "object" },
              },
            },
          },
          comandos: {
            type: "array",
            maxItems: 25,
            items: {
              type: "object",
              required: ["gatilho", "resposta"],
              properties: {
                gatilho: { type: "string", minLength: 2, maxLength: 32 },
                resposta: { type: "string", minLength: 1, maxLength: 1800 },
              },
            },
          },
        },
      },
      telegram: {
        type: "object",
        required: ["chat"],
        properties: {
          chat: {
            type: "object",
            required: ["titulo"],
            properties: {
              titulo: { type: "string", maxLength: 128 },
              descricao: { type: "string", maxLength: 255 },
              texto_regras: { type: "string", maxLength: 1800 },
              mensagem_fixada: { type: "string", maxLength: 1800 },
              permissoes: { type: "string", enum: [...BLUEPRINT_PRESETS] },
              topicos: {
                type: "array",
                items: {
                  type: "object",
                  required: ["nome"],
                  properties: { nome: { type: "string", maxLength: 128 } },
                },
              },
              comandos: {
                type: "array",
                items: {
                  type: "object",
                  required: ["gatilho", "resposta"],
                  properties: {
                    gatilho: { type: "string" },
                    resposta: { type: "string" },
                  },
                },
              },
              boas_vindas: {
                type: "object",
                required: ["texto"],
                properties: {
                  texto: { type: "string" },
                  captcha: { type: "boolean" },
                },
              },
            },
          },
        },
      },
      destrutivo: {
        type: "array",
        description: "Mantenha vazio ([]), salvo se o usuário pedir explicitamente para apagar/renomear algo existente.",
        items: {
          type: "object",
          required: ["op", "target_external_id", "motivo"],
          properties: {
            op: {
              type: "string",
              enum: ["delete_channel", "delete_role", "rename_channel", "rename_role"],
            },
            target_external_id: { type: "string" },
            novo_nome: { type: "string" },
            motivo: { type: "string" },
          },
        },
      },
    },
  };
}
