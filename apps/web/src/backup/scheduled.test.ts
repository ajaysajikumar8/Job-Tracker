import {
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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requestScheduledBackup } from "../db/repositories/backups";
import { createJob } from "../db/repositories/jobs";
import { getScheduledBackup } from "../db/repositories/settings";
import { tasks } from "../db/schema";
import { createTestDb } from "../db/testing";
import { jobInputSchema } from "../db/validation";
import { KEEP_SCHEDULED, SCHEDULED_NAME } from "./files";
import { openBackup } from "./read";
import { runScheduledBackup } from "./scheduled";
import { CURRENT_SCHEMA_VERSION } from "./testing";

const KEY = "a".repeat(64);
const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 1);

let t: Awaited<ReturnType<typeof createTestDb>>;
let root: string;
let folder: string;
let dataDir: string;
let projectDir: string;
beforeEach(async () => {
  t = await createTestDb();
  root = mkdtempSync(join(tmpdir(), "jat-scheduled-"));
  projectDir = join(root, "project");
  dataDir = join(projectDir, "data");
  folder = join(root, "synced");
  mkdirSync(join(dataDir, "backups"), { recursive: true });
  mkdirSync(folder);
});
afterEach(() => {
  t.cleanup();
  rmSync(root, { recursive: true, force: true });
});

const addJob = () =>
  createJob(
    t.db,
    jobInputSchema.parse({ sector_type: "PRIVATE", organization: "Org", title: "Engineer" }),
  );
const run = (now: number, into = folder) =>
  runScheduledBackup({
    db: t.db,
    key: KEY,
    dataDir,
    projectDir,
    folder: into,
    appVersion: "0.1.0",
    schemaVersion: CURRENT_SCHEMA_VERSION,
    now: new Date(now),
  });
/** Asks whether one is due, then clears the queue so the next question is asked afresh. */
async function due(now: number, into = folder) {
  const queued = await requestScheduledBackup(t.db, into, now);
  await t.db.delete(tasks);
  return queued;
}

describe("runScheduledBackup", () => {
  it("writes a backup that opens with the recovery key, and notes the success", async () => {
    await addJob();
    const file = await run(START);
    expect(file.name).toMatch(SCHEDULED_NAME);
    expect(readdirSync(folder)).toEqual([file.name]);
    expect(openBackup(readFileSync(join(folder, file.name)), KEY).tables.job_postings).toHaveLength(
      1,
    );
    // How backups went is about this install, so no backup carries it to another.
    const next = await run(START + 7 * DAY);
    const { tables } = openBackup(readFileSync(join(folder, next.name)), KEY);
    expect(JSON.stringify(tables.settings)).not.toContain("scheduled_backup");
    expect(await getScheduledBackup(t.db)).toEqual({
      folder,
      lastAttemptAt: START + 7 * DAY,
      lastOkAt: START + 7 * DAY,
      lastError: null,
    });
  });

  it("keeps the newest eight and deletes nothing else", async () => {
    const others = ["backup-20200101T000000000Z.zip", "notes.txt", "auto-copy.zip"];
    for (const name of others) writeFileSync(join(folder, name), "x");
    const written: string[] = [];
    for (let week = 0; week < KEEP_SCHEDULED + 2; week++) {
      written.push((await run(START + week * 7 * DAY)).name);
    }
    expect(readdirSync(folder).sort()).toEqual([...others, ...written.slice(2)].sort());
  });

  it("does not create a missing folder, and keeps the date of the last success", async () => {
    await run(START);
    const missing = join(root, "unmounted");
    await expect(run(START + DAY, missing)).rejects.toThrow("does not exist");
    expect(existsSync(missing)).toBe(false);
    expect(await getScheduledBackup(t.db)).toMatchObject({
      folder: missing,
      lastOkAt: START,
      lastError: `The folder ${missing} does not exist`,
    });
  });

  it.each([
    ["relative", () => "synced", "absolute path"],
    ["the data folder", () => dataDir, "outside the app's data folder"],
    ["inside the data folder", () => join(dataDir, "backups"), "outside the app's data folder"],
    ["the project folder", () => projectDir, "must not contain"],
    ["above the project", () => root, "must not contain"],
  ])("refuses %s", async (_name, path, message) => {
    await expect(run(START, path())).rejects.toThrow(message);
    expect(readdirSync(join(dataDir, "backups"))).toEqual([]);
  });

  it("accepts an ignored folder inside the project", async () => {
    const inside = join(projectDir, "copies");
    mkdirSync(inside);
    await expect(run(START, inside)).resolves.toBeDefined();
  });
});

describe("requestScheduledBackup", () => {
  it("waits until there is something to protect", async () => {
    expect(await due(START)).toBe(false);
    await addJob();
    expect(await due(START)).toBe(true);
  });

  it("is due a week after a success, and at once for another folder", async () => {
    await addJob();
    await run(START);
    expect(await due(START + 7 * DAY - 1)).toBe(false);
    expect(await due(START + 7 * DAY)).toBe(true);
    expect(await due(START + DAY, join(root, "elsewhere"))).toBe(true);
  });

  it("is due a day after a failure, not at the next hourly check", async () => {
    await addJob();
    const missing = join(root, "unmounted");
    await expect(run(START, missing)).rejects.toThrow();
    expect(await due(START + 3_600_000, missing)).toBe(false);
    expect(await due(START + DAY, missing)).toBe(true);
  });

  it.each(["done", "failed"] as const)(
    "queues again after last week's task is %s",
    async (status) => {
      await addJob();
      expect(await requestScheduledBackup(t.db, folder, START)).toBe(true);
      await t.db.update(tasks).set({ status });
      expect(await requestScheduledBackup(t.db, folder, START + 7 * DAY)).toBe(true);
      expect(await t.db.select().from(tasks)).toHaveLength(2);
    },
  );

  it("queues only one at a time", async () => {
    await addJob();
    expect(await requestScheduledBackup(t.db, folder, START)).toBe(true);
    expect(await requestScheduledBackup(t.db, folder, START)).toBe(false);
  });
});
