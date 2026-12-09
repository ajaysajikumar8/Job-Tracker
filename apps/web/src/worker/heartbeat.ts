import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "../data-dir";

export const HEARTBEAT_INTERVAL_MS = 10_000;
export const HEARTBEAT_STALE_MS = 30_000;

/** A file, not a database row: the web app can check it with one `stat` and the worker adds no DB writes. */
export const heartbeatPath = () => join(dataDir(), "worker.heartbeat");

/** Rewriting the file moves its mtime, which is all the web app reads. It holds the worker's pid. */
export const touchHeartbeat = (path = heartbeatPath()) => writeFile(path, String(process.pid));

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The pid of another worker that is alive and beating on this data folder, if there is one. Two
 * workers take each other's tasks, and one running older code can end a task it cannot read as done.
 * A worker that has just stopped leaves a dead pid, so a quick restart passes; a file with no pid,
 * written before pids were kept, cannot be told apart and is let through.
 */
export async function otherWorker(
  path = heartbeatPath(),
  now = Date.now(),
  alive = isRunning,
): Promise<number | null> {
  try {
    if (now - (await stat(path)).mtimeMs > HEARTBEAT_STALE_MS) return null;
    const pid = Number.parseInt(await readFile(path, "utf8"), 10);
    return Number.isInteger(pid) && pid > 0 && pid !== process.pid && alive(pid) ? pid : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function isHeartbeatFresh(path = heartbeatPath(), now = Date.now()): Promise<boolean> {
  try {
    return now - (await stat(/*turbopackIgnore: true*/ path)).mtimeMs <= HEARTBEAT_STALE_MS;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
