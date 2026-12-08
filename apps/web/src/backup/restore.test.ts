import { randomBytes, randomUUID } from "node:crypto";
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
import { fileURLToPath } from "node:url";
import { eq, isNotNull, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDemoTracker } from "../../scripts/demo-tracker";
import { bootstrapDatabase } from "../db/bootstrap";
import { type Database, openDatabase } from "../db/client";
import { getAiConfig, saveAiOverrides, setAllowCloudPii } from "../db/repositories/ai-config";
import { changeStage } from "../db/repositories/applications";
import { ingestToBacklog } from "../db/repositories/backlog";
import { dismissReminder, getDashboard } from "../db/repositories/dashboard";
import {
  getEmbeddingStatus,
  getPin,
  reconcileEmbeddings,
  setPin,
  storeEmbedding,
} from "../db/repositories/embeddings";
import { createJob, getJob, repostJob, updateJob } from "../db/repositories/jobs";
import { saveProfile } from "../db/repositories/profile";
import {
  getUndoableRevision,
  listDueSubjects,
  undoLatestRevision,
} from "../db/repositories/revision";
import {
  confirmRecoveryKey,
  getLastRestore,
  isRecoveryKeyConfirmed,
  setFollowUpThresholds,
} from "../db/repositories/settings";
import { addSyllabusNode, moveSyllabusNode } from "../db/repositories/syllabus";
import {
  files,
  jobPostings,
  profile,
  refCategories,
  refRegions,
  reminderDismissals,
  settings,
  syllabusNodes,
  tasks,
} from "../db/schema";
import { seedLookups } from "../db/seed/seed";
import { createTestDb } from "../db/testing";
import {
  jobInputSchema,
  profileInputSchema,
  stageChangeInputSchema,
  syllabusNodeInputSchema,
} from "../db/validation";
import { createBackup } from "./export";
import { BACKUP_NAME, backupsDir, listPreRestore } from "./files";
import { openBackup } from "./read";
import { isExportableSetting } from "./registry";
import { pendingPath, restoreDir, stageRestore, UPLOAD_NAME } from "./restore";
import { readSchemaVersion } from "./schema-version";
import { dropTablesNewerThan, rewriteBackup } from "./testing";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
const SCHEMA_VERSION = readSchemaVersion(migrationsFolder);
const BACKUP_KEY = randomBytes(32).toString("hex");
const RUNNING_KEY = randomBytes(32).toString("hex");
const RESUME = Buffer.from("%PDF-1.4 the real resume bytes RESUME-MARKER");

let source: Awaited<ReturnType<typeof createTestDb>>;
let dataDir: string;
let target: Database;
beforeEach(async () => {
  source = await createTestDb();
  await seedLookups(source);
  dataDir = mkdtempSync(join(tmpdir(), "jat-restore-"));
  // A real install: bootstrap creates, migrates and seeds app.db.
  await bootstrapDatabase({ dataDir, key: RUNNING_KEY, migrationsFolder });
  target = await openDatabase({ path: join(dataDir, "app.db"), key: RUNNING_KEY, create: false });
});
afterEach(() => {
  source.cleanup();
  target.client.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const job = (title: string, extra: object = {}) =>
  jobInputSchema.parse({ sector_type: "GOVERNMENT", organization: "Kerala PSC", title, ...extra });
const profileFor = (dob: string) =>
  profileInputSchema.parse({
    demographics: { dob, category: "cat:obc", domicile_region: "reg:kerala" },
    professional: { years_of_experience: 2 },
  });

/** A tracker with a bit of everything, including a re-apply chain (a self-reference). */
async function fill(db: Database["db"], label: string) {
  const [file] = await db
    .insert(files)
    .values({
      kind: "resume",
      mime: "application/pdf",
      size: RESUME.length,
      sha256: "x".repeat(64),
      content: RESUME,
    })
    .returning({ id: files.id });
  await saveProfile(db, profileFor(label === "source" ? "1994-06-15" : "1980-01-01"));
  await db.update(profile).set({ resumeFileId: file?.id }).where(eq(profile.id, 1));
  const first = await createJob(db, job(`${label} first`, { deadline_on: "2026-03-15" }));
  await changeStage(
    db,
    first.applicationId,
    stageChangeInputSchema.parse({ to: "REJECTED", rejection_reason: "rejected" }),
  );
  const second = await repostJob(db, first.jobId);
  if (!second.ok) throw new Error("repost failed");
  await createJob(db, job(`${label} other`, { sector_type: "PRIVATE" }));
  await db
    .insert(reminderDismissals)
    .values({ type: "deadline_24h", subject: first.jobId, triggerKey: "k" });
  await db.insert(refCategories).values({
    key: `custom:${label}`,
    label: `${label} category`,
    kind: "reservation",
    isCustom: true,
  });
  await setFollowUpThresholds(db, { applied_days: 9, assessment_days: 4, cold_days: 50 });
}

/** Bootstrap's own seeding queues a recompute after every swap; this is only about the resume. */
const extractionTasks = async () =>
  (await target.db.select().from(tasks)).filter((task) => task.type === "extract_resume_text");

const upload = (bytes: Uint8Array) => {
  const name = `upload-${randomUUID()}.zip`;
  mkdirSync(restoreDir(dataDir), { recursive: true });
  writeFileSync(join(restoreDir(dataDir), name), bytes);
  return name;
};
const sourceBackup = async (key = BACKUP_KEY) =>
  (await createBackup({ db: source.db, key, appVersion: "0.1.0", schemaVersion: SCHEMA_VERSION }))
    .bytes;

const scrubKey = vi.fn(async () => {});
const stage = (name: string, extra: Partial<Parameters<typeof stageRestore>[0]> = {}) =>
  stageRestore({
    db: target.db,
    dataDir,
    upload: name,
    backupKey: BACKUP_KEY,
    runningKey: RUNNING_KEY,
    appVersion: "0.1.0",
    schemaVersion: SCHEMA_VERSION,
    migrationsFolder,
    scrubKey,
    ...extra,
  });
beforeEach(() => scrubKey.mockClear());

/** Everything the user entered, as a backup would carry it: two snapshots are equal when nothing was lost. */
const snapshotOf = async (db: Database["db"]) => {
  const { tables, files: blobs } = openBackup(
    (await createBackup({ db, key: RUNNING_KEY, appVersion: "x", schemaVersion: SCHEMA_VERSION }))
      .bytes,
    RUNNING_KEY,
  );
  return {
    tables,
    files: [...blobs.entries()].map(([id, bytes]) => [id, Buffer.from(bytes).toString("hex")]),
  };
};

/** What the next start does: the staged file replaces app.db, then migrations and seeding run. */
async function restart() {
  target.client.close();
  const { notices } = await bootstrapDatabase({ dataDir, key: RUNNING_KEY, migrationsFolder });
  target = await openDatabase({ path: join(dataDir, "app.db"), key: RUNNING_KEY, create: false });
  return notices;
}

async function expectUntouched(before: Awaited<ReturnType<typeof snapshotOf>>) {
  expect(existsSync(pendingPath(dataDir))).toBe(false);
  expect(await snapshotOf(target.db)).toEqual(before);
  const leftovers = existsSync(restoreDir(dataDir)) ? readdirSync(restoreDir(dataDir)) : [];
  expect(
    leftovers.filter((name) => name.startsWith("staged-") || name.startsWith("upload-")),
  ).toEqual([]);
}

describe("a complete restore", () => {
  it("replaces the current data with the backup's, after a restart", async () => {
    await fill(source.db, "source");
    await fill(target.db, "old");
    const expected = await snapshotOf(source.db);
    const name = upload(await sourceBackup());

    const result = await stage(name);
    expect(existsSync(pendingPath(dataDir))).toBe(true);
    expect(JSON.parse(readFileSync(pendingPath(dataDir), "utf8"))).toEqual({
      staged: result.stagedFile,
    });
    expect(scrubKey).toHaveBeenCalledTimes(1);
    // Nothing is replaced until the restart: the running database is untouched.
    expect((await target.db.select().from(profile))[0]?.manualDemographics).toMatchObject({
      dob: "1980-01-01",
    });

    expect(await restart()).toEqual([]);
    expect(await snapshotOf(target.db)).toEqual(expected);
    expect((await target.db.select().from(profile))[0]?.manualDemographics).toMatchObject({
      dob: "1994-06-15",
    });
    // The re-apply chain, its self-reference included, came across.
    const jobs = await target.db.select().from(jobPostings);
    expect(jobs.filter((j) => j.repostedFromJobId !== null)).toHaveLength(1);
    // Seeded lookups were rebuilt by bootstrap; this install's own setting was not carried over.
    expect((await target.db.select().from(refRegions)).length).toBeGreaterThan(20);
    const leftovers = readdirSync(restoreDir(dataDir)).filter((n) => !n.startsWith("failed-"));
    expect(leftovers).toEqual([]);
  });

  it("copies the current data to a pre-restore file first, readable with the running key", async () => {
    await fill(source.db, "source");
    await fill(target.db, "old");
    const before = await snapshotOf(target.db);
    const result = await stage(upload(await sourceBackup()), {
      now: new Date("2026-11-29T10:00:00.000Z"),
    });

    expect(result.preRestore).toBe("pre-restore-20261129T100000000Z.zip");
    const saved = openBackup(
      readFileSync(join(backupsDir(dataDir), result.preRestore as string)),
      RUNNING_KEY,
    );
    expect(saved.tables.profile).toEqual(before.tables.profile);
    expect(saved.tables.job_postings).toEqual(before.tables.job_postings);
  });

  it("writes no pre-restore file on an empty install", async () => {
    await fill(source.db, "source");
    const result = await stage(upload(await sourceBackup()));
    expect(result.preRestore).toBeNull();
    expect(await listPreRestore(dataDir)).toEqual([]);
    await restart();
    expect((await target.db.select().from(profile)).length).toBe(1);
  });

  it.each([
    [
      "a Backlog item",
      (db: Database["db"]) =>
        ingestToBacklog(db, {
          sourceType: "CLIPPER",
          sourceUrl: "https://careers.example/1",
          candidate: { title: "Only in the Backlog" },
        }),
    ],
    [
      "a setting",
      (db: Database["db"]) =>
        setFollowUpThresholds(db, { applied_days: 9, assessment_days: 4, cold_days: 50 }),
    ],
  ])("writes a pre-restore file when %s is all there is", async (_label, add) => {
    await add(target.db);
    const before = await snapshotOf(target.db);
    const result = await stage(upload(await sourceBackup()));

    const saved = openBackup(
      readFileSync(join(backupsDir(dataDir), result.preRestore as string)),
      RUNNING_KEY,
    );
    expect(saved.tables).toEqual(before.tables);
  });

  it("leaves out settings that a backup never holds, even when the file has them", async () => {
    const forged = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ tables }) => {
      for (const key of ["ai_byok_api_key", "clip_token_hash", "passcode_hash"]) {
        tables.settings?.push({ key, value: "planted", createdAt: 1, updatedAt: 1 });
      }
    });
    await stage(upload(forged));
    await restart();
    const keys = (await target.db.select().from(settings)).map((row) => row.key);
    for (const key of ["ai_byok_api_key", "clip_token_hash", "passcode_hash"]) {
      expect(keys).not.toContain(key);
    }
    expect(keys).toContain("last_restore");
  });

  it("keeps only the newest three pre-restore files", async () => {
    await fill(source.db, "source");
    await fill(target.db, "old");
    for (let day = 1; day <= 5; day++) {
      await stage(upload(await sourceBackup()), { now: new Date(`2026-11-0${day}T00:00:00.000Z`) });
      rmSync(pendingPath(dataDir)); // as if the previous restore had been applied
    }
    expect((await listPreRestore(dataDir)).map((f) => f.name)).toEqual([
      "pre-restore-20261105T000000000Z.zip",
      "pre-restore-20261104T000000000Z.zip",
      "pre-restore-20261103T000000000Z.zip",
    ]);
  });

  it("queues the resume's text extraction again when the backup was taken before it finished", async () => {
    await fill(source.db, "source"); // a resume with no extracted text yet
    await stage(upload(await sourceBackup()));
    await restart();
    const queued = await extractionTasks();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ type: "extract_resume_text", status: "queued" });
    expect((queued[0]?.payload as { fileId: string } | undefined)?.fileId).toBe(
      (await target.db.select().from(profile))[0]?.resumeFileId,
    );
  });

  it("queues nothing when the resume text is already there, or there is no resume", async () => {
    await fill(source.db, "source");
    await source.db
      .update(profile)
      .set({ resumeCorpusText: "extracted text" })
      .where(eq(profile.id, 1));
    await stage(upload(await sourceBackup()));
    await restart();
    expect(await extractionTasks()).toEqual([]);

    await source.db
      .update(profile)
      .set({ resumeFileId: null, resumeCorpusText: null })
      .where(eq(profile.id, 1));
    await stage(upload(await sourceBackup()));
    await restart();
    expect(await extractionTasks()).toEqual([]);
  });

  it("records that a restore happened, with where the previous data went, and never backs that up", async () => {
    await fill(source.db, "source");
    await fill(target.db, "old");
    const result = await stage(upload(await sourceBackup()), {
      now: new Date("2026-11-29T10:00:00.000Z"),
    });
    await restart();

    expect(await getLastRestore(target.db)).toEqual({
      at: Date.parse("2026-11-29T10:00:00.000Z"),
      backup_created_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      pre_restore: result.preRestore,
    });
    const afterwards = await snapshotOf(target.db);
    expect(JSON.stringify(afterwards.tables.settings)).not.toContain("last_restore");
  });

  it("records no previous data on an empty install, and the newest restore replaces the older record", async () => {
    await fill(source.db, "source");
    await stage(upload(await sourceBackup()), { now: new Date("2026-11-01T00:00:00.000Z") });
    await restart();
    expect((await getLastRestore(target.db))?.pre_restore).toBeNull();

    await stage(upload(await sourceBackup()), { now: new Date("2026-11-20T00:00:00.000Z") });
    await restart();
    const latest = await getLastRestore(target.db);
    expect(latest?.at).toBe(Date.parse("2026-11-20T00:00:00.000Z"));
    expect(latest?.pre_restore).not.toBeNull();
  });

  it("keeps this install's confirmation that the recovery key is saved, so first-run is not shown again", async () => {
    await fill(source.db, "source");
    await confirmRecoveryKey(target.db);
    await stage(upload(await sourceBackup()));
    await restart();
    expect(await isRecoveryKeyConfirmed(target.db)).toBe(true);
  });

  it("does not take the confirmation from a backup, and does not invent one", async () => {
    await fill(source.db, "source");
    const forged = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ tables }) => {
      tables.settings?.push({
        key: "recovery_key_confirmed",
        value: { at: 1 },
        createdAt: 1,
        updatedAt: 1,
      });
    });
    await stage(upload(forged)); // this install never confirmed
    await restart();
    expect(await isRecoveryKeyConfirmed(target.db)).toBe(false);
  });

  it("keeps this install's cloud-processing consent, and never takes one from a backup", async () => {
    await fill(source.db, "source");
    await setAllowCloudPii(target.db, true);
    await stage(upload(await sourceBackup()));
    await restart();
    expect((await getAiConfig(target.db)).allowCloudPii).toBe(true);

    await setAllowCloudPii(target.db, false);
    const forged = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ tables }) => {
      tables.settings?.push({ key: "ai_allow_cloud_pii", value: true, createdAt: 1, updatedAt: 1 });
    });
    await stage(upload(forged));
    await restart();
    expect((await getAiConfig(target.db)).allowCloudPii).toBe(false);
  });

  it.each([
    ["your provider", { byok_base_url: "https://theirs.example/v1" }],
    ["Ollama", { ollama_base_url: "http://192.168.1.20:11434/v1" }],
  ])("turns consent off when the backup sends %s to another server", async (_label, address) => {
    await fill(source.db, "source");
    await saveAiOverrides(source.db, address);
    await saveAiOverrides(target.db, { byok_base_url: "https://mine.example/v1" });
    await setAllowCloudPii(target.db, true);
    await stage(upload(await sourceBackup()));
    await restart();
    expect((await getAiConfig(target.db)).allowCloudPii).toBe(false);
  });

  it("brings the model pin but no vectors, then rebuilds on Ollama and asks first on a cloud provider", async () => {
    await fill(source.db, "source");
    const { jobId } = await createJob(
      source.db,
      job("source matched", { sector_type: "PRIVATE", description_text: "Build services." }),
    );
    await storeEmbedding(
      source.db,
      { kind: "job", id: jobId },
      Array.from({ length: 768 }, () => 0.5),
      "nomic-embed-text",
    );
    await setPin(source.db, "nomic-embed-text");

    await stage(upload(await sourceBackup()));
    await restart();

    const vectors = await target.client.execute(
      "select count(*) as n from job_postings where embedding is not null",
    );
    expect(Number(vectors.rows[0]?.n)).toBe(0); // derived data is not in a backup
    expect(await getPin(target.db)).toEqual({ model: "nomic-embed-text", dimensions: 768 });
    const embedTasks = async () =>
      (await target.db.select().from(tasks)).filter((task) => task.type.startsWith("embed_"));

    await saveAiOverrides(target.db, { mode: "byok" });
    expect(await reconcileEmbeddings(target.db)).toBe(0); // a cloud provider: the app asks first
    expect(await embedTasks()).toEqual([]);
    expect((await getEmbeddingStatus(target.db)).state).toBe("needs_backfill");

    await saveAiOverrides(target.db, { mode: "ollama" });
    expect(await reconcileEmbeddings(target.db)).toBeGreaterThan(0); // Ollama: automatic
    expect((await embedTasks()).some((task) => task.type === "embed_job")).toBe(true);
  });

  it("restores a backup made with another recovery key, and encrypts the result with the running one", async () => {
    await fill(source.db, "source");
    const otherKey = randomBytes(32).toString("hex");
    await stage(upload(await sourceBackup(otherKey)), { backupKey: otherKey });
    await restart(); // opens app.db with RUNNING_KEY, which would throw if the key were wrong
    expect((await target.db.select().from(profile)).length).toBe(1);
  });

  it("restores a backup made by an older schema, adding what came later", async () => {
    await fill(source.db, "source");
    const older = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ tables, manifest }) => {
      manifest.schema_version = 2;
      dropTablesNewerThan(tables, 2);
      for (const row of tables.job_postings ?? []) {
        delete row.contentHash;
        delete row.syllabusRootId;
        delete row.vacancyBreakdown;
      }
      for (const row of tables.applications ?? []) {
        delete row.previousEligibilityStatus;
        delete row.eligibilityChangedAt;
      }
      for (const row of tables.profile ?? []) {
        delete row.suggestedSkills;
        delete row.focusSkills;
      }
    });
    await stage(upload(older));
    await restart();
    const applications = await snapshotOf(target.db);
    expect(applications.tables.applications).toHaveLength(3);
    expect(applications.tables.applications?.[0]).toHaveProperty("previousEligibilityStatus", null);
  });
});

/**
 * Every row of every table, read straight from SQLite so that a table or column the backup registry
 * forgot shows up. Left out on purpose: the task queue, derived vectors, this install's settings and
 * the built-in lookup rows, which every install seeds for itself.
 */
async function everyRow(db: Database["db"]) {
  const names = await db.all<{ name: string }>(
    sql`select name from sqlite_master where type = 'table' and substr(name, 1, 2) <> '__'
        and name not like 'sqlite%' and name not like 'libsql%' and name <> 'tasks' order by name`,
  );
  const all: Record<string, string[]> = {};
  for (const { name } of names) {
    const rows = await db.all<Record<string, unknown>>(sql`select * from ${sql.identifier(name)}`);
    all[name] = rows
      .filter((row) => name !== "settings" || isExportableSetting(String(row.key)))
      .filter((row) => !name.startsWith("ref_") || row.is_custom === 1)
      .map(({ embedding, embedding_model, content, ...row }) =>
        JSON.stringify({
          ...row,
          ...(content ? { content: Buffer.from(content as ArrayBuffer).toString("hex") } : {}),
        }),
      )
      .sort();
  }
  return all;
}

describe("a tracker with Phase 3 data, restored into an empty install", () => {
  const TODAY = new Date(2026, 11, 8, 12);

  async function fillPhase3(db: Database["db"]) {
    await buildDemoTracker(db, TODAY);
    await fill(db, "source"); // a resume file, a custom category, settings and a dismissal

    const add = async (title: string, parentId: string | null = null) => {
      const result = await addSyllabusNode(db, parentId, syllabusNodeInputSchema.parse({ title }));
      if (!result.ok) throw new Error(result.reason);
      return result.id;
    };
    // The child's row is older than its parent's, as after any reorganising.
    const older = await add("Moved topic");
    const newer = await add("Newer subject");
    expect(await moveSyllabusNode(db, older, newer)).toEqual({ ok: true });

    const [job] = await db
      .select()
      .from(jobPostings)
      .where(isNotNull(jobPostings.vacancyBreakdown));
    const jobId = job?.id as string;
    const [root] = await db
      .select()
      .from(syllabusNodes)
      .where(eq(syllabusNodes.title, "Databases"));
    await db.update(jobPostings).set({ syllabusRootId: root?.id }).where(eq(jobPostings.id, jobId));
    const edited = jobInputSchema.parse({
      sector_type: job?.sectorType,
      organization: job?.organization,
      title: `${job?.title} (revised notice)`,
      vacancies: job?.vacancies ?? undefined,
      keep_criteria: true,
    });
    await updateJob(db, jobId, edited, TODAY.getTime());
    await db
      .update(profile)
      .set({ focusSkills: ["Kafka"] })
      .where(eq(profile.id, 1));

    await undoLatestRevision(db, TODAY); // so one log row is marked undone
    const [due] = await listDueSubjects(db, TODAY);
    await dismissReminder(db, {
      type: "revision_due",
      subject: due?.rootId as string,
      trigger_key: due?.latestDue as string,
    });
    return { jobId, rootId: root?.id };
  }

  const revisionReminders = async (db: Database["db"]) =>
    (await getDashboard(db, TODAY)).reminders.filter((r) => r.type === "revision_due");

  it("loses nothing, and the syllabus, revisions and seats still work", async () => {
    const { jobId, rootId } = await fillPhase3(source.db);
    const expected = await everyRow(source.db);

    const result = await stage(upload(await sourceBackup()));
    expect(result.preRestore).toBeNull();
    expect(await restart()).toEqual([]);

    const restored = await everyRow(target.db);
    expect(Object.keys(restored)).toEqual(Object.keys(expected));
    for (const table of Object.keys(expected)) {
      expect(restored[table], table).toEqual(expected[table]);
    }
    for (const table of [
      "syllabus_nodes",
      "revision_log",
      "backlog_items",
      "job_posting_history",
    ]) {
      expect(restored[table]?.length, table).toBeGreaterThan(0);
    }

    const job = await getJob(target.db, jobId);
    expect(job?.vacancyBreakdown).toEqual((await getJob(source.db, jobId))?.vacancyBreakdown);
    expect(job?.vacancyBreakdown).not.toBeNull();
    const [row] = await target.db.select().from(jobPostings).where(eq(jobPostings.id, jobId));
    expect(row?.syllabusRootId).toBe(rootId);

    expect(await listDueSubjects(target.db, TODAY)).toEqual(
      await listDueSubjects(source.db, TODAY),
    );
    const reminders = await revisionReminders(target.db);
    expect(reminders).toEqual(await revisionReminders(source.db));
    expect(reminders).toHaveLength(1); // two subjects are due and one was dismissed

    const undoable = await getUndoableRevision(target.db);
    expect(undoable).toEqual(await getUndoableRevision(source.db));
    // The ids inside the log still point at the restored topics.
    expect(await undoLatestRevision(target.db, TODAY)).toEqual({
      ok: true,
      restored: undoable?.topics,
      skipped: 0,
    });
  });
});

describe("a restore that must not go ahead leaves the current data untouched", () => {
  let before: Awaited<ReturnType<typeof snapshotOf>>;
  beforeEach(async () => {
    await fill(source.db, "source");
    await fill(target.db, "old");
    before = await snapshotOf(target.db);
  });

  const refuses = async (
    bytes: Uint8Array,
    message: RegExp,
    extra: Partial<Parameters<typeof stage>[1]> = {},
  ) => {
    await expect(stage(upload(bytes), extra)).rejects.toThrow(message);
    await expectUntouched(before);
  };

  it("with the wrong key, after scrubbing it anyway", async () => {
    await refuses(await sourceBackup(), /does not open this backup/, {
      backupKey: randomBytes(32).toString("hex"),
    });
    expect(scrubKey).toHaveBeenCalledTimes(1);
  });

  it("with a file that is not a backup, or has been changed", async () => {
    await refuses(new Uint8Array([1, 2, 3, 4]), /not a backup/);
    const bytes = await sourceBackup();
    const broken = Uint8Array.from(bytes);
    broken[Math.floor(broken.length / 2)] = (broken[Math.floor(broken.length / 2)] ?? 0) ^ 255;
    await expect(stage(upload(broken))).rejects.toThrow();
    await expectUntouched(before);
  });

  it("with a backup from a newer version of the app", async () => {
    const newer = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ manifest }) => {
      manifest.schema_version = SCHEMA_VERSION + 1;
    });
    await refuses(newer, /newer version of the app/);
    expect(scrubKey).not.toHaveBeenCalled(); // refused before decryption
  });

  it("with a column this app does not have", async () => {
    const bad = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ tables }) => {
      (tables.profile?.[0] as Record<string, unknown>).secretColumn = "x";
    });
    await refuses(bad, /profile data does not fit this version/);
  });

  it("with a column name that is not a plain name, whatever it tries to say", async () => {
    const bad = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ tables }) => {
      (tables.profile?.[0] as Record<string, unknown>)["id) values (1); drop table files; --"] = 1;
    });
    await refuses(bad, /column this app does not recognise/);
    expect((await target.db.select().from(files)).length).toBe(1);
  });

  it("with a row that is not valid for this version, without repeating its values", async () => {
    const bad = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ tables }) => {
      (tables.job_postings?.[0] as Record<string, unknown>).sectorType = "SECRET-SECTOR-VALUE";
    });
    const error = await stage(upload(bad)).catch((e: Error) => e);
    expect((error as Error).message).toMatch(/job_postings data is not valid \(sectorType\)/);
    expect((error as Error).message).not.toContain("SECRET-SECTOR-VALUE");
    await expectUntouched(before);
  });

  it("with records that point at records the backup does not contain", async () => {
    const bad = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ tables }) => {
      (tables.applications?.[0] as Record<string, unknown>).jobId = randomUUID();
    });
    await refuses(bad, /^The backup.s records point at records it does not contain\.$/);
  });

  it("with a file listed in the backup but missing from it", async () => {
    const bad = rewriteBackup(await sourceBackup(), BACKUP_KEY, ({ files: blobs }) =>
      blobs.clear(),
    );
    await refuses(bad, /file listed in the backup is missing/);
  });

  it("when the upload is not one this app made, or has gone", async () => {
    await expect(stage("../../app.db")).rejects.toThrow(/not an uploaded backup/);
    await expect(stage(`upload-${randomUUID()}.zip`)).rejects.toThrow(/no longer there/);
    await expectUntouched(before);
    expect(UPLOAD_NAME.test("upload-not-a-uuid.zip")).toBe(false);
  });

  it("while another restore is already waiting for a restart", async () => {
    await stage(upload(await sourceBackup()));
    const staged = readdirSync(restoreDir(dataDir)).filter((n) => n.startsWith("staged-"));
    await expect(stage(upload(await sourceBackup()))).rejects.toThrow(/already waiting/);
    expect(readdirSync(restoreDir(dataDir)).filter((n) => n.startsWith("staged-"))).toEqual(staged);
  });

  it("when the pre-restore copy cannot be written", async () => {
    rmSync(backupsDir(dataDir), { recursive: true, force: true });
    writeFileSync(backupsDir(dataDir), "a file where the folder should be");
    await refuses(await sourceBackup(), /could not be restored/);
  });

  it("when pending.json cannot be written", async () => {
    mkdirSync(`${pendingPath(dataDir)}.tmp`, { recursive: true });
    await expect(stage(upload(await sourceBackup()))).rejects.toThrow(/could not be restored/);
    expect(existsSync(pendingPath(dataDir))).toBe(false);
    expect(await snapshotOf(target.db)).toEqual(before);
  });
});

describe("naming", () => {
  it("never mistakes an upload or a pre-restore copy for a backup", () => {
    expect(BACKUP_NAME.test("upload-00000000-0000-0000-0000-000000000000.zip")).toBe(false);
    expect(UPLOAD_NAME.test(`upload-${randomUUID()}.zip`)).toBe(true);
  });
});
