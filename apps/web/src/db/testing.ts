import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/libsql/migrator";
import { type Database, openDatabase } from "./client";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** A migrated, encrypted database in a temp dir. `openAnother()` is a second connection to the same file. */
export async function createTestDb() {
  const dir = mkdtempSync(join(tmpdir(), "jat-test-"));
  const path = join(dir, "app.db");
  const key = randomBytes(32).toString("hex");
  const opened: Database[] = [];

  const open = async (create: boolean) => {
    const database = await openDatabase({ path, key, create });
    opened.push(database);
    return database;
  };
  const database = await open(true);
  await migrate(database.db, { migrationsFolder });

  return {
    ...database,
    openAnother: () => open(false),
    cleanup() {
      for (const each of opened) each.client.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
