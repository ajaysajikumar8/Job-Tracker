import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getTableColumns, inArray, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { openDatabase } from "../db/client";
import { migrateTo } from "../db/migrate-to";
import type { Executor } from "../db/repositories/executor";
import { LAST_RESTORE, setSetting } from "../db/repositories/settings";
import { enqueue } from "../db/repositories/tasks";
import { profile, settings } from "../db/schema";
import { schemas } from "../db/validation";
import { BackupFormatError, BackupKeyError } from "./errors";
import { createBackup } from "./export";
import { prunePreRestore, writePreRestoreFile } from "./files";
import { type OpenedBackup, openBackup, readBackup } from "./read";
import { EXPORTED, INSTALL_SPECIFIC_SETTINGS, type TableSpec } from "./registry";

/** A restore step failed for a reason the user can read. Nothing of their current data changed. */
export class RestoreError extends Error {
  override name = "RestoreError";
}

const DANGLING = new RestoreError("The backup's records point at records it does not contain.");

export const UPLOAD_NAME =
  /^upload-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.zip$/;
export const restoreDir = (dataDir: string) => join(dataDir, "restore");
export const pendingPath = (dataDir: string) => join(restoreDir(dataDir), "pending.json");

export type StageRestoreInput = {
  /** The current database: read for the pre-restore copy, never written. */
  db: Executor;
  dataDir: string;
  /** Name of the uploaded backup inside `data/restore/`. */
  upload: string;
  /** The recovery key the backup was made with. It may differ from the running one. */
  backupKey: string;
  /** The running `RECOVERY_KEY`, which encrypts the staged database. */
  runningKey: string;
  appVersion: string;
  /** How many migrations this build ships. */
  schemaVersion: number;
  migrationsFolder: string;
  /** Called as soon as decryption is over, whether it worked or not, so the key leaves the task row. */
  scrubKey: () => Promise<void>;
  now?: Date;
};

const COLUMN_PROPERTY = /^[a-z][A-Za-z0-9]*$/;
const toColumn = (property: string) => property.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

type Row = Record<string, unknown>;

/** What a value is stored as: JSON columns always as JSON text, other objects too, booleans as 0 and 1. */
function toDatabaseValue(value: unknown, isJson: boolean): unknown {
  if (value === null || value === undefined) return null;
  if (isJson || typeof value === "object") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

async function insertRows(
  tx: Executor,
  spec: TableSpec,
  rows: unknown[],
  uploaded: OpenedBackup["files"],
) {
  const jsonProperties = new Set(
    Object.entries(getTableColumns(spec.table))
      .filter(([, column]) => column.columnType === "SQLiteTextJson")
      .map(([property]) => property),
  );
  for (const row of rows) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new RestoreError(`The ${spec.name} data holds something that is not a row.`);
    }
    const entries = Object.entries(row as Row);
    if (entries.some(([property]) => !COLUMN_PROPERTY.test(property))) {
      throw new RestoreError(`The ${spec.name} data has a column this app does not recognise.`);
    }
    // What an export leaves out, such as a credential, is not taken back in from a file.
    if (spec.keep && !spec.keep(row as Row)) continue;
    const columns = entries.map(([property]) => sql.identifier(toColumn(property)));
    const values = entries.map(
      ([property, value]) => sql`${toDatabaseValue(value, jsonProperties.has(property))}`,
    );
    if (spec.blob) {
      const content = uploaded.get(String((row as Row).id));
      if (!content) throw new RestoreError("A file listed in the backup is missing from it.");
      columns.push(sql.identifier(spec.blob.column));
      values.push(sql`${Buffer.from(content)}`);
    }
    try {
      await tx.run(
        sql`insert into ${sql.identifier(spec.name)} (${sql.join(columns, sql`, `)}) values (${sql.join(values, sql`, `)})`,
      );
    } catch {
      // The driver's message holds the statement and the row's values: say only what it means.
      throw new RestoreError(`The ${spec.name} data does not fit this version of the app.`);
    }
  }
}

/**
 * Builds the staged database (ADR 0008, step 5): the schema the backup was made with, the rows,
 * the remaining migrations, then every row checked against the current Zod schemas. Validating
 * before migrating would reject every older backup.
 */
async function buildStaged(input: StageRestoreInput, opened: OpenedBackup, stagedPath: string) {
  const database = await openDatabase({ path: stagedPath, key: input.runningKey, create: true });
  try {
    await migrateTo(database.db, input.migrationsFolder, opened.manifest.schema_version);
    try {
      await database.db.transaction(async (tx) => {
        // The foreign keys are checked when the whole set is in: a re-apply chain points at itself.
        await tx.run(sql`PRAGMA defer_foreign_keys = ON`);
        for (const spec of EXPORTED) {
          if (spec.since > opened.manifest.schema_version) continue; // not in that schema yet
          await insertRows(tx, spec, opened.tables[spec.name] ?? [], opened.files);
        }
      });
    } catch (error) {
      if (error instanceof RestoreError) throw error;
      if (/FOREIGN KEY/i.test(error instanceof Error ? error.message : "")) throw DANGLING;
      throw error;
    }
    await migrate(database.db, { migrationsFolder: input.migrationsFolder });
    await keepInstallSettings(input.db, database.db);
    await requeueResumeText(database.db);

    const broken = await database.db.all(sql`PRAGMA foreign_key_check`);
    if (broken.length > 0)
      throw new RestoreError("The backup's records point at records it does not contain.");
    for (const spec of EXPORTED) {
      for (const row of await database.db.select().from(spec.table)) {
        const checked = schemas[spec.schema].select.safeParse(row);
        if (!checked.success) {
          const where = checked.error.issues[0]?.path.join(".") || "a row";
          throw new RestoreError(`The ${spec.name} data is not valid (${where}).`);
        }
      }
    }
    await database.client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    database.client.close();
  }
}

/**
 * Settings that describe this install (for example "the recovery key was confirmed") stay as the
 * current install has them, whatever the backup says. Otherwise a restore on the install you already
 * set up would send you back through first-run.
 */
async function keepInstallSettings(current: Executor, staged: Executor) {
  const keys = [...INSTALL_SPECIFIC_SETTINGS];
  const kept = await current.select().from(settings).where(inArray(settings.key, keys));
  await staged.delete(settings).where(inArray(settings.key, keys));
  if (kept.length > 0) await staged.insert(settings).values(kept);
}

/**
 * The task queue is not restored, so a resume whose text was never extracted (the backup was taken
 * before the worker got to it) would say "Reading…" for ever. Queue its extraction again.
 */
async function requeueResumeText(staged: Executor) {
  const [row] = await staged
    .select({ fileId: profile.resumeFileId, text: profile.resumeCorpusText })
    .from(profile);
  if (row?.fileId && row.text === null) {
    await enqueue(staged, { type: "extract_resume_text", payload: { fileId: row.fileId } });
  }
}

/** Notes in the staged database that a restore happened, for the dashboard notice. */
async function recordRestore(
  stagedPath: string,
  runningKey: string,
  value: { at: number; backup_created_at: string; pre_restore: string | null },
) {
  const staged = await openDatabase({ path: stagedPath, key: runningKey, create: false });
  try {
    await setSetting(staged.db, LAST_RESTORE, value, value.at);
    await staged.client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    staged.client.close();
  }
}

/** Whether there is anything a backup would carry, and so something to copy before a restore. */
async function hasUserData(db: Executor): Promise<boolean> {
  for (const spec of EXPORTED) {
    const rows: Row[] = await db.select().from(spec.table);
    if (rows.some((row) => spec.keep?.(row) ?? true)) return true;
  }
  return false;
}

/** The text a person sees. Never row values: only fixed wording, column names and SQLite's own message. */
function explain(error: unknown): string {
  if (
    error instanceof RestoreError ||
    error instanceof BackupKeyError ||
    error instanceof BackupFormatError
  ) {
    return error.message;
  }
  // Driver messages can carry statements and row values, so only the kind of error is logged.
  console.error(`[restore] failed: ${error instanceof Error ? error.name : "unknown error"}`);
  return "The backup could not be restored.";
}

/**
 * ADR 0008, steps 2 to 7. Reads the uploaded backup, decrypts it, builds the staged database,
 * copies the current data to `pre-restore-*.zip`, and only then writes `pending.json`. Bootstrap
 * swaps the file on the next start. Any failure leaves the current database exactly as it was,
 * and removes the upload and the staged file.
 */
export async function stageRestore(
  input: StageRestoreInput,
): Promise<{ stagedFile: string; preRestore: string | null }> {
  const { dataDir, upload, now = new Date() } = input;
  const dir = restoreDir(dataDir);
  const uploadPath = join(dir, upload);
  const stagedFile = `staged-${randomUUID()}.db`;
  const stagedPath = join(dir, stagedFile);

  try {
    if (!UPLOAD_NAME.test(upload)) throw new RestoreError("That is not an uploaded backup.");
    if (existsSync(pendingPath(dataDir))) {
      throw new RestoreError("A restore is already waiting for the app to restart.");
    }
    mkdirSync(dir, { recursive: true });
    let bytes: Buffer;
    try {
      bytes = readFileSync(uploadPath);
    } catch {
      throw new RestoreError("The uploaded file is no longer there. Choose it again.");
    }

    const { manifest } = readBackup(bytes);
    if (manifest.schema_version > input.schemaVersion) {
      throw new RestoreError(
        "This backup was made by a newer version of the app. Update the app first.",
      );
    }
    let opened: OpenedBackup;
    try {
      opened = openBackup(bytes, input.backupKey);
    } finally {
      await input.scrubKey();
    }

    await buildStaged(input, opened, stagedPath);

    let preRestore: string | null = null;
    if (await hasUserData(input.db)) {
      const { bytes: current } = await createBackup({
        db: input.db,
        key: input.runningKey,
        appVersion: input.appVersion,
        schemaVersion: input.schemaVersion,
        now,
      });
      preRestore = (await writePreRestoreFile(dataDir, current, now)).name;
      await prunePreRestore(dataDir);
    }

    await recordRestore(stagedPath, input.runningKey, {
      at: now.getTime(),
      backup_created_at: manifest.created_at,
      pre_restore: preRestore,
    });

    // Last: this file is what makes the next start swap the database.
    writeFileSync(`${pendingPath(dataDir)}.tmp`, JSON.stringify({ staged: stagedFile }));
    renameSync(`${pendingPath(dataDir)}.tmp`, pendingPath(dataDir));
    rmSync(uploadPath, { force: true });
    return { stagedFile, preRestore };
  } catch (error) {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${stagedPath}${suffix}`, { force: true });
    if (UPLOAD_NAME.test(upload)) rmSync(uploadPath, { force: true });
    throw new RestoreError(explain(error));
  }
}
