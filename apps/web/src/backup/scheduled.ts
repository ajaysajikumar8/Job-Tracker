import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { saveScheduledBackup } from "../db/repositories/backups";
import type { Executor } from "../db/repositories/executor";
import { getScheduledBackup } from "../db/repositories/settings";
import { createBackup } from "./export";
import { type BackupFile, pruneScheduled, writeScheduledFile } from "./files";

const isWithin = (path: string, parent: string) => {
  const from = relative(parent, path);
  return from !== ".." && !from.startsWith(`..${sep}`) && !isAbsolute(from);
};

/**
 * The folder must already exist: creating a missing one (an unmounted drive) would look like
 * success. It may not hold the live database or the project's `.env.local`, nor sit among the data.
 */
async function checkFolder(folder: string, dataDir: string, projectDir: string) {
  if (!isAbsolute(folder)) throw new Error(`BACKUP_DIR must be an absolute path, not ${folder}`);
  const target = await realpath(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw new Error(`The folder ${folder} does not exist`);
    throw error;
  });
  if (!(await stat(target)).isDirectory()) throw new Error(`${folder} is not a folder`);
  const [data, project] = await Promise.all([realpath(dataDir), realpath(projectDir)]);
  if (isWithin(target, data)) throw new Error("BACKUP_DIR must be outside the app's data folder");
  if (isWithin(data, target) || isWithin(project, target)) {
    throw new Error("BACKUP_DIR must not contain the app's data or project folder");
  }
}

/**
 * The `backup_scheduled` task (ADR 0011, stage 1): the usual encrypted backup, written to the
 * user's own folder, then the old scheduled ones pruned. The outcome is stored either way.
 */
export async function runScheduledBackup({
  db,
  key,
  dataDir,
  projectDir,
  folder,
  appVersion,
  schemaVersion,
  now = new Date(),
}: {
  db: Executor;
  key: string;
  dataDir: string;
  projectDir: string;
  folder: string;
  appVersion: string;
  schemaVersion: number;
  now?: Date;
}): Promise<BackupFile> {
  let lastOkAt = (await getScheduledBackup(db))?.lastOkAt ?? null;
  const record = (lastError: string | null) =>
    saveScheduledBackup(db, { folder, lastAttemptAt: now.getTime(), lastOkAt, lastError });
  try {
    await checkFolder(folder, dataDir, projectDir);
    const { bytes } = await createBackup({ db, key, appVersion, schemaVersion, now });
    const file = await writeScheduledFile(folder, bytes, now);
    lastOkAt = now.getTime();
    await pruneScheduled(folder);
    await record(null);
    return file;
  } catch (error) {
    await record((error instanceof Error ? error.message : String(error)).slice(0, 300));
    throw error;
  }
}
