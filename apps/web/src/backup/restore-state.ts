import { existsSync } from "node:fs";
import { pendingPath } from "./restore";

/** What the restore section shows, from the latest restore task and whether a restored database is waiting. */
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
    failure: task?.status === "failed" ? (task.lastError ?? "Unknown error.") : null,
  };
}
