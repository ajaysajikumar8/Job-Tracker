import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { z } from "zod";
import { type BootstrapNotice, saveNotices } from "../bootstrap-notices";
import { type Database, openDatabase } from "./client";
import { seedLookups } from "./seed/seed";

export class MigrationFailedError extends Error {
  override name = "MigrationFailedError";
  constructor(reason: string, backupPath: string | undefined) {
    super(
      [
        `Database migration failed: ${reason}`,
        backupPath
          ? `A copy of the database from before the update is at ${backupPath}.\nTo roll back, stop the app and copy it over data/app.db.`
          : "There was no earlier database to copy.",
      ].join("\n"),
    );
  }
}

export type BootstrapOptions = {
  dataDir: string;
  key: string;
  migrationsFolder: string;
  seed?: (database: Database) => Promise<unknown>;
};

const KEEP_PRE_MIGRATE_COPIES = 3;

// `staged` is a bare file name inside data/restore/, so a pending.json can never point elsewhere.
const pendingSchema = z.strictObject({
  staged: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/),
});

const stamp = () => new Date().toISOString().replace(/[-:.]/g, "");
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The database half of the bootstrap step, before web and worker start: apply a staged restore if one
 * is pending (ADR 0008, step 8), copy the file and apply pending migrations (ADR 0004 amendment of
 * 2026-11-03), then seed the lookup tables (ADR 0010). A failed migration throws and the app must not
 * start. A failed restore swap or failed seeding is reported as a notice and the app starts anyway,
 * because the existing data is still valid. Notices are also saved for the app to show.
 *
 * Nothing else may have the database open while this runs.
 */
export async function bootstrapDatabase(
  options: BootstrapOptions,
): Promise<{ notices: BootstrapNotice[] }> {
  const { dataDir, key, migrationsFolder, seed = seedLookups } = options;
  const notices: BootstrapNotice[] = [];
  const dbPath = join(dataDir, "app.db");

  mkdirSync(dataDir, { recursive: true });
  const restored = await applyStagedRestore(dataDir, key, notices);

  // Saved even if what follows stops the app: a failed restore is not tried again.
  try {
    const existed = existsSync(dbPath);
    const database = await openDatabase({ path: dbPath, key, create: true });
    try {
      await migrateWithCopy(database, { dbPath, dataDir, migrationsFolder, existed });
      try {
        await seed(database);
      } catch (error) {
        notices.push({
          kind: "seed_failed",
          message: `Rule update check failed: ${messageOf(error)}`,
        });
      }
    } finally {
      database.client.close();
    }
  } finally {
    // Only a hint for the app: failing to write it must not stop a start or hide why one failed.
    try {
      saveNotices(dataDir, notices, restored);
    } catch (error) {
      console.warn(`[bootstrap] WARNING: could not save the start-up notices: ${messageOf(error)}`);
    }
  }
  return { notices };
}

async function checkpointAndClose(path: string, key: string) {
  const database = await openDatabase({ path, key, create: false });
  try {
    await database.client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    database.client.close();
  }
}

/**
 * ADR 0008 step 8. On any failure the old database stays and pending.json is set aside. True when a
 * staged database was swapped in.
 */
async function applyStagedRestore(dataDir: string, key: string, notices: BootstrapNotice[]) {
  const restoreDir = join(dataDir, "restore");
  const pendingPath = join(restoreDir, "pending.json");
  const dbPath = join(dataDir, "app.db");
  let restored = false;

  if (existsSync(pendingPath)) {
    try {
      const { staged } = pendingSchema.parse(JSON.parse(readFileSync(pendingPath, "utf8")));
      const stagedPath = join(restoreDir, staged);
      // Must open with the running key. Checkpointing leaves no -wal file behind to rename with it.
      await checkpointAndClose(stagedPath, key);
      // Empty the old WAL first, so deleting it below can never discard a committed write.
      if (existsSync(dbPath)) await checkpointAndClose(dbPath, key);
      for (const sidecar of ["app.db-wal", "app.db-shm"])
        rmSync(join(dataDir, sidecar), { force: true });
      for (const sidecar of [`${staged}-wal`, `${staged}-shm`])
        rmSync(join(restoreDir, sidecar), { force: true });
      renameSync(stagedPath, dbPath);
      rmSync(pendingPath);
      restored = true;
    } catch (error) {
      renameSync(pendingPath, join(restoreDir, `failed-${stamp()}.json`));
      notices.push({
        kind: "restore_failed",
        message: `The restored data could not be put in place: ${messageOf(error)}`,
      });
    }
  }

  // Leftover uploads and staged files that no pending.json refers to.
  if (existsSync(restoreDir)) {
    for (const entry of readdirSync(restoreDir, { withFileTypes: true })) {
      if (entry.isFile() && !/^failed-.*\.json$/.test(entry.name)) {
        rmSync(join(restoreDir, entry.name), { force: true });
      }
    }
  }
  return restored;
}

/** Drizzle applies a migration when its journal timestamp is newer than the last applied one. */
async function hasPendingMigrations({ client }: Database, migrationsFolder: string) {
  const migrations = readMigrationFiles({ migrationsFolder });
  const table = await client.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'",
  );
  if (table.rows.length === 0) return migrations.length > 0;
  const last = await client.execute("SELECT max(created_at) AS last FROM __drizzle_migrations");
  const lastApplied = Number(last.rows[0]?.last ?? Number.NEGATIVE_INFINITY);
  return migrations.some((m) => m.folderMillis > lastApplied);
}

async function migrateWithCopy(
  database: Database,
  o: { dbPath: string; dataDir: string; migrationsFolder: string; existed: boolean },
) {
  if (!(await hasPendingMigrations(database, o.migrationsFolder))) return;

  let copyPath: string | undefined;
  if (o.existed) {
    await database.client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
    const backups = join(o.dataDir, "backups");
    mkdirSync(backups, { recursive: true });
    copyPath = join(backups, `pre-migrate-${stamp()}.db`);
    copyFileSync(o.dbPath, copyPath);
    const copies = readdirSync(backups)
      .filter((name) => /^pre-migrate-.*\.db$/.test(name))
      .sort();
    for (const old of copies.slice(0, Math.max(0, copies.length - KEEP_PRE_MIGRATE_COPIES))) {
      rmSync(join(backups, old), { force: true });
    }
  }

  try {
    await migrate(database.db, { migrationsFolder: o.migrationsFolder });
  } catch (error) {
    throw new MigrationFailedError(messageOf(error), copyPath);
  }
}
