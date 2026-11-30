import type { Executor } from "../db/repositories/executor";
import {
  claimNext,
  complete,
  fail,
  findStale,
  requeue,
  scrubPayload,
  type TaskRow,
} from "../db/repositories/tasks";
import { HEARTBEAT_INTERVAL_MS } from "./heartbeat";
import {
  DeferTaskError,
  type HandlerRegistry,
  PermanentTaskError,
  type TaskHandler,
} from "./registry";

export type RunnerOptions = {
  db: Executor;
  handlers: HandlerRegistry;
  log?: (message: string) => void;
  now?: () => number;
  pollMs?: number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  /** Longer than the longest task: `updated_at` is only set at claim time. */
  staleMs?: number;
  recoverEveryMs?: number;
  /** Called every `heartbeatMs` so the web app can tell the worker is alive. */
  heartbeat?: () => Promise<void>;
  heartbeatMs?: number;
  /** How long `stop()` lets the current task finish. Keep under the launcher's 10 s kill timer. */
  graceMs?: number;
  /** Called, not awaited, after a task that asked for a restart has been marked done. */
  onRestart?: () => void;
};

const MAX_ERROR_LENGTH = 1000;

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
  });

/** Error text for `last_error`: never the payload, which may hold a secret. */
const describe = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_LENGTH);

export function createRunner(options: RunnerOptions) {
  const {
    db,
    handlers,
    log = () => {},
    now = Date.now,
    pollMs = 2000,
    maxAttempts = 5,
    backoffBaseMs = 30_000,
    backoffMaxMs = 10 * 60_000,
    staleMs = 15 * 60_000,
    recoverEveryMs = 60_000,
    heartbeat: touch = async () => {},
    heartbeatMs = HEARTBEAT_INTERVAL_MS,
    graceMs = 8000,
  } = options;

  const shutdown = new AbortController();
  let inFlight: { task: TaskRow; handler: TaskHandler | undefined } | undefined;
  let loop: Promise<void> | undefined;
  let heartbeat: NodeJS.Timeout | undefined;

  const backoff = (attempts: number) => Math.min(backoffBaseMs * 2 ** (attempts - 1), backoffMaxMs);

  /** A secret in a payload never outlives its task: success, failure, crash and shutdown all end here. */
  async function scrub(task: TaskRow, handler: TaskHandler | undefined) {
    if (handler && handler.secretFields.length > 0) {
      await scrubPayload(db, task.id, handler.secretFields);
    }
  }

  /** Shutdown is not the task's fault: a retryable task goes back with its attempt returned. */
  async function release(task: TaskRow, handler: TaskHandler | undefined) {
    await scrub(task, handler);
    if (handler?.retry) {
      await requeue(db, task, { runAfter: now(), error: null, giveBackAttempt: true, now: now() });
    } else {
      await fail(db, task, "Interrupted by shutdown and not retryable", now());
    }
  }

  async function settleFailure(task: TaskRow, handler: TaskHandler | undefined, error: unknown) {
    if (shutdown.signal.aborted) return release(task, handler);
    await scrub(task, handler);

    const message = describe(error);
    if (error instanceof DeferTaskError && handler?.retry) {
      log(`task ${task.id} (${task.type}) is waiting: ${message}`);
      await requeue(db, task, {
        runAfter: now() + error.delayMs,
        error: message,
        giveBackAttempt: true,
        now: now(),
      });
      return;
    }
    log(`task ${task.id} (${task.type}) failed, attempt ${task.attempts}: ${message}`);
    const final =
      error instanceof PermanentTaskError || !handler?.retry || task.attempts >= maxAttempts;
    if (final) {
      await fail(db, task, message, now());
    } else {
      await requeue(db, task, {
        runAfter: now() + backoff(task.attempts),
        error: message,
        now: now(),
      });
    }
  }

  /** Runs one due task. Returns false when nothing was due. */
  async function runOnce(): Promise<boolean> {
    const task = await claimNext(db, now());
    if (!task) return false;

    const handler = handlers[task.type];
    inFlight = { task, handler };
    let restart = false;
    try {
      if (!handler) throw new PermanentTaskError(`Unknown task type "${task.type}"`);
      await handler.execute(task.payload, {
        db,
        signal: shutdown.signal,
        taskId: task.id,
        requestRestart: () => {
          restart = true;
        },
      });
      await scrub(task, handler);
      await complete(db, task, now());
      if (restart) options.onRestart?.();
    } catch (error) {
      await settleFailure(task, handler, error);
    } finally {
      inFlight = undefined;
    }
    return true;
  }

  /**
   * Tasks left in `running` by a worker that died. Judged by `updated_at`, so a crash is noticed
   * after `staleMs`. Only called between tasks, so it never touches this worker's own task.
   */
  async function recoverStale(): Promise<number> {
    const stale = await findStale(db, now() - staleMs);
    for (const task of stale) {
      const handler = handlers[task.type];
      const note = "The worker stopped while running this task";
      await scrub(task, handler);
      if (!handler?.retry || task.attempts >= maxAttempts) {
        await fail(db, task, note, now());
      } else {
        await requeue(db, task, { runAfter: now(), error: note, now: now() });
      }
      log(`recovered stale task ${task.id} (${task.type})`);
    }
    return stale.length;
  }

  async function run() {
    let lastRecovery = Number.NEGATIVE_INFINITY;
    while (!shutdown.signal.aborted) {
      try {
        if (now() - lastRecovery >= recoverEveryMs) {
          lastRecovery = now();
          await recoverStale();
        }
        if (await runOnce()) continue;
      } catch (error) {
        log(`worker loop error: ${describe(error)}`);
      }
      await sleep(pollMs, shutdown.signal);
    }
  }

  const beat = () => touch().catch((e) => log(`heartbeat failed: ${describe(e)}`));

  return {
    runOnce,
    recoverStale,
    start() {
      void beat();
      heartbeat = setInterval(beat, heartbeatMs);
      loop = run();
    },
    /** Stops claiming, lets the current task finish for `graceMs`, then releases it. */
    async stop() {
      shutdown.abort();
      clearInterval(heartbeat);
      if (!loop) return;
      await Promise.race([loop, sleep(graceMs)]);
      if (inFlight) await release(inFlight.task, inFlight.handler);
    },
  };
}
