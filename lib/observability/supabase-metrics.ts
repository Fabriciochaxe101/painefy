export type SupabaseOperationKind =
  | "sql_read"
  | "sql_write"
  | "rpc"
  | "auth"
  | "realtime_event";

export interface SupabaseMetricsBucket {
  httpRequests: number;
  sqlReads: number;
  sqlWrites: number;
  rpcCalls: number;
  authCalls: number;
  realtimeEvents: number;
}

export interface SupabaseMetricsSnapshot extends SupabaseMetricsBucket {
  startedAtMs: number;
  realtimeChannelsActive: number;
  logsEmitted: number;
  logsSuppressed: number;
  byOrigin: Record<string, SupabaseMetricsBucket>;
  byTarget: Record<string, SupabaseMetricsBucket>;
}

function emptyBucket(): SupabaseMetricsBucket {
  return {
    httpRequests: 0,
    sqlReads: 0,
    sqlWrites: 0,
    rpcCalls: 0,
    authCalls: 0,
    realtimeEvents: 0,
  };
}

function addOp(bucket: SupabaseMetricsBucket, kind: SupabaseOperationKind) {
  if (kind === "sql_read") {
    bucket.httpRequests += 1;
    bucket.sqlReads += 1;
  } else if (kind === "sql_write") {
    bucket.httpRequests += 1;
    bucket.sqlWrites += 1;
  } else if (kind === "rpc") {
    bucket.httpRequests += 1;
    bucket.rpcCalls += 1;
  } else if (kind === "auth") {
    bucket.httpRequests += 1;
    bucket.authCalls += 1;
  } else if (kind === "realtime_event") {
    bucket.realtimeEvents += 1;
  }
}

/**
 * Contador em memória livre de PII e sem escritas no Supabase.
 * Permite medir exatamente operações HTTP, SQL (leitura/escrita), RPC, Auth, Realtime e logs.
 */
export class SupabaseMetricsTracker {
  private startedAtMs = Date.now();
  private totals = emptyBucket();
  private byOrigin = new Map<string, SupabaseMetricsBucket>();
  private byTarget = new Map<string, SupabaseMetricsBucket>();
  private activeChannels = new Set<string>();
  private logsEmitted = 0;
  private logsSuppressed = 0;

  record(kind: SupabaseOperationKind, origin: string, target: string): void {
    addOp(this.totals, kind);

    let origBucket = this.byOrigin.get(origin);
    if (!origBucket) {
      origBucket = emptyBucket();
      this.byOrigin.set(origin, origBucket);
    }
    addOp(origBucket, kind);

    let tgtBucket = this.byTarget.get(target);
    if (!tgtBucket) {
      tgtBucket = emptyBucket();
      this.byTarget.set(target, tgtBucket);
    }
    addOp(tgtBucket, kind);
  }

  setChannelState(channelName: string, subscribed: boolean): void {
    if (subscribed) {
      this.activeChannels.add(channelName);
    } else {
      this.activeChannels.delete(channelName);
    }
  }

  recordLog(emitted: boolean): void {
    if (emitted) this.logsEmitted += 1;
    else this.logsSuppressed += 1;
  }

  reset(nowMs = Date.now()): void {
    this.startedAtMs = nowMs;
    this.totals = emptyBucket();
    this.byOrigin.clear();
    this.byTarget.clear();
    this.logsEmitted = 0;
    this.logsSuppressed = 0;
  }

  getSnapshot(): SupabaseMetricsSnapshot {
    const byOriginObj: Record<string, SupabaseMetricsBucket> = {};
    for (const [k, v] of this.byOrigin.entries()) {
      byOriginObj[k] = { ...v };
    }
    const byTargetObj: Record<string, SupabaseMetricsBucket> = {};
    for (const [k, v] of this.byTarget.entries()) {
      byTargetObj[k] = { ...v };
    }
    return {
      ...this.totals,
      startedAtMs: this.startedAtMs,
      realtimeChannelsActive: this.activeChannels.size,
      logsEmitted: this.logsEmitted,
      logsSuppressed: this.logsSuppressed,
      byOrigin: byOriginObj,
      byTarget: byTargetObj,
    };
  }
}

export const globalSupabaseMetrics = new SupabaseMetricsTracker();

const WRITE_METHODS = new Set(["insert", "upsert", "update", "delete"]);

function wrapQueryBuilder<T extends object>(
  builder: T,
  table: string,
  origin: string,
  tracker: SupabaseMetricsTracker,
  initialOp: "sql_read" | "sql_write" = "sql_read"
): T {
  let opKind: "sql_read" | "sql_write" = initialOp;
  let recorded = false;

  const commitOnce = () => {
    if (recorded) return;
    recorded = true;
    tracker.record(opKind, origin, `table:${table}`);
  };

  const proxy: T = new Proxy(builder, {
    get(target, prop, receiver) {
      if (prop === "then") {
        const thenFn = Reflect.get(target, prop, receiver);
        if (typeof thenFn === "function") {
          return function (
            onFulfilled?: unknown,
            onRejected?: unknown
          ) {
            commitOnce();
            return thenFn.call(target, onFulfilled, onRejected);
          };
        }
      }
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;

      const methodName = String(prop);
      return function (...args: unknown[]) {
        if (WRITE_METHODS.has(methodName)) {
          opKind = "sql_write";
        }
        const res = value.apply(target, args);
        if (res && typeof res === "object") {
          return wrapQueryBuilder(
            res as object,
            table,
            origin,
            tracker,
            opKind
          );
        }
        return res;
      };
    },
  });

  return proxy;
}

/**
 * Envolve um SupabaseClient sem alterar comportamento, contabilizando reads/writes/RPC/Auth/Realtime.
 */
export function createInstrumentedSupabaseClient<T extends object>(
  client: T,
  tracker: SupabaseMetricsTracker,
  resolveOrigin: () => string = () => "app"
): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);

      if (prop === "from" && typeof value === "function") {
        return function (table: string, ...rest: unknown[]) {
          const qb = value.apply(target, [table, ...rest]);
          if (qb && typeof qb === "object") {
            return wrapQueryBuilder(
              qb as object,
              String(table),
              resolveOrigin(),
              tracker
            );
          }
          return qb;
        };
      }

      if (prop === "rpc" && typeof value === "function") {
        return function (fnName: string, ...rest: unknown[]) {
          const origin = resolveOrigin();
          const res = value.apply(target, [fnName, ...rest]);
          if (res && typeof res === "object") {
            let committed = false;
            return new Proxy(res as object, {
              get(rpcTarget, rpcProp, rpcRecv) {
                if (rpcProp === "then") {
                  const thenFn = Reflect.get(rpcTarget, rpcProp, rpcRecv);
                  if (typeof thenFn === "function") {
                    return function (ok?: unknown, fail?: unknown) {
                      if (!committed) {
                        committed = true;
                        tracker.record("rpc", origin, `rpc:${String(fnName)}`);
                      }
                      return thenFn.call(rpcTarget, ok, fail);
                    };
                  }
                }
                return Reflect.get(rpcTarget, rpcProp, rpcRecv);
              },
            });
          }
          tracker.record("rpc", origin, `rpc:${String(fnName)}`);
          return res;
        };
      }

      if (prop === "channel" && typeof value === "function") {
        return function (name: string, ...rest: unknown[]) {
          const ch = value.apply(target, [name, ...rest]);
          if (!ch || typeof ch !== "object") return ch;
          const wrapChannel = (channelObj: object): object =>
            new Proxy(channelObj, {
              get(chTarget, chProp, chRecv) {
                const chVal = Reflect.get(chTarget, chProp, chRecv);
                if (chProp === "on" && typeof chVal === "function") {
                  return function (
                    type: string,
                    filter: unknown,
                    cb: (...cbArgs: unknown[]) => unknown
                  ) {
                    const wrappedCb = (...cbArgs: unknown[]) => {
                      tracker.record(
                        "realtime_event",
                        `realtime:${name}`,
                        `channel:${name}`
                      );
                      return cb(...cbArgs);
                    };
                    const nextCh = chVal.apply(chTarget, [
                      type,
                      filter,
                      wrappedCb,
                    ]);
                    return nextCh && typeof nextCh === "object"
                      ? wrapChannel(nextCh as object)
                      : nextCh;
                  };
                }
                if (chProp === "subscribe" && typeof chVal === "function") {
                  return function (
                    cb?: (status: string, err?: unknown) => void
                  ) {
                    return chVal.call(
                      chTarget,
                      (status: string, err?: unknown) => {
                        tracker.setChannelState(
                          String(name),
                          status === "SUBSCRIBED"
                        );
                        cb?.(status, err);
                      }
                    );
                  };
                }
                return typeof chVal === "function"
                  ? chVal.bind(chTarget)
                  : chVal;
              },
            });
          return wrapChannel(ch as object);
        };
      }

      if (prop === "auth" && value && typeof value === "object") {
        return new Proxy(value as object, {
          get(authTarget, authProp, authRecv) {
            const authVal = Reflect.get(authTarget, authProp, authRecv);
            if (typeof authVal !== "function") return authVal;
            return function (...args: unknown[]) {
              tracker.record("auth", resolveOrigin(), `auth:${String(authProp)}`);
              return authVal.apply(authTarget, args);
            };
          },
        });
      }

      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
