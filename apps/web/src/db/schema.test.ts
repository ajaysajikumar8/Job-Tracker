import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "./client";
import {
  applications,
  backlogItems,
  files,
  jobPostingHistory,
  jobPostings,
  profile,
  reminderDismissals,
  revisionLog,
  stageHistory,
  syllabusNodes,
  tasks,
} from "./schema";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

let dir: string;
let database: Database;
let db: Database["db"];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jat-schema-"));
  database = await openDatabase({
    path: join(dir, "app.db"),
    key: randomBytes(32).toString("hex"),
    create: true,
  });
  db = database.db;
  await migrate(db, { migrationsFolder });
});

afterEach(() => {
  database.client.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Drizzle wraps driver errors, so match against the message and its cause. */
async function expectRejected(promise: Promise<unknown>, pattern: RegExp) {
  const error = await promise.then(
    () => undefined,
    (e: Error & { cause?: Error }) => e,
  );
  expect(error, "expected the statement to be rejected").toBeDefined();
  expect(`${error?.message} ${error?.cause?.message}`).toMatch(pattern);
}

const newJob = (overrides: Partial<typeof jobPostings.$inferInsert> = {}) => ({
  sourceType: "MANUAL" as const,
  sectorType: "GOVERNMENT" as const,
  organization: "Org",
  title: "Clerk",
  ...overrides,
});

async function insertJob(overrides: Partial<typeof jobPostings.$inferInsert> = {}) {
  const [row] = await db.insert(jobPostings).values(newJob(overrides)).returning();
  if (!row) throw new Error("insert failed");
  return row;
}

describe("foreign keys", () => {
  it("deleting a job removes its application and both histories", async () => {
    const job = await insertJob();
    const [app] = await db
      .insert(applications)
      .values({ jobId: job.id, lifecycleStage: "DISCOVERED" })
      .returning();
    if (!app) throw new Error("insert failed");
    await db
      .insert(stageHistory)
      .values({ applicationId: app.id, toStage: "DISCOVERED", changedAt: Date.now() });
    await db.insert(jobPostingHistory).values({
      jobId: job.id,
      field: "deadline_on",
      oldValue: '"a"',
      newValue: '"b"',
      changedAt: 1,
    });

    // Inside a transaction, which runs on a different pooled connection.
    await db.transaction(async (tx) => {
      await tx.delete(jobPostings).where(eq(jobPostings.id, job.id));
    });

    expect(await db.select().from(applications)).toEqual([]);
    expect(await db.select().from(stageHistory)).toEqual([]);
    expect(await db.select().from(jobPostingHistory)).toEqual([]);
  });

  it("deleting a file sets profile.resume_file_id to null", async () => {
    const [file] = await db
      .insert(files)
      .values({
        kind: "resume",
        mime: "application/pdf",
        size: 3,
        sha256: "x",
        content: Buffer.from("abc"),
      })
      .returning({ id: files.id });
    if (!file) throw new Error("insert failed");
    await db.insert(profile).values({ id: 1, resumeFileId: file.id });

    await db.delete(files).where(eq(files.id, file.id));

    const [row] = await db.select().from(profile);
    expect(row?.resumeFileId).toBeNull();
  });

  it("rejects a reference to a missing parent", async () => {
    await expectRejected(
      db.insert(applications).values({ jobId: "missing", lifecycleStage: "DISCOVERED" }),
      /FOREIGN KEY/i,
    );
  });
});

describe("constraints", () => {
  it("allows only one profile row, id 1", async () => {
    await db.insert(profile).values({ id: 1 });
    await expectRejected(db.insert(profile).values({ id: 2 }), /CHECK/i);
  });

  it("allows one application per job", async () => {
    const job = await insertJob();
    await db.insert(applications).values({ jobId: job.id, lifecycleStage: "DISCOVERED" });
    await expectRejected(
      db.insert(applications).values({ jobId: job.id, lifecycleStage: "APPLIED" }),
      /UNIQUE/i,
    );
  });

  it("allows a posting to be reposted once, never from itself, and survives deleting the original", async () => {
    const original = await insertJob();
    const repost = await insertJob({ repostedFromJobId: original.id });
    await expectRejected(insertJob({ repostedFromJobId: original.id }), /UNIQUE/i);

    const id = crypto.randomUUID();
    await expectRejected(insertJob({ id, repostedFromJobId: id }), /CHECK/i);

    await db.delete(jobPostings).where(eq(jobPostings.id, original.id));
    const [after] = await db.select().from(jobPostings).where(eq(jobPostings.id, repost.id));
    expect(after?.repostedFromJobId).toBeNull();
  });

  it("allows many postings with no repost link", async () => {
    await insertJob();
    await insertJob();
    expect(await db.select().from(jobPostings)).toHaveLength(2);
  });

  it("allows one dismissal per type, subject and trigger", async () => {
    const row = { type: "deadline_24h", subject: "job-1", triggerKey: "2026-12-15" };
    await db.insert(reminderDismissals).values(row);
    await expectRejected(db.insert(reminderDismissals).values(row), /UNIQUE/i);
    await db.insert(reminderDismissals).values({ ...row, triggerKey: "2026-12-20" });
  });
});

describe("backlog intake", () => {
  const item = (overrides: Partial<typeof backlogItems.$inferInsert> = {}) => ({
    sourceType: "CLIPPER" as const,
    sourceUrl: "https://example.test/jobs/1",
    contentHash: "h1",
    candidate: { organization: "Org", title: "Clerk" },
    ...overrides,
  });

  it("starts pending, with timestamps, and stores the candidate as JSON", async () => {
    const [row] = await db.insert(backlogItems).values(item()).returning();
    expect(row).toMatchObject({ status: "pending", candidate: { organization: "Org" } });
    expect(row?.createdAt).toBeGreaterThan(1_700_000_000_000);
  });

  it("allows one row per source URL, tombstones included", async () => {
    await db.insert(backlogItems).values(item());
    await expectRejected(db.insert(backlogItems).values(item({ contentHash: "h2" })), /UNIQUE/i);
    await db.insert(backlogItems).values(item({ sourceUrl: "https://example.test/jobs/2" }));
  });

  it("keeps a tombstone with no candidate", async () => {
    const [row] = await db
      .insert(backlogItems)
      .values(item({ status: "rejected", candidate: null }))
      .returning();
    expect(row).toMatchObject({ status: "rejected", candidate: null });
  });

  it("leaves postings without a content hash, and lets two postings share a source URL", async () => {
    const first = await insertJob({ sourceUrl: "https://example.test/a" });
    await insertJob({ sourceUrl: "https://example.test/a", contentHash: "h" });
    expect(first.contentHash).toBeNull();
  });
});

describe("syllabus", () => {
  const node = async (title: string, parentId?: string) => {
    const [row] = await db.insert(syllabusNodes).values({ title, parentId }).returning();
    if (!row) throw new Error("insert failed");
    return row;
  };

  it("starts open, unrevised and without a due date", async () => {
    expect(await node("Maths")).toMatchObject({
      parentId: null,
      position: 0,
      done: false,
      revisionCount: 0,
      dueOn: null,
      templateKey: null,
    });
  });

  it("deletes a node's whole subtree with it, and its revision log", async () => {
    const root = await node("Maths");
    const mid = await node("Calculus", root.id);
    await node("Limits", mid.id);
    await node("Physics");
    await db.insert(revisionLog).values({ rootNodeId: root.id, entries: [] });
    await db.delete(syllabusNodes).where(eq(syllabusNodes.id, root.id));
    expect((await db.select().from(syllabusNodes)).map((n) => n.title)).toEqual(["Physics"]);
    expect(await db.select().from(revisionLog)).toEqual([]);
  });

  it("clears a job's link when its syllabus is deleted, and keeps the job", async () => {
    const root = await node("Maths");
    const job = await insertJob({ syllabusRootId: root.id });
    await db.delete(syllabusNodes).where(eq(syllabusNodes.id, root.id));
    const [after] = await db.select().from(jobPostings).where(eq(jobPostings.id, job.id));
    expect(after).toMatchObject({ id: job.id, syllabusRootId: null });
  });

  it("refuses a node that is its own parent, or a parent that does not exist", async () => {
    const root = await node("Maths");
    await expectRejected(
      db.update(syllabusNodes).set({ parentId: root.id }).where(eq(syllabusNodes.id, root.id)),
      /CHECK|constraint/i,
    );
    await expectRejected(node("Lost", "no-such-node"), /FOREIGN KEY/i);
    await expectRejected(insertJob({ syllabusRootId: "no-such-node" }), /FOREIGN KEY/i);
  });
});

describe("tasks queue", () => {
  const task = (overrides: Partial<typeof tasks.$inferInsert> = {}) => ({
    type: "recompute_eligibility",
    payload: {},
    status: "queued" as const,
    runAfter: 0,
    ...overrides,
  });

  it("allows one queued task per dedupe_key, and a new one once the first has moved on", async () => {
    const key = "recompute_eligibility:all";
    const [first] = await db
      .insert(tasks)
      .values(task({ dedupeKey: key }))
      .returning();
    await expectRejected(db.insert(tasks).values(task({ dedupeKey: key })), /UNIQUE/i);
    // insert-or-ignore is how the seeder enqueues
    await db
      .insert(tasks)
      .values(task({ dedupeKey: key }))
      .onConflictDoNothing();
    expect(await db.select().from(tasks)).toHaveLength(1);

    if (!first) throw new Error("insert failed");
    await db.update(tasks).set({ status: "running" }).where(eq(tasks.id, first.id));
    await db.insert(tasks).values(task({ dedupeKey: key }));
    expect(await db.select().from(tasks)).toHaveLength(2);
  });

  it("never dedupes tasks without a key", async () => {
    await db.insert(tasks).values(task());
    await db.insert(tasks).values(task());
    expect(await db.select().from(tasks)).toHaveLength(2);
  });
});

describe("column behaviour", () => {
  it("fills created_at and updated_at in epoch milliseconds, and bumps updated_at on update", async () => {
    const before = Date.now();
    const job = await insertJob();
    expect(job.createdAt).toBeGreaterThanOrEqual(before - 5000);
    expect(job.createdAt).toBeLessThanOrEqual(Date.now() + 5000);
    expect(job.updatedAt).toBe(job.createdAt);

    await new Promise((resolve) => setTimeout(resolve, 10));
    const [updated] = await db
      .update(jobPostings)
      .set({ title: "Senior Clerk" })
      .where(eq(jobPostings.id, job.id))
      .returning();
    expect(updated?.updatedAt).toBeGreaterThan(job.updatedAt);
    expect(updated?.createdAt).toBe(job.createdAt);
  });

  it("stores and reads JSON columns", async () => {
    const job = await insertJob({ otherDates: [{ label: "Exam", on: "2027-01-10" }] });
    const [row] = await db.select().from(jobPostings).where(eq(jobPostings.id, job.id));
    expect(row?.otherDates).toEqual([{ label: "Exam", on: "2027-01-10" }]);
  });

  it("stores file content as bytes", async () => {
    const content = Buffer.from([0, 1, 2, 250, 255]);
    const [file] = await db
      .insert(files)
      .values({ kind: "resume", mime: "application/pdf", size: 5, sha256: "x", content })
      .returning();
    expect(Buffer.from(file?.content ?? []).equals(content)).toBe(true);
  });

  it("stores F32_BLOB(768) embeddings and ranks them with vector_distance_cos", async () => {
    const vec = (seed: number) => Array.from({ length: 768 }, (_, i) => Math.sin(seed + i));
    const jobs = [];
    for (const seed of [1, 2, 3])
      jobs.push(await insertJob({ title: `job${seed}`, embedding: vec(seed) }));

    const distance = sql<number>`vector_distance_cos(${jobPostings.embedding}, vector32(${JSON.stringify(vec(2))}))`;
    const ranked = await db
      .select({ title: jobPostings.title, d: distance })
      .from(jobPostings)
      .orderBy(distance)
      .limit(1);
    expect(ranked[0]?.title).toBe("job2");

    const [row] = await db
      .select()
      .from(jobPostings)
      .where(eq(jobPostings.id, jobs[0]?.id ?? ""));
    expect(row?.embedding).toHaveLength(768);
    expect(row?.embedding?.[5]).toBeCloseTo(Math.sin(1 + 5), 5);
  });
});
