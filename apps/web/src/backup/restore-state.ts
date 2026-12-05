import { existsSync } from "node:fs";
import { restoreFailure } from "../bootstrap-notices";
import { pendingPath } from "./restore";

/**
 * What the restore section shows, from the latest restore task, whether a restored database is
 * waiting, and whether the last start could not put one in place.
 */
export type RestoreState = {
  /** A restore is queued or running. */
  running: boolean;
  /** The restored database is staged and waits for the app to restart. */
  pending: boolean;
  /** Queued so long that the background worker is probably not running. */
  stalled: boolean;
  /** Why the last restore did not go ahead, if it failed. */
  failure: string | null;
};

const STALLED_AFTER_MS = 20_000;

export function restoreState(
  task: { status: string; lastError: string | null; createdAt: number } | null,
  dataDir: string,
  now = Date.now(),
): RestoreState {
  const running = task?.status === "queued" || task?.status === "running";
  return {
    running,
    pending: existsSync(/*turbopackIgnore: true*/ pendingPath(dataDir)),
    stalled: running && task !== null && now - task.createdAt > STALLED_AFTER_MS,
    // The task of a restore that fails at the swap is already marked done (ADR 0008, step 7).
    failure:
      task?.status === "failed"
        ? (task.lastError ?? "Unknown error.")
        : (restoreFailure(dataDir) ?? null),
  };
}
