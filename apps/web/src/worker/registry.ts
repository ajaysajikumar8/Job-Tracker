import type { z } from "zod";
import type { Executor } from "../db/repositories/executor";

/** Thrown for a failure that retrying cannot fix. The task ends as `failed` at once. */
export class PermanentTaskError extends Error {
  override name = "PermanentTaskError";
}

/**
 * Thrown when the work cannot be done right now but nothing is wrong with the task (the AI provider
 * is down). The task goes back in the queue to run again after `delayMs`, and the attempt is not
 * counted, so waiting never uses up its retries.
 */
export class DeferTaskError extends Error {
  override name = "DeferTaskError";
  constructor(
    message: string,
    readonly delayMs: number,
  ) {
    super(message);
  }
}

export type TaskContext = {
  db: Executor;
  /** Aborted when the worker is shutting down. Long handlers should stop when it fires. */
  signal: AbortSignal;
  taskId: string;
  /** Asks the worker to exit with code 75 once this task is marked done, so the launcher restarts both processes. */
  requestRestart: () => void;
};

export type TaskHandler = {
  /** False for tasks that must not run twice (ADR 0008 `backup_restore`): no retry, no stale re-queue. */
  retry: boolean;
  /** Payload fields that hold a secret. The runner removes them whenever the task ends, however it ends. */
  secretFields: readonly string[];
  execute(payload: unknown, context: TaskContext): Promise<void>;
};

export type HandlerRegistry = Record<string, TaskHandler>;

/** Pairs a handler with the Zod schema of its payload. Invalid payloads never reach `run`. */
export function defineHandler<S extends z.ZodType>(spec: {
  payload: S;
  run: (payload: z.output<S>, context: TaskContext) => Promise<void>;
  retry?: false;
  secretFields?: readonly string[];
}): TaskHandler {
  return {
    retry: spec.retry !== false,
    secretFields: spec.secretFields ?? [],
    async execute(raw, context) {
      const parsed = spec.payload.safeParse(raw);
      if (!parsed.success) {
        // Paths and messages only: the payload may hold a secret (the backup key).
        const issues = parsed.error.issues.map(
          (i) => `${i.path.join(".") || "(payload)"}: ${i.message}`,
        );
        throw new PermanentTaskError(`Invalid payload: ${issues.join("; ")}`);
      }
      await spec.run(parsed.data, context);
    },
  };
}
