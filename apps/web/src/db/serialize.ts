import type { Client, Transaction } from "@libsql/client";

export class DbLockTimeoutError extends Error {
  override name = "DbLockTimeoutError";
  constructor(timeoutMs: number) {
    super(
      `Waited ${timeoutMs} ms for another database operation in this process to finish. ` +
        "Inside db.transaction(), use the `tx` argument, never `db`.",
    );
  }
}

/**
 * A first-in-first-out lock for one process. Waiting is async, so the event loop keeps running.
 * The returned function releases the lock; calling it twice is harmless.
 */
function createLock(timeoutMs: number) {
  let held = false;
  const queue: (() => void)[] = [];

  return async function acquire(): Promise<() => void> {
    if (held) {
      await new Promise<void>((resolve, reject) => {
        const turn = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          queue.splice(queue.indexOf(turn), 1);
          reject(new DbLockTimeoutError(timeoutMs));
        }, timeoutMs);
        queue.push(turn);
      });
    }
    held = true;

    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = queue.shift();
      if (next) next();
      else held = false;
    };
  };
}

/** Methods that talk to the database. Each one runs alone, in arrival order. */
const SERIALIZED = new Set(["execute", "batch", "executeMultiple", "migrate"]);

/** Hands the object's own methods back bound to it, because libsql classes use private fields. */
function passthrough(target: object, prop: string | symbol) {
  const value = Reflect.get(target, prop, target);
  return typeof value === "function" ? value.bind(target) : value;
}

/**
 * The libsql driver is synchronous. If one write transaction is open (it spans `await`s) and the
 * same process starts another write, the second one blocks the whole event loop for the full
 * busy_timeout, so the first can never finish, and then fails with SQLITE_BUSY.
 *
 * This puts one lock in front of the client. A call, or a whole transaction from `transaction()`
 * until commit, rollback or close, waits its turn without blocking anything. Other processes (web and
 * worker are separate ones) are still handled by SQLite's own lock and busy_timeout.
 */
export function serializeClient(client: Client, timeoutMs: number): Client {
  const acquire = createLock(timeoutMs);

  const wrapTransaction = (tx: Transaction, release: () => void): Transaction =>
    new Proxy(tx, {
      get(target, prop) {
        if (prop === "commit" || prop === "rollback" || prop === "close") {
          return async () => {
            try {
              return await (target[prop] as () => unknown)();
            } finally {
              release();
            }
          };
        }
        return passthrough(target, prop);
      },
    });

  return new Proxy(client, {
    get(target, prop) {
      if (typeof prop === "string" && SERIALIZED.has(prop)) {
        const method = Reflect.get(target, prop, target) as (
          ...args: unknown[]
        ) => Promise<unknown>;
        return async (...args: unknown[]) => {
          const release = await acquire();
          try {
            return await method.apply(target, args);
          } finally {
            release();
          }
        };
      }
      if (prop === "transaction") {
        return async (...args: Parameters<Client["transaction"]>) => {
          const release = await acquire();
          try {
            return wrapTransaction(await target.transaction(...args), release);
          } catch (error) {
            release();
            throw error;
          }
        };
      }
      return passthrough(target, prop);
    },
  });
}
