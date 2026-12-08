import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findDuplicateGroups } from "../src/db/repositories/backlog";
import { listDueSubjects } from "../src/db/repositories/revision";
import { applications, backlogItems, jobPostings, profile } from "../src/db/schema";
import { seedLookups } from "../src/db/seed/seed";
import { createTestDb } from "../src/db/testing";
import { checkBreakdown, type VacancyBreakdown } from "../src/jobs/vacancies";
import { DEMO_BACKLOG, DEMO_JOBS } from "./demo-data";
import { buildDemoTracker } from "./demo-tracker";

const TODAY = new Date("2026-11-30T09:00:00.000Z");

let t: Awaited<ReturnType<typeof createTestDb>>;
let ids: Awaited<ReturnType<typeof buildDemoTracker>>;

beforeAll(async () => {
  t = await createTestDb();
  await seedLookups(t);
  ids = await buildDemoTracker(t.db, TODAY);
});
afterAll(() => t.cleanup());

const applicationOf = async (ref: string) => {
  const id = ids.get(ref)?.applicationId as string;
  const [row] = await t.db.select().from(applications).where(eq(applications.id, id));
  return row;
};

describe("the demo tracker", () => {
  it("has 14 government and 22 private jobs, each ref used once", async () => {
    const sectors = await t.db.select({ sector: jobPostings.sectorType }).from(jobPostings);
    expect(sectors.filter((s) => s.sector === "GOVERNMENT")).toHaveLength(14);
    expect(sectors.filter((s) => s.sector === "PRIVATE")).toHaveLength(22);
    expect(new Set(DEMO_JOBS.map((j) => j.ref)).size).toBe(DEMO_JOBS.length);
  });

  it("gives every government job with an expectation that verdict", async () => {
    const wrong: string[] = [];
    for (const job of DEMO_JOBS) {
      if (!job.expect) continue;
      const row = await applicationOf(job.ref);
      if (row?.eligibilityStatus !== job.expect) {
        wrong.push(`${job.ref}: ${row?.eligibilityStatus}, expected ${job.expect}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("has seats by category on three jobs, one of them short of the total", async () => {
    const rows = await t.db.select().from(jobPostings);
    const checks = rows
      .filter((row) => row.vacancyBreakdown !== null)
      .map((row) => checkBreakdown(row.vacancies, row.vacancyBreakdown as VacancyBreakdown).status);
    expect(checks.sort()).toEqual(["matches", "matches", "mismatch"]);
  });

  it("has a study plan with topics due in two subjects", async () => {
    expect((await listDueSubjects(t.db, TODAY)).map(({ title, due }) => ({ title, due }))).toEqual([
      { title: "Programming and data structures", due: 2 },
      { title: "Databases", due: 1 },
    ]);
  });

  it("shows every verdict, an override and a repost chain of three", async () => {
    const rows = await t.db.select().from(applications);
    const statuses = new Set(rows.map((r) => r.eligibilityStatus));
    for (const status of ["eligible", "ineligible", "needs_info"] as const) {
      expect(statuses).toContain(status);
    }
    const override = await applicationOf("g-netadmin");
    expect(override).toMatchObject({
      eligibilityStatus: "ineligible",
      eligibilityOverride: "eligible",
    });
    const chain = await t.db
      .select()
      .from(jobPostings)
      .where(eq(jobPostings.title, "Statistician (IT Cell)"));
    expect(chain).toHaveLength(3);
  });

  it("spreads applications over every stage the demo needs", async () => {
    const stages = new Set((await t.db.select().from(applications)).map((r) => r.lifecycleStage));
    for (const stage of ["DISCOVERED", "APPLIED", "ASSESSMENT", "INTERVIEW", "OFFER", "REJECTED"]) {
      expect(stages).toContain(stage);
    }
  });

  it("builds the profile from the build day, so the age is always 28", async () => {
    const [row] = await t.db.select().from(profile);
    const dob = (row?.manualDemographics as { dob: string } | null)?.dob ?? "";
    const born = new Date(dob);
    const months =
      (TODAY.getUTCFullYear() - born.getUTCFullYear()) * 12 +
      TODAY.getUTCMonth() -
      born.getUTCMonth();
    expect(months).toBe(28 * 12 + 5);
  });

  it("stores a fit score and grounded skills for every private job, and none for government jobs", async () => {
    for (const job of DEMO_JOBS) {
      const [row] = await t.db
        .select({ fit: applications.fitScore, skills: jobPostings.extractedSkills })
        .from(applications)
        .innerJoin(jobPostings, eq(jobPostings.id, applications.jobId))
        .where(eq(applications.id, ids.get(job.ref)?.applicationId as string));
      if (job.sector === "GOVERNMENT") {
        expect(row?.fit, job.ref).toBeNull();
        expect(row?.skills, job.ref).toBeNull();
        continue;
      }
      expect(row?.fit, job.ref).toBe(job.fit);
      expect(row?.skills, job.ref).toEqual(job.skills);
      const text = (job.description ?? "").toLowerCase();
      for (const skill of job.skills ?? [])
        expect(text, `${job.ref}: ${skill}`).toContain(skill.toLowerCase());
    }
  });

  it("leaves invented items from both sources waiting in the Backlog", async () => {
    const rows = await t.db.select().from(backlogItems);
    expect(rows).toHaveLength(DEMO_BACKLOG.length);
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(["pending"]));
    expect(new Set(rows.map((r) => r.sourceType))).toEqual(new Set(["SCRAPER", "CLIPPER"]));
    expect(DEMO_BACKLOG.some((item) => item.deadlineInDays === undefined)).toBe(true);
    for (const row of rows) expect(new URL(row.sourceUrl).hostname).toMatch(/\.example$/);
  });

  it("holds one duplicate pair: a later notice for a tracked job", async () => {
    const groups = await findDuplicateGroups(t.db, TODAY.getTime());
    expect(groups).toHaveLength(1);
    const [item, job] = groups[0]?.members ?? [];
    expect(item).toMatchObject({ kind: "backlog", sourceUrl: DEMO_BACKLOG[0]?.url });
    expect(job).toMatchObject({ kind: "posting", id: ids.get("g-je-cs")?.jobId });
    expect(groups[0]?.pairs).toHaveLength(1);
    expect(groups[0]?.pairs[0]?.update.map((change) => change.field)).toEqual([
      "deadline_on",
      "vacancies",
    ]);
  });

  it("holds no real-looking contact details or links", () => {
    const text = JSON.stringify(DEMO_JOBS);
    const addresses = text.match(/[\w.+-]+@[\w.-]+/g) ?? [];
    expect(addresses.length).toBeGreaterThan(0);
    for (const address of addresses) expect(address).toMatch(/\.example$/);
    expect(text).not.toMatch(/https?:\/\//);
  });
});
