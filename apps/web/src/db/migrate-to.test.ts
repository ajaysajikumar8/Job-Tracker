import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readSchemaVersion } from "../backup/schema-version";
import { type Database, openDatabase } from "./client";
import { migrateTo } from "./migrate-to";

const folder = fileURLToPath(new URL("../../drizzle", import.meta.url));
let dir: string;
let database: Database;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jat-migrate-to-"));
  database = await openDatabase({
    path: join(dir, "app.db"),
    key: randomBytes(32).toString("hex"),
    create: true,
  });
});
afterEach(() => {
  database.client.close();
  rmSync(dir, { recursive: true, force: true });
});

const columns = async (table: string) =>
  (await database.db.all<{ name: string }>(sql.raw(`PRAGMA table_info(${table})`))).map(
    (c) => c.name,
  );
const journal = async () =>
  database.db.all<{ hash: string }>(sql`SELECT hash FROM __drizzle_migrations ORDER BY created_at`);

describe("migrateTo", () => {
  it("applies only the first migrations, and the normal migrator carries on from there", async () => {
    await migrateTo(database.db, folder, 2);
    expect(await journal()).toHaveLength(2);
    expect(await columns("applications")).not.toContain("previous_eligibility_status");

    await migrate(database.db, { migrationsFolder: folder });
    expect((await journal()).length).toBeGreaterThanOrEqual(3);
    expect(await columns("applications")).toContain("previous_eligibility_status");
  });

  it("applying all of them equals the normal migrator", async () => {
    await migrateTo(database.db, folder, 3);
    expect(await columns("applications")).toContain("eligibility_changed_at");
    await migrate(database.db, { migrationsFolder: folder }); // nothing left to do, nothing breaks
    expect(await journal()).toHaveLength(readSchemaVersion(folder));
  });

  it("applies none for a count of zero, and refuses more than exist", async () => {
    await migrateTo(database.db, folder, 0);
    expect(await journal()).toHaveLength(0);
    await expect(migrateTo(database.db, folder, 99)).rejects.toThrow(RangeError);
  });
});
