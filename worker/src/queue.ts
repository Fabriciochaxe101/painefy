const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fila simples por comunidade com retry e backoff exponencial
 * para respeitar rate limits da API do Discord.
 */
export class CommunityTaskQueue {
  private queues = new Map<string, Promise<unknown>>();

  enqueue<T>(communityId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(communityId) ?? Promise.resolve();

    const next = previous
      .catch(() => undefined)
      .then(() => this.runWithRetry(task));

    this.queues.set(communityId, next);
    return next;
  }

  private async runWithRetry<T>(
    task: () => Promise<T>,
    maxAttempts = 3
  ): Promise<T> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await task();
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        const retryable =
          msg.includes("429") ||
          msg.includes("rate limit") ||
          msg.includes("timeout") ||
          msg.includes("econnreset");

        if (!retryable || attempt >= maxAttempts) {
          break;
        }

        const backoffMs = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
        await sleep(backoffMs);
      }
    }

    throw lastError;
  }
}
