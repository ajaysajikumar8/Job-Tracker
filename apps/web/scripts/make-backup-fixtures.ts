// Writes one committed backup per schema version into src/backup/fixtures/ (ADR 0008). Run it, and
// commit the new file, whenever a migration is added:
//
//   pnpm exec tsx scripts/make-backup-fixtures.ts
//
// `fixtures.test.ts` fails until every schema version has its fixture, and restores each one.
// Each fixture is the same invented tracker, shaped as that version would have exported it: tables
// and columns that did not exist yet are left out, found by migrating a scratch database to it.
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { createBackup } from "../src/backup/export";
import { FIXTURE_KEY, fixturePath, fixturesDir } from "../src/backup/fixtures";
import { EXPORTED } from "../src/backup/registry";
import { readSchemaVersion } from "../src/backup/schema-version";
import { rewriteBackup } from "../src/backup/testing";
import { openDatabase } from "../src/db/client";
import { migrateTo } from "../src/db/migrate-to";
import { changeStage, recordFollowUp, setRecruiter } from "../src/db/repositories/applications";
import { createJob, repostJob } from "../src/db/repositories/jobs";
import { saveProfile } from "../src/db/repositories/profile";
import { setFollowUpThresholds } from "../src/db/repositories/settings";
import {
  backlogItems,
  files,
  jobPostings,
  profile,
  refCategories,
  reminderDismissals,
  revisionLog,
  syllabusNodes,
} from "../src/db/schema";
import { seedLookups } from "../src/db/seed/seed";
import { createTestDb } from "../src/db/testing";
import {
  followUpInputSchema,
  jobInputSchema,
  profileInputSchema,
  recruiterInputSchema,
  stageChangeInputSchema,
} from "../src/db/validation";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const toColumn = (property: string) => property.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** The invented tracker every fixture is made from. */
async function sample() {
  const t = await createTestDb();
  await seedLookups(t);
  const db = t.db;
  const [resume] = await db
    .insert(files)
    .values({
      kind: "resume",
      mime: "application/pdf",
      size: 44,
      sha256: "f".repeat(64),
      content: Buffer.from("%PDF-1.4 invented resume FIXTURE-RESUME-MARKER"),
    })
    .returning({ id: files.id });
  await saveProfile(
    db,
    profileInputSchema.parse({
      demographics: { dob: "1992-03-04", category: "cat:sc", domicile_region: "reg:kerala" },
      professional: { years_of_experience: 5, skills: ["Fixture-Skill-One", "Fixture-Skill-Two"] },
    }),
  );
  await db
    .update(profile)
    .set({ resumeFileId: resume?.id, resumeCorpusText: "Invented resume text" })
    .where(eq(profile.id, 1));

  const gov = (title: string, extra: object = {}) =>
    jobInputSchema.parse({
      sector_type: "GOVERNMENT",
      organization: "Fixture Public Service Commission",
      title,
      ...extra,
    });
  const first = await createJob(
    db,
    gov("Fixture Clerk", {
      deadline_on: "2027-03-15",
      eligibility_criteria: { schema_version: 1, age: { max: 40, as_on: "2027-01-01" } },
    }),
  );
  await changeStage(
    db,
    first.applicationId,
    stageChangeInputSchema.parse({
      to: "REJECTED",
      rejection_reason: "rejected",
      note: "Fixture note",
      focus_skills: ["Fixture-Focus-Skill"],
    }),
  );
  const second = await repostJob(db, first.jobId);
  if (!second.ok) throw new Error("repost failed");
  await changeStage(
    db,
    second.applicationId,
    stageChangeInputSchema.parse({ to: "REJECTED", rejection_reason: "no_response" }),
  );
  const third = await repostJob(db, second.jobId);
  if (!third.ok) throw new Error("repost failed");
  const priv = await createJob(
    db,
    jobInputSchema.parse({
      sector_type: "PRIVATE",
      organization: "Fixture Software Co",
      title: "Fixture Engineer",
    }),
  );
  await changeStage(
    db,
    priv.applicationId,
    stageChangeInputSchema.parse({ to: "APPLIED", note: "Fixture applied" }),
  );
  await setRecruiter(
    db,
    priv.applicationId,
    recruiterInputSchema.parse({
      recruiter_name: "Fixture Recruiter",
      recruiter_contact: "fixture@example.test",
    }),
  );
  await recordFollowUp(db, priv.applicationId, followUpInputSchema.parse({}));
  await db
    .insert(reminderDismissals)
    .values({ type: "deadline_24h", subject: first.jobId, triggerKey: "fixture" });
  await db.insert(refCategories).values({
    key: "custom:fixture",
    label: "Fixture custom category",
    kind: "reservation",
    isCustom: true,
  });
  await db.insert(backlogItems).values([
    {
      sourceType: "CLIPPER",
      sourceUrl: "https://fixture.example/jobs/pending",
      contentHash: "fixture-pending",
      candidate: { organization: "Fixture Clipped Org", title: "Fixture Analyst" },
    },
    {
      sourceType: "SCRAPER",
      sourceUrl: "https://fixture.example/jobs/rejected",
      contentHash: "fixture-rejected",
      status: "rejected",
      candidate: null,
    },
  ]);
  await setFollowUpThresholds(db, { applied_days: 9, assessment_days: 4, cold_days: 50 });
  const [root] = await db
    .insert(syllabusNodes)
    .values({ title: "Fixture Subject", templateKey: "fixture@1" })
    .returning({ id: syllabusNodes.id });
  const [leaf] = await db
    .insert(syllabusNodes)
    .values({
      parentId: root?.id,
      title: "Fixture Topic",
      done: true,
      revisionCount: 2,
      dueOn: "2027-02-01",
    })
    .returning({ id: syllabusNodes.id });
  await db.insert(revisionLog).values({
    rootNodeId: root?.id as string,
    entries: [{ id: leaf?.id as string, revisionCount: 1, dueOn: null }],
  });
  await db
    .update(jobPostings)
    .set({
      syllabusRootId: root?.id,
      vacancyBreakdown: { "cat:gen": 3, "cat:obc": 2, "special:pwbd": 1 },
    })
    .where(eq(jobPostings.id, first.jobId));

  const { bytes } = await createBackup({
    db,
    key: FIXTURE_KEY,
    appVersion: "0.1.0",
    schemaVersion: readSchemaVersion(migrationsFolder),
    now: new Date("2026-11-29T00:00:00.000Z"),
  });
  t.cleanup();
  return bytes;
}

/** Tables and columns that exist once the first `version` migrations are applied. */
async function schemaAt(version: number) {
  const dir = mkdtempSync(join(tmpdir(), "jat-fixture-"));
  const database = await openDatabase({
    path: join(dir, "scratch.db"),
    key: randomBytes(32).toString("hex"),
    create: true,
  });
  try {
    await migrateTo(database.db, migrationsFolder, version);
    const columns = new Map<string, Set<string>>();
    for (const spec of EXPORTED) {
      const info = await database.db.all<{ name: string }>(
        sql.raw(`PRAGMA table_info(${spec.name})`),
      );
      if (info.length > 0) columns.set(spec.name, new Set(info.map((c) => c.name)));
    }
    return columns;
  } finally {
    database.client.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const latest = readSchemaVersion(migrationsFolder);
const current = await sample();
mkdirSync(fixturesDir, { recursive: true });
for (let version = 1; version <= latest; version++) {
  const columns = await schemaAt(version);
  const bytes = rewriteBackup(current, FIXTURE_KEY, ({ tables, manifest }) => {
    manifest.schema_version = version;
    for (const name of Object.keys(tables)) {
      const known = columns.get(name);
      if (!known) {
        delete tables[name];
        continue;
      }
      for (const row of tables[name] ?? []) {
        for (const property of Object.keys(row))
          if (!known.has(toColumn(property))) delete row[property];
      }
    }
  });
  writeFileSync(fixturePath(version), bytes);
  console.log(`schema-${version}.zip: ${bytes.length} bytes`);
}
