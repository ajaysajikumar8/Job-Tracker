import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "../data-dir";

export const HEARTBEAT_INTERVAL_MS = 10_000;
export const HEARTBEAT_STALE_MS = 30_000;

/** A file, not a database row: the web app can check it with one `stat` and the worker adds no DB writes. */
export const heartbeatPath = () => join(dataDir(), "worker.heartbeat");

/** Rewriting the file moves its mtime, which is all the web app reads. */
export const touchHeartbeat = (path = heartbeatPath()) => writeFile(path, "");

export async function isHeartbeatFresh(path = heartbeatPath(), now = Date.now()): Promise<boolean> {
  try {
    return now - (await stat(/*turbopackIgnore: true*/ path)).mtimeMs <= HEARTBEAT_STALE_MS;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
