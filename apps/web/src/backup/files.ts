import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Where finished backups live: `data/backups/` (ADR 0008). Plain files, never in the database, so
// they survive a restore and the "last backup" date cannot drift from what is on disk.

export const BACKUP_NAME = /^backup-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z\.zip$/;

/** The copy made of the current data just before a restore replaces it (ADR 0008, step 6). */
export const PRE_RESTORE_NAME =
  /^pre-restore-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z\.zip$/;
/** How many pre-restore copies are kept (ADR 0008, Resolved Question 3). */
export const KEEP_PRE_RESTORE = 3;

/** Written by the scheduler into `BACKUP_DIR`. Its own prefix, so pruning never takes a manual backup. */
export const SCHEDULED_NAME = /^auto-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z\.zip$/;
export const KEEP_SCHEDULED = 8;

export type BackupFile = { name: string; size: number; createdAt: number };

export const backupsDir = (dataDir: string) => join(dataDir, "backups");

function stampedName(prefix: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getUTCFullYear()}${two(now.getUTCMonth() + 1)}${two(now.getUTCDate())}`;
  const time = `${two(now.getUTCHours())}${two(now.getUTCMinutes())}${two(now.getUTCSeconds())}`;
  return `${prefix}-${date}T${time}${String(now.getUTCMilliseconds()).padStart(3, "0")}Z.zip`;
}

export const backupFileName = (now: Date) => stampedName("backup", now);
export const preRestoreFileName = (now: Date) => stampedName("pre-restore", now);

/** The creation time encoded in a backup's name, or undefined if the name is not one of ours. */
export function backupTime(name: string): number | undefined {
  const m = BACKUP_NAME.exec(name) ?? PRE_RESTORE_NAME.exec(name) ?? SCHEDULED_NAME.exec(name);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s, ms] = m.map(Number) as number[];
  return Date.UTC(y as number, (mo as number) - 1, d, h, mi, s, ms);
}

/**
 * Writes through a temporary name and renames, so a half-written file never has a backup's name.
 * `wx` refuses to overwrite an existing backup.
 */
async function writeInto(
  dir: string,
  name: string,
  bytes: Uint8Array,
  now: Date,
): Promise<BackupFile> {
  const temporary = join(dir, `.${name}.tmp`);
  try {
    await writeFile(temporary, bytes, { flag: "wx" });
    await rename(temporary, join(dir, name));
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  return { name, size: bytes.length, createdAt: now.getTime() };
}

async function writeNamed(dataDir: string, name: string, bytes: Uint8Array, now: Date) {
  const dir = backupsDir(dataDir);
  await mkdir(dir, { recursive: true });
  return writeInto(dir, name, bytes, now);
}

export const writeBackupFile = (dataDir: string, bytes: Uint8Array, now = new Date()) =>
  writeNamed(dataDir, backupFileName(now), bytes, now);

export const writePreRestoreFile = (dataDir: string, bytes: Uint8Array, now = new Date()) =>
  writeNamed(dataDir, preRestoreFileName(now), bytes, now);

/** Never creates the folder (see `runScheduledBackup`). */
export const writeScheduledFile = (folder: string, bytes: Uint8Array, now = new Date()) =>
  writeInto(folder, stampedName("auto", now), bytes, now);

async function listMatching(dir: string, pattern: RegExp): Promise<BackupFile[]> {
  let names: string[];
  try {
    names = await readdir(/*turbopackIgnore: true*/ dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const found = await Promise.all(
    names
      .filter((name) => pattern.test(name))
      .map(async (name) => ({
        name,
        size: (await stat(/*turbopackIgnore: true*/ join(dir, name))).size,
        createdAt: backupTime(name) as number,
      })),
  );
  return found.sort((a, b) => b.createdAt - a.createdAt);
}

/** Finished backups, newest first. Anything else in the folder (temporary files, notes) is ignored. */
export const listBackups = (dataDir: string) => listMatching(backupsDir(dataDir), BACKUP_NAME);

export const listPreRestore = (dataDir: string) =>
  listMatching(backupsDir(dataDir), PRE_RESTORE_NAME);

async function prune(dir: string, newestFirst: BackupFile[], keep: number) {
  const old = newestFirst.slice(keep);
  await Promise.all(old.map((file) => rm(join(dir, file.name), { force: true })));
  return old.map((file) => file.name);
}

/** Deletes all but the newest `keep` pre-restore copies. Manual backups are never touched. */
export async function prunePreRestore(dataDir: string, keep = KEEP_PRE_RESTORE): Promise<string[]> {
  return prune(backupsDir(dataDir), await listPreRestore(dataDir), keep);
}

/** Deletes all but the newest scheduled backups in the user's folder, and nothing else there. */
export async function pruneScheduled(folder: string): Promise<string[]> {
  return prune(folder, await listMatching(folder, SCHEDULED_NAME), KEEP_SCHEDULED);
}
