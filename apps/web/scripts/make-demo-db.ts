// Builds the database file behind the public demo (ADR 0002): the migrated schema, the lookup lists
// and the invented tracker from `demo-data.ts`. Plain SQLite with no encryption (it holds nothing
// private, and Turso imports a plain file). Needs no recovery key, no Ollama and no network.
//
//   pnpm exec tsx scripts/make-demo-db.ts [output-file] [--force]
//
// The default output is `data/demo/demo.db`. An existing file is never overwritten without --force.
// Dates are worked out from today, so run it again to refresh deadlines and reminders.
import { closeSync, existsSync, mkdirSync, openSync, readSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { dataDir } from "../src/data-dir";
import * as schema from "../src/db/schema";
import { seedLookups } from "../src/db/seed/seed";
import { serializeClient } from "../src/db/serialize";
import { buildDemoTracker } from "./demo-tracker";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const SQLITE_HEADER = "SQLite format 3\0";

export type DemoDbSummary = { path: string; bytes: number; rows: Record<string, number> };

const TABLES = [
  "profile",
  "job_postings",
  "applications",
  "stage_history",
  "backlog_items",
] as const;

/** First bytes of the file: a plain SQLite database starts with this text, an encrypted one does not. */
function looksPlain(path: string): boolean {
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(SQLITE_HEADER.length);
    readSync(fd, head, 0, head.length, 0);
    return head.toString("latin1") === SQLITE_HEADER;
  } finally {
    closeSync(fd);
  }
}

export async function makeDemoDb(options: {
  out: string;
  force?: boolean;
  today?: Date;
}): Promise<DemoDbSummary> {
  const out = resolve(options.out);
  if (existsSync(out)) {
    if (!options.force) throw new Error(`${out} already exists. Pass --force to replace it.`);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(out + suffix, { force: true });
  }
  mkdirSync(dirname(out), { recursive: true });

  const client = serializeClient(createClient({ url: `file:${out}` }), 5000);
  try {
    // One plain file with no -wal beside it, so it can be imported or copied as it is.
    await client.execute("PRAGMA journal_mode = DELETE");
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder });
    await seedLookups({ db });
    await buildDemoTracker(db, options.today ?? new Date());
    // Seeding and loading queue background work; the demo has no worker, so nothing may be left waiting.
    await client.execute("DELETE FROM tasks");

    const integrity = await client.execute("PRAGMA integrity_check");
    if (integrity.rows[0]?.[0] !== "ok")
      throw new Error("The new database failed its integrity check.");

    const rows: Record<string, number> = {};
    for (const table of TABLES) {
      const result = await client.execute(`SELECT count(*) FROM ${table}`);
      rows[table] = Number(result.rows[0]?.[0]);
    }
    client.close();
    if (!looksPlain(out)) throw new Error("The new database is not a plain SQLite file.");
    return { path: out, bytes: statSync(out).size, rows };
  } catch (error) {
    client.close();
    rmSync(out, { force: true });
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const out = args.find((a) => !a.startsWith("--")) ?? join(dataDir(), "demo", "demo.db");
  const summary = await makeDemoDb({ out, force });
  console.log(`Wrote ${summary.path} (${(summary.bytes / 1024).toFixed(0)} KB)`);
  console.log(
    Object.entries(summary.rows)
      .map(([table, count]) => `  ${table}: ${count}`)
      .join("\n"),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
