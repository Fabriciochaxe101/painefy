/**
 * Rate limiter e fila para Telegram Bot API:
 * - Global: até 30 mensagens/segundo
 * - Por chat individual: até 1 mensagem/segundo
 * - Por grupo/supergrupo: até 20 mensagens/minuto
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class TelegramRateLimiter {
  private globalTimestamps: number[] = [];
  private perChatLastAt = new Map<string, number>();
  private perGroupMinute = new Map<string, number[]>();
  private chatQueues = new Map<string, Promise<unknown>>();
  private globalGate: Promise<void> = Promise.resolve();

  enqueue<T>(
    chatKey: string,
    isGroup: boolean,
    fn: () => Promise<T>
  ): Promise<T> {
    const prev = this.chatQueues.get(chatKey) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        await this.acquireSlot(chatKey, isGroup);
        return fn();
      });
    this.chatQueues.set(chatKey, next);
    return next;
  }

  private async acquireSlot(chatKey: string, isGroup: boolean): Promise<void> {
    // Serializa reserva de slot global para evitar condição de corrida
    const prevGate = this.globalGate;
    let release!: () => void;
    this.globalGate = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prevGate;
    try {
      while (true) {
        const now = Date.now();
        this.globalTimestamps = this.globalTimestamps.filter(
          (ts) => now - ts < 1000
        );

        let waitMs = 0;

        // 1. Limite global: 30/s
        if (this.globalTimestamps.length >= 30) {
          const oldest = this.globalTimestamps[0];
          waitMs = Math.max(waitMs, 1000 - (now - oldest) + 10);
        }

        // 2. Limite por chat: 1/s
        const lastChat = this.perChatLastAt.get(chatKey) ?? 0;
        if (now - lastChat < 1000) {
          waitMs = Math.max(waitMs, 1000 - (now - lastChat) + 10);
        }

        // 3. Limite por grupo: 20/min
        if (isGroup) {
          const history = (this.perGroupMinute.get(chatKey) ?? []).filter(
            (ts) => now - ts < 60_000
          );
          this.perGroupMinute.set(chatKey, history);
          if (history.length >= 20) {
            waitMs = Math.max(waitMs, 60_000 - (now - history[0]) + 25);
          }
        }

        if (waitMs <= 0) {
          this.globalTimestamps.push(now);
          this.perChatLastAt.set(chatKey, now);
          if (isGroup) {
            const history = this.perGroupMinute.get(chatKey) ?? [];
            history.push(now);
            this.perGroupMinute.set(chatKey, history);
          }
          return;
        }

        await sleep(Math.min(waitMs, 5000));
      }
    } finally {
      release();
    }
  }
}

export const telegramRateLimiter = new TelegramRateLimiter();
