import { generateWebhookSecret, hashSecretSha256 } from "../security/crypto.ts";

export interface TelegramBotWebhookClient<TUpdate extends string = string> {
  setWebhook: (
    url: string,
    other?: { secret_token?: string; allowed_updates?: readonly TUpdate[] }
  ) => Promise<unknown>;
}

/**
 * Gera um novo secret_token aleatório, registra no Telegram via setWebhook
 * e SOMENTE em caso de sucesso persiste o novo hash SHA-256 no banco.
 */
export async function rotateTelegramWebhookSecret<
  TUpdate extends string = string,
>(opts: {
  botApi: TelegramBotWebhookClient<TUpdate>;
  admin: {
    from: (table: "community_secrets") => {
      update: (patch: { webhook_secret_hash: string; updated_at: string }) => {
        eq: (
          col: "community_id",
          val: string
        ) => PromiseLike<{ error?: { message?: string } | null }>;
      };
    };
  };
  communityId: string;
  webhookUrl: string;
  allowedUpdates: readonly TUpdate[];
}): Promise<{ webhookSecretHash: string }> {
  const newSecret = generateWebhookSecret();

  await opts.botApi.setWebhook(opts.webhookUrl, {
    secret_token: newSecret,
    allowed_updates: [...opts.allowedUpdates],
  });

  const webhookSecretHash = hashSecretSha256(newSecret);
  const { error } = await opts.admin
    .from("community_secrets")
    .update({
      webhook_secret_hash: webhookSecretHash,
      updated_at: new Date().toISOString(),
    })
    .eq("community_id", opts.communityId);

  if (error) {
    throw new Error(
      `Webhook atualizado no Telegram, mas falhou ao gravar hash: ${error.message ?? "erro"}`
    );
  }

  return { webhookSecretHash };
}
