import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../client";
import { RECOMPUTE_ALL_KEY } from "../repositories/eligibility";
import {
  refCategories,
  refDisciplines,
  refQualificationLevels,
  refRegions,
  tasks,
} from "../schema";
import { loadSeedData, type SeedData } from "./data";
import { type SeedSummary, seedLookups } from "./seed";

const execFileAsync = promisify(execFile);

const migrationsFolder = fileURLToPath(new URL("../../../drizzle", import.meta.url));

const sample = (): SeedData => ({
  categories: [
    { key: "cat:a", label: "A", kind: "reservation" },
    { key: "special:b", label: "B", kind: "special" },
  ],
  regions: [{ key: "reg:x", name: "X", kind: "state" }],
  qualificationLevels: [{ key: "lvl:one", rank: 1, label: "One" }],
  disciplines: [
    { key: "disc:root", name: "Root", parentKey: null },
    { key: "disc:child", name: "Child", parentKey: "disc:root" },
  ],
});
const SAMPLE_ROWS = 6;

let dir: string;
let path: string;
let key: string;
let database: Database;
const opened: Database[] = [];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jat-seed-"));
  path = join(dir, "app.db");
  key = randomBytes(32).toString("hex");
  database = await openDatabase({ path, key, create: true });
  opened.push(database);
  await migrate(database.db, { migrationsFolder });
});

afterEach(() => {
  for (const { client } of opened.splice(0)) client.close();
  rmSync(dir, { recursive: true, force: true });
});

const allTasks = () => database.db.select().from(tasks);

describe("seedLookups", () => {
  it("inserts everything on a first start and queues one recompute task", async () => {
    const summary = await seedLookups(database, sample());

    expect(summary).toEqual({ inserted: SAMPLE_ROWS, updated: 0, deprecated: 0 });
    expect(await database.db.select().from(refCategories)).toHaveLength(2);
    expect(await database.db.select().from(refRegions)).toHaveLength(1);
    expect(await database.db.select().from(refQualificationLevels)).toHaveLength(1);
    expect(await database.db.select().from(refDisciplines)).toHaveLength(2);

    const queued = await allTasks();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      type: "recompute_eligibility",
      status: "queued",
      dedupeKey: RECOMPUTE_ALL_KEY,
    });
  });

  it("changes nothing when seeded twice", async () => {
    await seedLookups(database, sample());
    const before = await database.db.select().from(refCategories);
    await database.db.delete(tasks); // so a stray enqueue would show up

    const summary = await seedLookups(database, sample());

    expect(summary).toEqual({ inserted: 0, updated: 0, deprecated: 0 });
    expect(await database.db.select().from(refCategories)).toEqual(before);
    expect(await allTasks()).toEqual([]);
  });

  it("updates a changed row in place and queues exactly one task", async () => {
    await seedLookups(database, sample());
    const [before] = await database.db
      .select()
      .from(refCategories)
      .where(eq(refCategories.key, "cat:a"));
    await database.db.update(tasks).set({ status: "done" });
    await new Promise((resolve) => setTimeout(resolve, 5));

    const changed = sample();
    changed.categories[0] = { key: "cat:a", label: "A renamed", kind: "special" };
    changed.disciplines[1] = { key: "disc:child", name: "Child", parentKey: null };
    const summary = await seedLookups(database, changed);

    expect(summary).toEqual({ inserted: 0, updated: 2, deprecated: 0 });
    const [after] = await database.db
      .select()
      .from(refCategories)
      .where(eq(refCategories.key, "cat:a"));
    expect(after).toMatchObject({
      key: "cat:a",
      label: "A renamed",
      kind: "special",
      createdAt: before?.createdAt,
    });
    expect(after?.updatedAt).toBeGreaterThan(before?.updatedAt ?? 0);
    const [child] = await database.db
      .select()
      .from(refDisciplines)
      .where(eq(refDisciplines.key, "disc:child"));
    expect(child?.parentKey).toBeNull();

    const queued = (await allTasks()).filter((t) => t.status === "queued");
    expect(queued).toHaveLength(1);
  });

  it("deprecates a removed row instead of deleting it, and restores it when it returns", async () => {
    await seedLookups(database, sample());

    const without = sample();
    without.categories = without.categories.filter((c) => c.key !== "special:b");
    const removed = await seedLookups(database, without);
    expect(removed).toEqual({ inserted: 0, updated: 0, deprecated: 1 });
    const [gone] = await database.db
      .select()
      .from(refCategories)
      .where(eq(refCategories.key, "special:b"));
    expect(gone).toMatchObject({ key: "special:b", deprecated: true });

    expect(await seedLookups(database, without)).toEqual({
      inserted: 0,
      updated: 0,
      deprecated: 0,
    });

    const back = await seedLookups(database, sample());
    expect(back).toEqual({ inserted: 0, updated: 1, deprecated: 0 });
    const [again] = await database.db
      .select()
      .from(refCategories)
      .where(eq(refCategories.key, "special:b"));
    expect(again?.deprecated).toBe(false);
  });

  it("never touches custom rows", async () => {
    const customKey = `custom:${crypto.randomUUID()}`;
    await database.db
      .insert(refCategories)
      .values({ key: customKey, label: "Mine", kind: "special", isCustom: true });
    const [before] = await database.db
      .select()
      .from(refCategories)
      .where(eq(refCategories.key, customKey));

    const empty: SeedData = {
      categories: [],
      regions: [],
      qualificationLevels: [],
      disciplines: [],
    };
    await seedLookups(database, sample());
    await seedLookups(database, empty);

    const [after] = await database.db
      .select()
      .from(refCategories)
      .where(eq(refCategories.key, customKey));
    expect(after).toEqual(before);
    expect(after?.deprecated).toBe(false);
  });

  // Two real OS processes, as web and worker are. The libsql driver is synchronous, so two clients
  // in one process cannot wait on each other's lock: the waiter freezes the event loop.
  it("leaves no duplicates and one task when two processes seed at once", async () => {
    const script = join(dir, "seed-child.mts");
    const src = (file: string) => JSON.stringify(fileURLToPath(new URL(file, import.meta.url)));
    writeFileSync(
      script,
      `import { openDatabase } from ${src("../client")};
import { seedLookups } from ${src("./seed")};
const database = await openDatabase({ path: process.env.DB_PATH as string, key: process.env.DB_KEY as string, create: false });
await new Promise((resolve) => setTimeout(resolve, Number(process.env.START_AT) - Date.now()));
console.log(JSON.stringify(await seedLookups(database)));
database.client.close();
`,
    );
    // Both children open the database, then wait for the same instant so their transactions overlap.
    const startAt = Date.now() + 2500;
    const run = () =>
      execFileAsync(process.execPath, ["--import", "tsx", script], {
        cwd: fileURLToPath(new URL("../../..", import.meta.url)),
        env: { ...process.env, DB_PATH: path, DB_KEY: key, START_AT: String(startAt) },
      });

    const results = await Promise.all([run(), run()]);

    const summaries = results.map((r) => JSON.parse(r.stdout) as SeedSummary);
    const data = loadSeedData();
    const total =
      data.categories.length +
      data.regions.length +
      data.qualificationLevels.length +
      data.disciplines.length;
    expect(summaries.reduce((sum, s) => sum + s.inserted, 0)).toBe(total);
    expect(await database.db.select().from(refCategories)).toHaveLength(data.categories.length);
    expect(await database.db.select().from(refRegions)).toHaveLength(data.regions.length);
    expect(await allTasks()).toHaveLength(1);
  }, 30_000);

  it("seeds the shipped files, and a second run is a no-op", async () => {
    const data = loadSeedData();
    const first = await seedLookups(database);
    expect(first.inserted).toBe(
      data.categories.length +
        data.regions.length +
        data.qualificationLevels.length +
        data.disciplines.length,
    );
    expect(await seedLookups(database)).toEqual({ inserted: 0, updated: 0, deprecated: 0 });
  });
});
