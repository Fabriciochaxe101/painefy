import { z } from "zod";

export const commandEmbedFieldSchema = z.object({
  name: z.string().trim().min(1).max(256),
  value: z.string().trim().min(1).max(1024),
  inline: z.boolean().optional().default(false),
});

export const commandEmbedConfigSchema = z.object({
  title: z.string().trim().max(256).optional(),
  description: z.string().trim().max(4000).optional(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Cor deve ser hexadecimal #RRGGBB.")
    .optional(),
  url: z.string().trim().url().max(500).optional(),
  image_url: z.string().trim().url().max(500).optional(),
  thumbnail_url: z.string().trim().url().max(500).optional(),
  footer: z.string().trim().max(256).optional(),
  fields: z.array(commandEmbedFieldSchema).max(25).optional().default([]),
});

export type CommandEmbedConfig = z.infer<typeof commandEmbedConfigSchema>;

export const commandButtonStyleSchema = z.enum([
  "primary",
  "secondary",
  "success",
  "danger",
  "link",
]);

export const commandComponentButtonSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    style: commandButtonStyleSchema.optional().default("primary"),
    url: z.string().trim().url().max(500).optional(),
    reply_text: z.string().trim().max(1500).optional(),
    role_id: z.string().trim().max(64).optional(),
    emoji: z.string().trim().max(16).optional(),
  })
  .superRefine((btn, ctx) => {
    if (btn.style === "link" && !btn.url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Botão estilo 'link' precisa de uma URL.",
      });
    }
    if (btn.url && !btn.url.startsWith("https://") && !btn.url.startsWith("http://")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "URL do botão deve iniciar com https:// ou http://.",
      });
    }
  });

export const commandComponentsConfigSchema = z.object({
  colunas: z.number().int().min(1).max(5).optional().default(2),
  buttons: z.array(commandComponentButtonSchema).max(15).optional().default([]),
});

export type CommandComponentsConfig = z.infer<typeof commandComponentsConfigSchema>;

export const richCommandPayloadSchema = z.object({
  description: z.string().trim().max(100).nullable().optional(),
  ephemeral: z.boolean().optional().default(false),
  embed_config: commandEmbedConfigSchema.nullable().optional(),
  components_config: commandComponentsConfigSchema.nullable().optional(),
  cooldown_seconds: z.number().int().min(0).max(86400).optional().default(0),
  allowed_role_ids: z.array(z.string().trim().max(64)).max(30).optional().default([]),
  allowed_channel_ids: z.array(z.string().trim().max(64)).max(50).optional().default([]),
  aliases: z.array(z.string().trim().min(2).max(32)).max(15).optional().default([]),
  allow_dm: z.boolean().optional().default(true),
});

export type RichCommandPayload = z.infer<typeof richCommandPayloadSchema>;

export function normalizeRichCommandInput(raw: Record<string, unknown>): RichCommandPayload {
  const parsed = richCommandPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Configuração avançada de comando inválida.");
  }
  return {
    ...parsed.data,
    description: parsed.data.description?.trim() || null,
    aliases: Array.from(
      new Set(parsed.data.aliases.map((a) => a.trim().toLowerCase()).filter(Boolean))
    ),
    allowed_role_ids: Array.from(
      new Set(parsed.data.allowed_role_ids.map((r) => r.trim()).filter(Boolean))
    ),
    allowed_channel_ids: Array.from(
      new Set(parsed.data.allowed_channel_ids.map((c) => c.trim()).filter(Boolean))
    ),
  };
}

export function getCommandJsonSchema(): Record<string, unknown> {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "PainefyRichCommandV1",
    type: "object",
    required: ["trigger", "response_text"],
    properties: {
      trigger: { type: "string", minLength: 2, maxLength: 32, description: "Ex: /catalogo ou !preco" },
      response_text: { type: "string", minLength: 1, maxLength: 2000 },
      platform_scope: { type: "string", enum: ["both", "discord", "telegram"], default: "both" },
      enabled: { type: "boolean", default: true },
      description: { type: "string", maxLength: 100, description: "Descrição exibida no menu / do Discord e Telegram." },
      ephemeral: { type: "boolean", default: false, description: "No Discord, responde apenas para quem executou o comando." },
      allow_dm: { type: "boolean", default: true, description: "Permite executar no privado (DM)." },
      cooldown_seconds: { type: "integer", minimum: 0, maximum: 86400, default: 0 },
      aliases: { type: "array", items: { type: "string" }, maxItems: 15, description: "Gatilhos extras, ex: ['/cat', '!catalogo']" },
      allowed_role_ids: { type: "array", items: { type: "string" }, maxItems: 30, description: "IDs de cargos autorizados (Discord)." },
      allowed_channel_ids: { type: "array", items: { type: "string" }, maxItems: 50, description: "IDs externos de canais permitidos." },
      embed_config: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 256 },
          description: { type: "string", maxLength: 4000 },
          color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$", description: "Cor hex, ex: #5865F2" },
          url: { type: "string", format: "uri" },
          image_url: { type: "string", format: "uri" },
          thumbnail_url: { type: "string", format: "uri" },
          footer: { type: "string", maxLength: 256 },
          fields: {
            type: "array",
            maxItems: 25,
            items: {
              type: "object",
              required: ["name", "value"],
              properties: {
                name: { type: "string", maxLength: 256 },
                value: { type: "string", maxLength: 1024 },
                inline: { type: "boolean", default: false },
              },
            },
          },
        },
      },
      components_config: {
        type: "object",
        properties: {
          colunas: { type: "integer", minimum: 1, maximum: 5, default: 2 },
          buttons: {
            type: "array",
            maxItems: 15,
            items: {
              type: "object",
              required: ["label"],
              properties: {
                label: { type: "string", maxLength: 80 },
                style: { type: "string", enum: ["primary", "secondary", "success", "danger", "link"], default: "primary" },
                url: { type: "string", format: "uri", description: "Obrigatório para style=link" },
                reply_text: { type: "string", maxLength: 1500, description: "Resposta enviada ao clicar no botão." },
                role_id: { type: "string", description: "ID de cargo para alternar no Discord ao clicar." },
                emoji: { type: "string", maxLength: 16 },
              },
            },
          },
        },
      },
    },
  };
}

export function escapeTelegramHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function formatRichCommandAsTelegramHtml(cmd: {
  response_text: string;
  embed_config?: CommandEmbedConfig | null;
}): string {
  const embed = cmd.embed_config;
  if (!embed) {
    return escapeTelegramHtml(cmd.response_text);
  }
  const parts: string[] = [];
  if (cmd.response_text?.trim()) {
    parts.push(escapeTelegramHtml(cmd.response_text.trim()));
  }
  if (embed.title) {
    parts.push(`<b>${escapeTelegramHtml(embed.title)}</b>`);
  }
  if (embed.description) {
    parts.push(escapeTelegramHtml(embed.description));
  }
  if (Array.isArray(embed.fields) && embed.fields.length > 0) {
    for (const f of embed.fields) {
      parts.push(`<b>${escapeTelegramHtml(f.name)}:</b> ${escapeTelegramHtml(f.value)}`);
    }
  }
  if (embed.footer) {
    parts.push(`<i>${escapeTelegramHtml(embed.footer)}</i>`);
  }
  return parts.join("\n\n").slice(0, 4096) || escapeTelegramHtml(cmd.response_text);
}
