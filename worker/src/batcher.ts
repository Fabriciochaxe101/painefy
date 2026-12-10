export interface BatcherOptions<TValue> {
  name: string;
  maxBatchSize?: number;
  maxWaitMs?: number;
  maxBufferedKeys?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  merge: (existing: TValue, incoming: TValue) => TValue;
  onFlush: (items: Array<{ key: string; value: TValue }>) => Promise<void>;
  onError?: (err: unknown, droppedCount: number) => void;
}

interface PendingBatchItem<TValue> {
  value: TValue;
  attempts: number;
}

/**
 * Agrupador limitado em memória para operações não críticas (contadores,
 * telemetria e timestamps agregados) com flush por tamanho/tempo, retry com
 * backoff e descarga garantida no encerramento gracioso.
 */
export class BoundedBatchProcessor<TValue> {
  readonly name: string;
  private readonly maxBatchSize: number;
  private readonly maxWaitMs: number;
  private readonly maxBufferedKeys: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly mergeFn: (existing: TValue, incoming: TValue) => TValue;
  private readonly onFlushFn: (
    items: Array<{ key: string; value: TValue }>
  ) => Promise<void>;
  private readonly onErrorFn?: (err: unknown, droppedCount: number) => void;

  private readonly pending = new Map<string, PendingBatchItem<TValue>>();
  private waitTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private flushingPromise: Promise<void> | null = null;
  private closed = false;

  constructor(options: BatcherOptions<TValue>) {
    this.name = options.name;
    this.maxBatchSize = Math.max(1, Math.floor(options.maxBatchSize ?? 50));
    this.maxWaitMs = Math.max(100, Math.floor(options.maxWaitMs ?? 30_000));
    this.maxBufferedKeys = Math.max(
      this.maxBatchSize,
      Math.floor(options.maxBufferedKeys ?? 500)
    );
    this.maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 3));
    this.baseBackoffMs = Math.max(100, Math.floor(options.baseBackoffMs ?? 2_000));
    this.mergeFn = options.merge;
    this.onFlushFn = options.onFlush;
    this.onErrorFn = options.onError;
  }

  enqueue(key: string, value: TValue): void {
    if (this.closed || !key) return;

    const existing = this.pending.get(key);
    if (existing) {
      existing.value = this.mergeFn(existing.value, value);
    } else {
      while (this.pending.size >= this.maxBufferedKeys) {
        const oldestKey = this.pending.keys().next().value;
        if (oldestKey === undefined) break;
        this.pending.delete(oldestKey);
      }
      this.pending.set(key, { value, attempts: 0 });
    }

    if (this.pending.size >= this.maxBatchSize) {
      void this.flush();
      return;
    }

    this.ensureWaitTimer();
  }

  private ensureWaitTimer(): void {
    if (this.waitTimer || this.closed) return;
    this.waitTimer = setTimeout(() => {
      this.waitTimer = null;
      void this.flush();
    }, this.maxWaitMs);
    this.waitTimer.unref?.();
  }

  async flush(): Promise<void> {
    if (this.flushingPromise) {
      return this.flushingPromise;
    }

    if (this.waitTimer) {
      clearTimeout(this.waitTimer);
      this.waitTimer = null;
    }

    if (this.pending.size === 0) return;

    this.flushingPromise = (async () => {
      const batchEntries = Array.from(this.pending.entries()).slice(
        0,
        this.maxBatchSize
      );
      for (const [k] of batchEntries) {
        this.pending.delete(k);
      }

      try {
        await this.onFlushFn(
          batchEntries.map(([key, item]) => ({ key, value: item.value }))
        );
      } catch (err) {
        let highestAttempt = 0;
        let dropped = 0;
        for (const [key, item] of batchEntries) {
          const nextAttempt = item.attempts + 1;
          highestAttempt = Math.max(highestAttempt, nextAttempt);
          if (nextAttempt <= this.maxRetries && this.pending.size < this.maxBufferedKeys) {
            const current = this.pending.get(key);
            if (current) {
              current.value = this.mergeFn(item.value, current.value);
              current.attempts = Math.max(current.attempts, nextAttempt);
            } else {
              this.pending.set(key, { value: item.value, attempts: nextAttempt });
            }
          } else {
            dropped += 1;
          }
        }
        this.onErrorFn?.(err, dropped);

        if (this.pending.size > 0 && !this.closed && !this.retryTimer) {
          const delayMs = this.baseBackoffMs * Math.pow(2, Math.max(0, highestAttempt - 1));
          this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            void this.flush();
          }, delayMs);
          this.retryTimer.unref?.();
        }
      } finally {
        this.flushingPromise = null;
      }

      if (this.pending.size >= this.maxBatchSize && !this.closed) {
        await this.flush();
      } else if (this.pending.size > 0 && !this.closed && !this.retryTimer) {
        this.ensureWaitTimer();
      }
    })();

    return this.flushingPromise;
  }

  async shutdownFlush(): Promise<void> {
    this.closed = true;
    if (this.waitTimer) {
      clearTimeout(this.waitTimer);
      this.waitTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    while (this.pending.size > 0) {
      const before = this.pending.size;
      await this.flush();
      if (this.pending.size >= before) break;
    }
  }

  get size(): number {
    return this.pending.size;
  }
}
