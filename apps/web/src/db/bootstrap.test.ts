import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissRestoreFailure, readNotices } from "../bootstrap-notices";
import { bootstrapDatabase, MigrationFailedError } from "./bootstrap";
import { DbKeyMismatchError, openDatabase } from "./client";
import { refCategories, settings } from "./schema";
import type { SeedData } from "./seed/data";
import { seedLookups } from "./seed/seed";

const realMigrations = fileURLToPath(new URL("../../drizzle", import.meta.url));

let root: string;
let dataDir: string;
let key: string;
const listing = (dir: string) => readdirSync(dir).sort();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "jat-boot-"));
  dataDir = join(root, "data");
  key = randomBytes(32).toString("hex");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

type Journal = {
  entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
};

/** A copy of the real migrations folder, cut back to the first `upTo`, optionally with a broken one added. */
function migrationsFolder(name: string, opts: { upTo?: number; broken?: boolean } = {}) {
  const dir = join(root, name);
  cpSync(realMigrations, dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as Journal;
  if (opts.upTo !== undefined) {
    for (const dropped of journal.entries.slice(opts.upTo)) {
      rmSync(join(dir, `${dropped.tag}.sql`));
      rmSync(join(dir, "meta", `${String(dropped.idx).padStart(4, "0")}_snapshot.json`));
    }
    journal.entries = journal.entries.slice(0, opts.upTo);
  }
  if (opts.broken) {
    const last = journal.entries[journal.entries.length - 1];
    journal.entries.push({
      idx: journal.entries.length,
      version: "6",
      when: (last?.when ?? 0) + 1000,
      tag: "9999_broken",
      breakpoints: true,
    });
    writeFileSync(
      join(dir, "9999_broken.sql"),
      "CREATE TABLE half_done (x);\n--> statement-breakpoint\nTHIS IS NOT SQL;",
    );
  }
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

const noSeed = async () => {};
const dbPath = () => join(dataDir, "app.db");

async function tableNames(path: string) {
  const database = await openDatabase({ path, key, create: false });
  try {
    const rows = await database.client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    return rows.rows.map((r) => String(r.name));
  } finally {
    database.client.close();
  }
}

describe("a first start on an empty data directory", () => {
  it("creates an encrypted, migrated, seeded database and no pre-migration copy", async () => {
    const result = await bootstrapDatabase({ dataDir, key, migrationsFolder: realMigrations });

    expect(result.notices).toEqual([]);
    expect(existsSync(dbPath())).toBe(true);
    expect(readFileSync(dbPath()).subarray(0, 15).toString("latin1")).not.toBe("SQLite format 3");
    expect(await tableNames(dbPath())).toEqual(
      expect.arrayContaining([
        "profile",
        "job_postings",
        "applications",
        "tasks",
        "ref_categories",
      ]),
    );
    const database = await openDatabase({ path: dbPath(), key, create: false });
    expect((await database.db.select().from(refCategories)).length).toBeGreaterThan(0);
    database.client.close();
    expect(existsSync(join(dataDir, "backups"))).toBe(false);
  });

  it("makes a file that cannot be read without the key or with another key", async () => {
    await bootstrapDatabase({ dataDir, key, migrationsFolder: realMigrations });

    const noKey = createClient({ url: `file:${dbPath()}` });
    await expect(noKey.execute("SELECT count(*) FROM sqlite_master")).rejects.toThrow(
      /not a database/i,
    );
    noKey.close();
    await expect(
      openDatabase({ path: dbPath(), key: randomBytes(32).toString("hex"), create: false }),
    ).rejects.toBeInstanceOf(DbKeyMismatchError);
  });

  it("changes nothing on the next start, and makes no copy", async () => {
    await bootstrapDatabase({ dataDir, key, migrationsFolder: realMigrations });
    const before = listing(dataDir);

    const again = await bootstrapDatabase({ dataDir, key, migrationsFolder: realMigrations });

    expect(again.notices).toEqual([]);
    expect(listing(dataDir)).toEqual(before);
  });
});

describe("wrong key on an existing database", () => {
  it("refuses with the documented message and creates nothing", async () => {
    await bootstrapDatabase({ dataDir, key, migrationsFolder: realMigrations });
    const before = listing(dataDir);

    const attempt = bootstrapDatabase({
      dataDir,
      key: randomBytes(32).toString("hex"),
      migrationsFolder: realMigrations,
    });

    await expect(attempt).rejects.toThrow("RECOVERY_KEY does not match this database");
    expect(listing(dataDir)).toEqual(before);
  });
});

describe("migrations", () => {
  it("copies the file first when a migration is pending, then migrates", async () => {
    const old = migrationsFolder("old", { upTo: 1 });
    await bootstrapDatabase({ dataDir, key, migrationsFolder: old, seed: noSeed });
    expect(await tableNames(dbPath())).not.toContain("ref_categories");

    await bootstrapDatabase({ dataDir, key, migrationsFolder: realMigrations, seed: noSeed });

    const copies = listing(join(dataDir, "backups"));
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatch(/^pre-migrate-.*\.db$/);
    // The copy is the old version, and opens with the same key.
    expect(await tableNames(join(dataDir, "backups", copies[0] as string))).not.toContain(
      "ref_categories",
    );
    expect(await tableNames(dbPath())).toContain("ref_categories");
  });

  it("keeps only the latest 3 copies", async () => {
    const old = migrationsFolder("old", { upTo: 1 });
    await bootstrapDatabase({ dataDir, key, migrationsFolder: old, seed: noSeed });
    const backups = join(dataDir, "backups");
    mkdirSync(backups, { recursive: true });
    const older = ["20200101", "20200102", "20200103", "20200104"].map(
      (d) => `pre-migrate-${d}T000000000Z.db`,
    );
    for (const name of older) writeFileSync(join(backups, name), "x");

    await bootstrapDatabase({ dataDir, key, migrationsFolder: realMigrations, seed: noSeed });

    const kept = listing(backups);
    expect(kept).toHaveLength(3);
    expect(kept).not.toContain(older[0]);
    expect(kept).not.toContain(older[1]);
    expect(kept).toContain(older[3]);
  });

  it("a failed migration throws, leaves the copy, and leaves the database as it was", async () => {
    const old = migrationsFolder("old", { upTo: 1 });
    await bootstrapDatabase({ dataDir, key, migrationsFolder: old, seed: noSeed });
    const tablesBefore = await tableNames(dbPath());

    const broken = migrationsFolder("broken", { broken: true });
    const attempt = bootstrapDatabase({ dataDir, key, migrationsFolder: broken, seed: noSeed });

    await expect(attempt).rejects.toBeInstanceOf(MigrationFailedError);
    await expect(attempt).rejects.toThrow(/copy of the database from before the update/);
    expect(listing(join(dataDir, "backups"))).toHaveLength(1);
    expect(await tableNames(dbPath())).toEqual(tablesBefore);
  });
});

describe("seeding", () => {
  const seedV = (label: string): SeedData => ({
    categories: [{ key: "cat:a", label, kind: "reservation" }],
    regions: [],
    qualificationLevels: [],
    disciplines: [],
  });

  it("a newer seed file updates the rows on the next start with no manual command", async () => {
    const run = (label: string) =>
      bootstrapDatabase({
        dataDir,
        key,
        migrationsFolder: realMigrations,
        seed: (database) => seedLookups(database, seedV(label)),
      });
    await run("Old label");
    await run("New label");

    const database = await openDatabase({ path: dbPath(), key, create: false });
    const rows = await database.db
      .select()
      .from(refCategories)
      .where(eq(refCategories.key, "cat:a"));
    database.client.close();
    expect(rows.map((r) => r.label)).toEqual(["New label"]);
  });

  it("a seeding failure is a notice, not a crash, and the data stays usable", async () => {
    const result = await bootstrapDatabase({
      dataDir,
      key,
      migrationsFolder: realMigrations,
      seed: async () => {
        throw new Error("seed exploded");
      },
    });

    expect(result.notices).toEqual([
      { kind: "seed_failed", message: expect.stringContaining("seed exploded") },
    ]);
    expect(await tableNames(dbPath())).toContain("ref_categories");
  });
});

describe("staged restore (ADR 0008, step 8)", () => {
  const restoreDir = () => join(dataDir, "restore");

  async function setUp() {
    await bootstrapDatabase({ dataDir, key, migrationsFolder: realMigrations, seed: noSeed });
    const old = await openDatabase({ path: dbPath(), key, create: false });
    await old.db.insert(settings).values({ key: "marker", value: "old" });
    old.client.close();
    mkdirSync(restoreDir(), { recursive: true });
  }

  async function stage(stagedKey: string, marker: string) {
    const staged = await openDatabase({
      path: join(restoreDir(), "staged.db"),
      key: stagedKey,
      create: true,
    });
    await migrate(staged.db, { migrationsFolder: realMigrations });
    await staged.db.insert(settings).values({ key: "marker", value: marker });
    staged.client.close();
    writeFileSync(join(restoreDir(), "pending.json"), JSON.stringify({ staged: "staged.db" }));
  }

  async function marker() {
    const database = await openDatabase({ path: dbPath(), key, create: false });
    const [row] = await database.db.select().from(settings).where(eq(settings.key, "marker"));
    database.client.close();
    return row?.value;
  }

  it("swaps the staged database in, removes stale sidecars, and cleans up", async () => {
    await setUp();
    await stage(key, "restored");
    writeFileSync(join(restoreDir(), "upload.bin"), "leftover");
    writeFileSync(join(dataDir, "app.db-wal"), "stale wal from the old database");
    writeFileSync(join(dataDir, "app.db-shm"), "stale shm from the old database");

    const result = await bootstrapDatabase({
      dataDir,
      key,
      migrationsFolder: realMigrations,
      seed: noSeed,
    });

    expect(result.notices).toEqual([]);
    expect(await marker()).toBe("restored");
    expect(listing(restoreDir())).toEqual([]);
    for (const sidecar of ["app.db-wal", "app.db-shm"]) {
      const file = join(dataDir, sidecar);
      expect(existsSync(file) ? readFileSync(file, "utf8") : "").not.toContain("stale");
    }
  });

  it("keeps the old database and sets pending.json aside when the staged file will not open", async () => {
    await setUp();
    await stage(randomBytes(32).toString("hex"), "restored");

    const result = await bootstrapDatabase({
      dataDir,
      key,
      migrationsFolder: realMigrations,
      seed: noSeed,
    });

    expect(result.notices.map((n) => n.kind)).toEqual(["restore_failed"]);
    expect(await marker()).toBe("old");
    const left = listing(restoreDir());
    expect(left).toHaveLength(1);
    expect(left[0]).toMatch(/^failed-.*\.json$/);
  });

  it("rejects a pending.json that points outside data/restore", async () => {
    await setUp();
    writeFileSync(join(restoreDir(), "pending.json"), JSON.stringify({ staged: "../app.db" }));

    const result = await bootstrapDatabase({
      dataDir,
      key,
      migrationsFolder: realMigrations,
      seed: noSeed,
    });

    expect(result.notices.map((n) => n.kind)).toEqual(["restore_failed"]);
    expect(await marker()).toBe("old");
  });

  it("does nothing when there is no pending.json", async () => {
    await setUp();
    const result = await bootstrapDatabase({
      dataDir,
      key,
      migrationsFolder: realMigrations,
      seed: noSeed,
    });
    expect(result.notices).toEqual([]);
    expect(await marker()).toBe("old");
  });

  describe("saved notices", () => {
    const start = (seed: () => Promise<unknown> = noSeed) =>
      bootstrapDatabase({ dataDir, key, migrationsFolder: realMigrations, seed });
    const failingSeed = async () => {
      throw new Error("seed exploded");
    };
    const kinds = () => readNotices(dataDir).map((n) => n.kind);
    const failASwap = async () => {
      await setUp();
      await stage(randomBytes(32).toString("hex"), "restored");
      await start();
    };

    it("saves nothing after a clean start", async () => {
      await start();
      expect(readdirSync(dataDir)).not.toContain("bootstrap-notices.json");
    });

    it("saves a seeding failure until seeding works", async () => {
      await start(failingSeed);
      expect(readNotices(dataDir)).toEqual([
        { kind: "seed_failed", message: expect.stringContaining("seed exploded") },
      ]);
      await start();
      expect(kinds()).toEqual([]);
    });

    it("keeps a failed restore through later starts, once", async () => {
      await failASwap();
      await start(failingSeed);
      await start(failingSeed);
      expect(kinds()).toEqual(["restore_failed", "seed_failed"]);
      await start();
      expect(kinds()).toEqual(["restore_failed"]);
    });

    it("drops a failed restore once a later one succeeds", async () => {
      await failASwap();
      mkdirSync(restoreDir(), { recursive: true });
      await stage(key, "restored");
      await start();
      expect(await marker()).toBe("restored");
      expect(kinds()).toEqual([]);
    });

    it("dismisses a failed restore and leaves the rest", async () => {
      await failASwap();
      await start(failingSeed);
      dismissRestoreFailure(dataDir);
      expect(kinds()).toEqual(["seed_failed"]);
    });

    it("saves a failed restore even when the app then cannot start", async () => {
      await setUp();
      await stage(randomBytes(32).toString("hex"), "restored");
      await expect(
        bootstrapDatabase({
          dataDir,
          key: randomBytes(32).toString("hex"),
          migrationsFolder: realMigrations,
          seed: noSeed,
        }),
      ).rejects.toThrow(DbKeyMismatchError);
      expect(kinds()).toEqual(["restore_failed"]);
    });

    it("starts, and keeps the real error, when the file cannot be written", async () => {
      // A directory in its place makes both writing and deleting it throw.
      mkdirSync(join(dataDir, "bootstrap-notices.json", "in-the-way"), { recursive: true });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      expect((await start(failingSeed)).notices.map((n) => n.kind)).toEqual(["seed_failed"]);
      const broken = join(root, "broken");
      cpSync(realMigrations, broken, { recursive: true });
      for (const name of readdirSync(broken).filter((n) => n.endsWith(".sql"))) {
        writeFileSync(join(broken, name), "not sql at all;");
      }
      rmSync(dbPath(), { force: true });
      await expect(
        bootstrapDatabase({ dataDir, key, migrationsFolder: broken, seed: noSeed }),
      ).rejects.toThrow(MigrationFailedError);
      expect(warn).toHaveBeenCalledTimes(2);
      warn.mockRestore();
    });

    it.each(["not json", '[{"kind":"other","message":"x"}]'])(
      "reads an unreadable file as nothing to show: %s",
      async (text) => {
        await start();
        writeFileSync(join(dataDir, "bootstrap-notices.json"), text);
        expect(readNotices(dataDir)).toEqual([]);
      },
    );
  });
});
