import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
  refCategories,
  refDisciplines,
  refQualificationLevels,
  refRegions,
  reminderDismissals,
  revisionLog,
  settings,
  stageHistory,
  syllabusNodes,
  tasks,
} from "./schema";
import {
  backlogCandidateSchema,
  eligibilityCriteriaSchema,
  eligibilityResultSchema,
  manualDemographicsSchema,
  revisionEntriesSchema,
  schemas,
} from "./validation";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

let dir: string;
let database: Database;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jat-zod-"));
  database = await openDatabase({
    path: join(dir, "app.db"),
    key: randomBytes(32).toString("hex"),
    create: true,
  });
  await migrate(database.db, { migrationsFolder });
});

afterEach(() => {
  database.client.close();
  rmSync(dir, { recursive: true, force: true });
});

const criteria = {
  schema_version: 1 as const,
  age: {
    max: 30,
    limits: [
      { category: "cat:obc", max: 33 },
      { flags: ["special:pwbd"], max: 40 },
    ],
    as_on: "2026-01-01",
    as_on_basis: "last_date" as const,
  },
  qualifications: {
    options: [
      { min_level: "lvl:bachelor", disciplines: ["disc:cs"], must_be_completed_by: "2026-06-30" },
    ],
  },
  domicile: { allowed_regions: ["reg:kl"] },
  allowed_categories: ["cat:obc", "cat:gen"],
  manual_checks: ["Height 165 cm"],
};

const result = {
  status: "ineligible" as const,
  checks: [
    {
      check: "age" as const,
      status: "fail" as const,
      code: "AGE_ABOVE_MAX",
      message: "Age 31 is above the limit of 30",
      detail: { age: 31, effective_max: 30 },
    },
  ],
  manual_checks: [],
  warnings: ["several limits matched you"],
  engine_version: 1,
};

const vector = Array.from({ length: 768 }, (_, i) => Math.sin(i));

/** Insert, read back, parse with the select schema: the row must survive the trip. */
async function roundTrip<T extends keyof typeof schemas>(
  name: T,
  // biome-ignore lint/suspicious/noExplicitAny: one helper for all 13 tables
  table: any,
  input: Record<string, unknown>,
) {
  const insert = schemas[name].insert.parse(input);
  await database.db.insert(table).values(insert);
  const [row] = await database.db.select().from(table);
  const parsed = schemas[name].select.parse(row);
  expect(parsed).toEqual(row);
  return row as Record<string, unknown>;
}

describe("every table survives insert → read → parse", () => {
  it("files and profile", async () => {
    const file = await roundTrip("files", files, {
      kind: "resume",
      mime: "application/pdf",
      size: 3,
      sha256: "abc",
      content: Buffer.from("abc"),
    });
    const row = await roundTrip("profile", profile, {
      id: 1,
      manualDemographics: {
        dob: "1994-06-15",
        category: "cat:obc",
        flags: ["special:pwbd"],
        domicile_region: "reg:kl",
      },
      manualProfessionalData: {
        qualifications: [
          {
            level: "lvl:bachelor",
            discipline: "disc:cs",
            status: "completed",
            completed_on: "2016-05-30",
          },
        ],
        skills: ["TypeScript"],
        years_of_experience: 4,
      },
      resumeFileId: file.id,
      embedding: vector,
      embeddingModel: "nomic-embed-text",
    });
    expect((row.manualDemographics as { dob: string }).dob).toBe("1994-06-15");
    expect(row.embedding).toHaveLength(768);
  });

  it("job postings, applications and both histories", async () => {
    const job = await roundTrip("jobPostings", jobPostings, {
      sourceType: "MANUAL",
      sectorType: "GOVERNMENT",
      organization: "Kerala PSC",
      title: "Clerk",
      workModel: "onsite",
      deadlineOn: "2026-12-15",
      deadlineTime: "17:30",
      otherDates: [{ label: "Exam", on: "2027-02-01" }],
      eligibilityCriteria: criteria,
      extractedSkills: ["typing"],
      embedding: vector,
    });
    expect(job.eligibilityCriteria).toEqual(criteria);

    const app = await roundTrip("applications", applications, {
      jobId: job.id,
      lifecycleStage: "DISCOVERED",
      nextActionDue: "2026-12-01",
      eligibilityStatus: "ineligible",
      eligibilityResult: result,
    });
    expect(app.eligibilityResult).toEqual(result);

    await roundTrip("stageHistory", stageHistory, {
      applicationId: app.id,
      fromStage: null,
      toStage: "DISCOVERED",
      changedAt: 1,
    });
    await roundTrip("jobPostingHistory", jobPostingHistory, {
      jobId: job.id,
      field: "deadline_on",
      oldValue: '"2026-12-15"',
      newValue: '"2026-12-31"',
      changedAt: 1,
    });
  });

  it("settings, tasks and reminder dismissals", async () => {
    const setting = await roundTrip("settings", settings, {
      key: "followup.days",
      value: { applied: 7, interview: 5 },
    });
    expect(setting.value).toEqual({ applied: 7, interview: 5 });
    await roundTrip("tasks", tasks, {
      type: "recompute_eligibility",
      payload: { scope: "all" },
      status: "queued",
      runAfter: 0,
      dedupeKey: "recompute_eligibility:all",
    });
    await roundTrip("reminderDismissals", reminderDismissals, {
      type: "deadline_24h",
      subject: "job-1",
      triggerKey: "2026-12-15",
    });
  });

  it("the four lookup tables", async () => {
    await roundTrip("refCategories", refCategories, {
      key: "cat:obc",
      label: "OBC",
      kind: "reservation",
    });
    await roundTrip("refRegions", refRegions, { key: "reg:kl", name: "Kerala", kind: "state" });
    await roundTrip("refQualificationLevels", refQualificationLevels, {
      key: "lvl:bachelor",
      rank: 4,
      label: "Bachelor's degree",
    });
    await roundTrip("refDisciplines", refDisciplines, {
      key: "disc:cs",
      name: "Computer Science",
      parentKey: null,
    });
  });
});

describe("backlog items", () => {
  it("survive insert → read → parse, with a candidate and as a tombstone", async () => {
    await roundTrip("backlogItems", backlogItems, {
      sourceType: "CLIPPER",
      sourceUrl: "https://example.test/1",
      contentHash: "h1",
      candidate: { organization: "Org", title: "Clerk", deadline_on: "2027-03-15" },
    });
    await roundTrip("backlogItems", backlogItems, {
      sourceType: "SCRAPER",
      sourceUrl: "https://example.test/2",
      contentHash: "h2",
      status: "rejected",
      candidate: null,
    });
  });

  it("accept a candidate with any field missing, and drop keys it does not know", () => {
    expect(backlogCandidateSchema.parse({})).toEqual({});
    expect(backlogCandidateSchema.parse({ title: "Clerk", salary: "high" })).toEqual({
      title: "Clerk",
    });
  });

  it("refuse a candidate with a bad date, an unknown sector or text over the limit", () => {
    expect(backlogCandidateSchema.safeParse({ deadline_on: "15/03/2027" }).success).toBe(false);
    expect(backlogCandidateSchema.safeParse({ sector_type: "NGO" }).success).toBe(false);
    expect(backlogCandidateSchema.safeParse({ title: "x".repeat(301) }).success).toBe(false);
    expect(backlogCandidateSchema.safeParse({ description_text: "x".repeat(50_001) }).success).toBe(
      false,
    );
  });
});

describe("syllabus tables", () => {
  it("survive insert → read → parse", async () => {
    const root = await roundTrip("syllabusNodes", syllabusNodes, {
      title: "Maths",
      notes: "https://example.test/syllabus",
      done: true,
      revisionCount: 2,
      dueOn: "2027-02-01",
    });
    await roundTrip("revisionLog", revisionLog, {
      rootNodeId: root.id as string,
      entries: [{ id: "n1", revisionCount: 1, dueOn: null }],
    });
  });

  it("refuse an empty or overlong title, a bad due date and a log entry with extra keys", () => {
    const insert = schemas.syllabusNodes.insert;
    expect(insert.safeParse({ title: "  " }).success).toBe(false);
    expect(insert.safeParse({ title: "x".repeat(201) }).success).toBe(false);
    expect(insert.safeParse({ title: "Maths", dueOn: "01/02/2027" }).success).toBe(false);
    expect(insert.safeParse({ title: "Maths", dueOn: null, notes: null }).success).toBe(true);
    expect(
      revisionEntriesSchema.safeParse([{ id: "n1", revisionCount: 1, dueOn: null }]).success,
    ).toBe(true);
    expect(
      revisionEntriesSchema.safeParse([{ id: "n1", revisionCount: -1, dueOn: null }]).success,
    ).toBe(false);
    expect(
      revisionEntriesSchema.safeParse([{ id: "n1", revisionCount: 1, dueOn: null, x: 1 }]).success,
    ).toBe(false);
  });
});

describe("bad data is rejected", () => {
  it("a date that is not YYYY-MM-DD", () => {
    expect(manualDemographicsSchema.safeParse({ dob: "15/06/1994" }).success).toBe(false);
    expect(manualDemographicsSchema.safeParse({ dob: "1994-02-30" }).success).toBe(false);
    expect(manualDemographicsSchema.safeParse({ dob: "1994-06-15" }).success).toBe(true);
  });

  it("an unknown key in a JSON object", () => {
    expect(manualDemographicsSchema.safeParse({ nationality: "IN" }).success).toBe(false);
    expect(eligibilityCriteriaSchema.safeParse({ ...criteria, extra: 1 }).success).toBe(false);
  });

  it("criteria with the wrong schema_version or a missing cutoff date", () => {
    expect(eligibilityCriteriaSchema.safeParse({ ...criteria, schema_version: 2 }).success).toBe(
      false,
    );
    expect(
      eligibilityCriteriaSchema.safeParse({ schema_version: 1, age: { max: 30 } }).success,
    ).toBe(false);
  });

  it("an eligibility result with an unknown status", () => {
    expect(eligibilityResultSchema.safeParse({ ...result, status: "maybe" }).success).toBe(false);
  });

  it("an unknown enum value, an empty required text, and a wrong-size embedding", () => {
    const base = {
      sourceType: "MANUAL",
      sectorType: "GOVERNMENT",
      organization: "Org",
      title: "T",
    };
    const insert = schemas.jobPostings.insert;
    expect(insert.safeParse(base).success).toBe(true);
    expect(insert.safeParse({ ...base, sectorType: "OTHER" }).success).toBe(false);
    expect(insert.safeParse({ ...base, deadlineTime: "25:00" }).success).toBe(false);
    expect(insert.safeParse({ ...base, embedding: [1, 2, 3] }).success).toBe(false);
  });

  it("a stored row whose JSON no longer matches fails the select schema", async () => {
    await database.db.insert(settings).values({ key: "k", value: { a: 1 } });
    await database.db.insert(jobPostings).values({
      sourceType: "MANUAL",
      sectorType: "GOVERNMENT",
      organization: "Org",
      title: "T",
      eligibilityCriteria: { schema_version: 99 },
    });
    const [row] = await database.db.select().from(jobPostings);
    expect(schemas.jobPostings.select.safeParse(row).success).toBe(false);
  });
});
