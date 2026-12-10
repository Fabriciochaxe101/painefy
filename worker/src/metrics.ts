export type WorkerOpKind =
  | "sql_read"
  | "sql_write"
  | "rpc"
  | "auth"
  | "realtime_event";

export interface WorkerMetricsBucket {
  httpRequests: number;
  sqlReads: number;
  sqlWrites: number;
  rpcCalls: number;
  authCalls: number;
  realtimeEvents: number;
}

export interface WorkerMetricsSnapshot extends WorkerMetricsBucket {
  startedAtMs: number;
  realtimeChannelsActive: number;
  logsEmitted: number;
  logsSuppressed: number;
  byOrigin: Record<string, WorkerMetricsBucket>;
  byTarget: Record<string, WorkerMetricsBucket>;
}

function emptyBucket(): WorkerMetricsBucket {
  return {
    httpRequests: 0,
    sqlReads: 0,
    sqlWrites: 0,
    rpcCalls: 0,
    authCalls: 0,
    realtimeEvents: 0,
  };
}

function applyOp(bucket: WorkerMetricsBucket, kind: WorkerOpKind) {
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

export class WorkerMetricsTracker {
  private startedAtMs = Date.now();
  private totals = emptyBucket();
  private byOrigin = new Map<string, WorkerMetricsBucket>();
  private byTarget = new Map<string, WorkerMetricsBucket>();
  private activeChannels = new Set<string>();
  private logsEmitted = 0;
  private logsSuppressed = 0;

  record(kind: WorkerOpKind, origin: string, target: string): void {
    applyOp(this.totals, kind);
    let o = this.byOrigin.get(origin);
    if (!o) {
      o = emptyBucket();
      this.byOrigin.set(origin, o);
    }
    applyOp(o, kind);

    let t = this.byTarget.get(target);
    if (!t) {
      t = emptyBucket();
      this.byTarget.set(target, t);
    }
    applyOp(t, kind);
  }

  setChannelState(channelName: string, subscribed: boolean): void {
    if (subscribed) this.activeChannels.add(channelName);
    else this.activeChannels.delete(channelName);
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

  getSnapshot(): WorkerMetricsSnapshot {
    const byOriginObj: Record<string, WorkerMetricsBucket> = {};
    for (const [k, v] of this.byOrigin.entries()) byOriginObj[k] = { ...v };
    const byTargetObj: Record<string, WorkerMetricsBucket> = {};
    for (const [k, v] of this.byTarget.entries()) byTargetObj[k] = { ...v };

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

export const workerMetrics = new WorkerMetricsTracker();

const WRITE_VERBS = new Set(["insert", "upsert", "update", "delete"]);

function wrapBuilder<T extends object>(
  builder: T,
  table: string,
  origin: string,
  tracker: WorkerMetricsTracker,
  initialOp: "sql_read" | "sql_write" = "sql_read"
): T {
  let opKind: "sql_read" | "sql_write" = initialOp;
  let committed = false;

  const commit = () => {
    if (committed) return;
    committed = true;
    tracker.record(opKind, origin, `table:${table}`);
  };

  return new Proxy(builder, {
    get(target, prop, receiver) {
      if (prop === "then") {
        const thenFn = Reflect.get(target, prop, receiver);
        if (typeof thenFn === "function") {
          return function (ok?: unknown, fail?: unknown) {
            commit();
            return thenFn.call(target, ok, fail);
          };
        }
      }
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      const methodName = String(prop);
      return function (...args: unknown[]) {
        if (WRITE_VERBS.has(methodName)) {
          opKind = "sql_write";
        }
        const next = value.apply(target, args);
        if (next && typeof next === "object") {
          return wrapBuilder(next as object, table, origin, tracker, opKind);
        }
        return next;
      };
    },
  });
}

export function createInstrumentedWorkerAdmin<T extends object>(
  client: T,
  tracker: WorkerMetricsTracker = workerMetrics,
  resolveOrigin: () => string = () => "worker"
): T {
  return new Proxy(client, {
    get(target, prop) {
      const value = Reflect.get(target, prop);

      if (prop === "from" && typeof value === "function") {
        return function (table: string, ...rest: unknown[]) {
          const qb = value.apply(target, [table, ...rest]);
          if (qb && typeof qb === "object") {
            return wrapBuilder(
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
          const wrapCh = (obj: object): object =>
            new Proxy(obj, {
              get(chTgt, chProp, chRecv) {
                const chVal = Reflect.get(chTgt, chProp, chRecv);
                if (chProp === "on" && typeof chVal === "function") {
                  return function (
                    type: string,
                    filter: unknown,
                    cb: (...args: unknown[]) => unknown
                  ) {
                    const wrappedCb = (...args: unknown[]) => {
                      tracker.record(
                        "realtime_event",
                        `realtime:${name}`,
                        `channel:${name}`
                      );
                      return cb(...args);
                    };
                    const next = chVal.apply(chTgt, [type, filter, wrappedCb]);
                    return next && typeof next === "object"
                      ? wrapCh(next as object)
                      : next;
                  };
                }
                if (chProp === "subscribe" && typeof chVal === "function") {
                  return function (cb?: (status: string, err?: unknown) => void) {
                    return chVal.call(chTgt, (status: string, err?: unknown) => {
                      tracker.setChannelState(String(name), status === "SUBSCRIBED");
                      cb?.(status, err);
                    });
                  };
                }
                return typeof chVal === "function" ? chVal.bind(chTgt) : chVal;
              },
            });
          return wrapCh(ch as object);
        };
      }

      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
