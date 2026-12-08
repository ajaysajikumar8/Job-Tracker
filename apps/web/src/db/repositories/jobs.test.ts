import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applications,
  jobPostingHistory,
  jobPostings,
  profile,
  reminderDismissals,
  stageHistory,
} from "../schema";
import { seedLookups } from "../seed/seed";
import { createTestDb } from "../testing";
import {
  type JobInput,
  jobInputSchema,
  profileInputSchema,
  stageChangeInputSchema,
} from "../validation";
import { changeStage } from "./applications";
import { getDashboard } from "./dashboard";
import { setEligibilityOverride } from "./eligibility";
import {
  createJob,
  deleteJob,
  describeJobDeletion,
  getJob,
  getJobChain,
  listJobHistory,
  listJobs,
  listOrganizations,
  repostJob,
  updateJob,
} from "./jobs";
import { saveProfile } from "./profile";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seedLookups(t);
});
afterEach(() => t.cleanup());

const base: JobInput = {
  sector_type: "GOVERNMENT",
  organization: "Kerala PSC",
  title: "Junior Assistant",
};
const parse = (input: Partial<JobInput> = {}) => jobInputSchema.parse({ ...base, ...input });
const ageCriteria = (max: number) => ({
  schema_version: 1 as const,
  age: { max, as_on: "2026-01-01" },
});
const setProfile = (dob: string) =>
  saveProfile(
    t.db,
    profileInputSchema.parse({
      demographics: { dob, category: "cat:obc", domicile_region: "reg:kerala" },
      professional: { years_of_experience: 1 },
    }),
  );

describe("jobInputSchema", () => {
  it("turns blank optional fields into undefined and trims text", () => {
    const job = parse({
      organization: "  Kerala PSC ",
      work_model: "" as never,
      deadline_on: "",
      deadline_time: "",
      source_url: "",
      description_text: "   ",
      criteria_note: "",
    });
    expect(job).toMatchObject({ organization: "Kerala PSC" });
    expect(job.work_model).toBeUndefined();
    expect(job.deadline_on).toBeUndefined();
    expect(job.source_url).toBeUndefined();
    expect(job.description_text).toBeUndefined();
    expect(job.criteria_note).toBeUndefined();
  });

  it("accepts the full set of fields", () => {
    const job = parse({
      work_model: "hybrid",
      vacancies: 12,
      deadline_on: "2026-03-15",
      deadline_time: "17:00",
      source_url: "https://example.org/notice.pdf",
      description_text: "Pasted text",
      criteria_note: "Not above 30",
      eligibility_criteria: ageCriteria(30),
    });
    expect(job.eligibility_criteria?.age?.max).toBe(30);
  });

  it.each([
    ["javascript:alert(1)"],
    ["data:text/html,<script>1</script>"],
    ["ftp://example.org/x"],
    ["example.org/notice"],
    ["not a url"],
  ])("rejects the source URL %s", (source_url) => {
    expect(jobInputSchema.safeParse({ ...base, source_url }).success).toBe(false);
  });

  it("rejects bad fields", () => {
    for (const bad of [
      { organization: "  " },
      { title: "" },
      { vacancies: -1 },
      { vacancies: 1.5 },
      { vacancies: Number.NaN },
      { deadline_on: "15/03/2026" },
      { deadline_time: "5pm", deadline_on: "2026-03-15" },
      { work_model: "office" },
      { sector_type: "OTHER" },
      { description_text: "x".repeat(50_001) },
      { source_url: `https://example.org/${"a".repeat(2000)}` },
      { vacancy_breakdown: { "cat:obc": -1 } },
      { vacancy_breakdown: { "cat:obc": 1.5 } },
      { vacancy_breakdown: { "cat:obc": 10_000_001 } },
      { vacancy_breakdown: { obc: 4 } },
      { vacancy_breakdown: { "cat:OBC": 4 } },
      { vacancy_breakdown: { "cat:obc": "4" } },
    ]) {
      expect(jobInputSchema.safeParse({ ...base, ...bad }).success).toBe(false);
    }
  });

  it("rejects a time without a date, keeping and replacing criteria together, and unknown fields", () => {
    expect(jobInputSchema.safeParse({ ...base, deadline_time: "17:00" }).success).toBe(false);
    expect(
      jobInputSchema.safeParse({
        ...base,
        keep_criteria: true,
        eligibility_criteria: ageCriteria(30),
      }).success,
    ).toBe(false);
    expect(jobInputSchema.safeParse({ ...base, source_type: "SCRAPER" }).success).toBe(false);
  });

  it("drops eligibility criteria on a private job", () => {
    const withCriteria = parse({ sector_type: "PRIVATE", eligibility_criteria: ageCriteria(30) });
    expect(withCriteria.eligibility_criteria).toBeUndefined();
    const kept = parse({ sector_type: "PRIVATE", keep_criteria: true });
    expect(kept.keep_criteria).toBeUndefined();
  });
});

describe("createJob", () => {
  it("creates the posting, an application at DISCOVERED, the first stage row and a verdict", async () => {
    await setProfile("1994-06-15");
    const { jobId, applicationId } = await createJob(
      t.db,
      parse({ eligibility_criteria: ageCriteria(30) }),
      5000,
    );

    const job = await getJob(t.db, jobId);
    expect(job).toMatchObject({
      sector: "GOVERNMENT",
      organization: "Kerala PSC",
      title: "Junior Assistant",
      workModel: null,
      criteriaUnreadable: false,
      application: { id: applicationId, stage: "DISCOVERED", eligibilityStatus: "ineligible" },
    });
    expect(job?.criteria?.age?.max).toBe(30);
    expect(job?.application.result?.status).toBe("ineligible");
    expect(job?.application.evaluatedAt).toBe(5000);

    const history = await t.db.select().from(stageHistory);
    expect(history).toEqual([
      expect.objectContaining({
        applicationId,
        fromStage: null,
        toStage: "DISCOVERED",
        changedAt: 5000,
      }),
    ]);
  });

  it("stores the source type as MANUAL", async () => {
    const { jobId } = await createJob(t.db, parse());
    const [row] = await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId));
    expect(row?.sourceType).toBe("MANUAL");
  });

  it("creates nothing when the verdict step fails after the rows were written", async () => {
    // A stored profile that no longer matches its schema makes the recompute throw.
    await t.db.insert(profile).values({ id: 1, manualDemographics: { dob: "not-a-date" } });
    await expect(
      createJob(t.db, parse({ eligibility_criteria: ageCriteria(30) })),
    ).rejects.toThrow();
    expect(await t.db.select().from(jobPostings)).toEqual([]);
    expect(await t.db.select().from(applications)).toEqual([]);
    expect(await t.db.select().from(stageHistory)).toEqual([]);
  });

  it("leaves a private job, or a job with no criteria, not evaluated", async () => {
    const { jobId } = await createJob(
      t.db,
      parse({ sector_type: "PRIVATE", eligibility_criteria: ageCriteria(30) }),
    );
    const job = await getJob(t.db, jobId);
    expect(job?.criteria).toBeNull();
    expect(job?.application.eligibilityStatus).toBe("not_evaluated");
  });
});

describe("updateJob", () => {
  it("changes the fields, clears the ones left blank, and recomputes the verdict", async () => {
    await setProfile("1994-06-15");
    const { jobId } = await createJob(
      t.db,
      parse({ vacancies: 5, deadline_on: "2026-03-15", eligibility_criteria: ageCriteria(30) }),
    );
    const result = await updateJob(
      t.db,
      jobId,
      parse({ title: "Senior Assistant", eligibility_criteria: ageCriteria(40) }),
      9000,
    );
    expect(result).toMatchObject({ ok: true });

    const job = await getJob(t.db, jobId);
    expect(job).toMatchObject({
      title: "Senior Assistant",
      vacancies: null,
      deadlineOn: null,
      updatedAt: 9000,
      application: { eligibilityStatus: "eligible", evaluatedAt: 9000 },
    });
  });

  it("returns not_found for an unknown job and sector_locked for a different sector", async () => {
    expect(await updateJob(t.db, "missing", parse())).toEqual({ ok: false, reason: "not_found" });
    const { jobId } = await createJob(t.db, parse());
    expect(await updateJob(t.db, jobId, parse({ sector_type: "PRIVATE" }))).toEqual({
      ok: false,
      reason: "sector_locked",
    });
  });

  it("keeps unreadable stored criteria when asked to, and removes criteria when left out", async () => {
    const { jobId } = await createJob(t.db, parse({ eligibility_criteria: ageCriteria(30) }));
    await t.db
      .update(jobPostings)
      .set({ eligibilityCriteria: { schema_version: 2, from: "a newer release" } })
      .where(eq(jobPostings.id, jobId));
    expect((await getJob(t.db, jobId))?.criteriaUnreadable).toBe(true);

    await updateJob(t.db, jobId, parse({ keep_criteria: true, title: "Renamed" }));
    const [kept] = await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId));
    expect(kept?.eligibilityCriteria).toEqual({ schema_version: 2, from: "a newer release" });
    expect(kept?.title).toBe("Renamed");

    await updateJob(t.db, jobId, parse());
    expect(await getJob(t.db, jobId)).toMatchObject({ criteria: null, criteriaUnreadable: false });
  });

  it("never touches an override", async () => {
    await setProfile("1994-06-15");
    const { jobId, applicationId } = await createJob(
      t.db,
      parse({ eligibility_criteria: ageCriteria(30) }),
    );
    await setEligibilityOverride(t.db, applicationId, {
      override: "eligible",
      note: "Notice says 33",
    });
    await updateJob(t.db, jobId, parse({ eligibility_criteria: ageCriteria(30), title: "Edited" }));
    expect((await getJob(t.db, jobId))?.application).toMatchObject({
      eligibilityStatus: "ineligible",
      override: "eligible",
      overrideNote: "Notice says 33",
    });
  });
});

describe("getJob", () => {
  it("is undefined for an unknown id", async () => {
    expect(await getJob(t.db, "missing")).toBeUndefined();
  });

  it("returns a job with no stored result as a null result", async () => {
    const { jobId } = await createJob(t.db, parse());
    expect((await getJob(t.db, jobId))?.application.result).toBeNull();
  });
});

describe("deleting a job", () => {
  it("removes the application, its stage changes and the posting history, and nothing else", async () => {
    const keep = await createJob(t.db, parse({ title: "Keep me" }));
    const { jobId, applicationId } = await createJob(t.db, parse());
    await t.db.insert(stageHistory).values({
      applicationId,
      fromStage: "DISCOVERED",
      toStage: "APPLIED",
      changedAt: 2,
    });
    await t.db.insert(jobPostingHistory).values({
      jobId,
      field: "deadline_on",
      oldValue: '"2026-03-15"',
      newValue: '"2026-04-15"',
      changedAt: 3,
    });

    expect(await describeJobDeletion(t.db, jobId)).toEqual({
      organization: "Kerala PSC",
      title: "Junior Assistant",
      stageChanges: 2,
      postingChanges: 1,
    });
    expect(await deleteJob(t.db, jobId)).toBe(true);

    expect(await getJob(t.db, jobId)).toBeUndefined();
    expect(
      await t.db.select().from(applications).where(eq(applications.id, applicationId)),
    ).toEqual([]);
    expect(await t.db.select().from(jobPostingHistory)).toEqual([]);
    const remaining = await t.db.select().from(stageHistory);
    expect(remaining.map((r) => r.applicationId)).toEqual([keep.applicationId]);
  });

  it("removes the reminder dismissals that name the job or its application, and only those", async () => {
    const gone = await createJob(t.db, parse());
    const kept = await createJob(t.db, parse({ title: "Other" }));
    await t.db.insert(reminderDismissals).values([
      { type: "deadline_24h", subject: gone.jobId, triggerKey: "2026-03-15Tend" },
      { type: "verdict_changed", subject: gone.applicationId, triggerKey: "4000" },
      { type: "deadline_24h", subject: kept.jobId, triggerKey: "2026-03-15Tend" },
      { type: "followup_group", subject: "followups", triggerKey: "abc" },
    ]);
    await deleteJob(t.db, gone.jobId);
    const left = await t.db.select().from(reminderDismissals);
    expect(left.map((d) => d.subject).sort()).toEqual([kept.jobId, "followups"].sort());
  });

  it("describes and deletes an unknown job as nothing", async () => {
    expect(await describeJobDeletion(t.db, "missing")).toBeUndefined();
    expect(await deleteJob(t.db, "missing")).toBe(false);
  });
});

describe("listOrganizations", () => {
  it("lists earlier organisations once each, ignoring case and spacing", async () => {
    await createJob(t.db, parse({ organization: "Kerala PSC" }));
    await createJob(t.db, parse({ organization: "kerala psc " }));
    await createJob(t.db, parse({ organization: "Infosys", sector_type: "PRIVATE" }));
    expect(await listOrganizations(t.db)).toEqual(["Infosys", "Kerala PSC"]);
  });

  it("is empty before any job exists", async () => {
    expect(await listOrganizations(t.db)).toEqual([]);
  });
});

describe("listJobs", () => {
  it("lists one sector, soonest deadline first and undated jobs last", async () => {
    await createJob(t.db, parse({ title: "Undated" }));
    await createJob(t.db, parse({ title: "Later", deadline_on: "2026-05-01" }));
    await createJob(t.db, parse({ title: "Sooner", deadline_on: "2026-03-01" }));
    await createJob(t.db, parse({ title: "Other sector", sector_type: "PRIVATE" }));

    const rows = await listJobs(t.db, "GOVERNMENT");
    expect(rows.map((r) => r.title)).toEqual(["Sooner", "Later", "Undated"]);
    expect(rows[0]).toMatchObject({
      organization: "Kerala PSC",
      stage: "DISCOVERED",
      eligibilityStatus: "not_evaluated",
    });
    expect((await listJobs(t.db, "PRIVATE")).map((r) => r.title)).toEqual(["Other sector"]);
  });

  it("shows the override in place of the engine's verdict", async () => {
    await setProfile("1994-06-15");
    const { applicationId } = await createJob(
      t.db,
      parse({ eligibility_criteria: ageCriteria(30) }),
    );
    const verdict = async () => (await listJobs(t.db, "GOVERNMENT"))[0]?.eligibilityStatus;

    await setEligibilityOverride(t.db, applicationId, { override: "eligible", note: "Notice" });
    expect(await verdict()).toBe("eligible");

    await setEligibilityOverride(t.db, applicationId, { override: null });
    expect(await verdict()).toBe("ineligible");
  });
});

describe("vacancy breakdown", () => {
  const breakdown = { "cat:gen": 3, "cat:obc": 2, "special:pwbd": 1 };
  const stored = async (jobId: string) =>
    (await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId)))[0]?.vacancyBreakdown;
  const history = (jobId: string) =>
    t.db.select().from(jobPostingHistory).where(eq(jobPostingHistory.jobId, jobId));

  it("is stored with the job and read back as it was entered", async () => {
    const { jobId } = await createJob(t.db, parse({ vacancy_breakdown: breakdown }));
    expect(await stored(jobId)).toEqual(breakdown);
  });

  it("comes back from the job view and the list", async () => {
    const { jobId } = await createJob(t.db, parse({ vacancy_breakdown: breakdown }));
    expect((await getJob(t.db, jobId))?.vacancyBreakdown).toEqual(breakdown);
    expect((await listJobs(t.db, "GOVERNMENT"))[0]?.vacancyBreakdown).toEqual(breakdown);
  });

  it("reads an unreadable stored value as none, and an edit leaves it in place", async () => {
    const { jobId } = await createJob(t.db, parse());
    const broken = { obc: "many" };
    await t.db
      .update(jobPostings)
      .set({ vacancyBreakdown: broken })
      .where(eq(jobPostings.id, jobId));
    expect((await getJob(t.db, jobId))?.vacancyBreakdown).toBeNull();
    await updateJob(t.db, jobId, parse({ title: "Another title" }));
    expect(await stored(jobId)).toEqual(broken);
  });

  it("is null when none is given, and when an empty one is saved", async () => {
    const { jobId } = await createJob(t.db, parse());
    expect(await stored(jobId)).toBeNull();
    const other = await createJob(t.db, parse({ vacancy_breakdown: {} }));
    expect(await stored(other.jobId)).toBeNull();
  });

  it("is dropped on a private job", async () => {
    const { jobId } = await createJob(
      t.db,
      parse({ sector_type: "PRIVATE", vacancy_breakdown: breakdown }),
    );
    expect(await stored(jobId)).toBeNull();
  });

  it("is kept when an edit leaves it out, as a source update does", async () => {
    const { jobId } = await createJob(t.db, parse({ vacancy_breakdown: breakdown }), 1000);
    const result = await updateJob(t.db, jobId, parse({ vacancies: 9 }), 2000);
    expect(result).toEqual({ ok: true, changed: ["vacancies"] });
    expect(await stored(jobId)).toEqual(breakdown);
  });

  it("is changed or cleared by an edit that sends it, with one history row", async () => {
    const { jobId } = await createJob(t.db, parse({ vacancy_breakdown: breakdown }), 1000);
    const changed = { ...breakdown, "cat:obc": 4 };
    expect(await updateJob(t.db, jobId, parse({ vacancy_breakdown: changed }), 2000)).toEqual({
      ok: true,
      changed: ["vacancy_breakdown"],
    });
    expect(await stored(jobId)).toEqual(changed);

    expect(await updateJob(t.db, jobId, parse({ vacancy_breakdown: {} }), 3000)).toEqual({
      ok: true,
      changed: ["vacancy_breakdown"],
    });
    expect(await stored(jobId)).toBeNull();
    expect((await history(jobId)).map((row) => row.field)).toEqual([
      "vacancy_breakdown",
      "vacancy_breakdown",
    ]);
  });

  it("does not count the same breakdown, in another key order, as a change", async () => {
    const { jobId } = await createJob(t.db, parse({ vacancy_breakdown: breakdown }), 1000);
    const reordered = { "special:pwbd": 1, "cat:obc": 2, "cat:gen": 3 };
    expect(await updateJob(t.db, jobId, parse({ vacancy_breakdown: reordered }), 2000)).toEqual({
      ok: true,
      changed: [],
    });
  });

  it("starts fresh on a re-apply, like the vacancy total", async () => {
    const { jobId, applicationId } = await createJob(
      t.db,
      parse({ vacancies: 6, vacancy_breakdown: breakdown }),
    );
    await changeStage(
      t.db,
      applicationId,
      stageChangeInputSchema.parse({ to: "REJECTED", rejection_reason: "rejected" }),
    );
    const result = await repostJob(t.db, jobId);
    if (!result.ok) throw new Error("repost failed");
    expect(await stored(result.jobId)).toBeNull();
  });
});

describe("corrigendum history", () => {
  const history = (jobId: string) =>
    t.db.select().from(jobPostingHistory).where(eq(jobPostingHistory.jobId, jobId));
  const create = (extra: Partial<JobInput> = {}) =>
    createJob(t.db, parse({ vacancies: 5, deadline_on: "2026-03-15", ...extra }), 1000);

  it("writes one row per changed field, sharing one timestamp, with old and new as JSON text", async () => {
    const { jobId } = await create();
    const result = await updateJob(
      t.db,
      jobId,
      parse({ title: "Senior Assistant", vacancies: 8, deadline_on: "2026-04-15" }),
      5000,
    );
    expect(result).toEqual({ ok: true, changed: ["title", "vacancies", "deadline_on"] });

    const rows = await history(jobId);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.changedAt))).toEqual(new Set([5000]));
    expect(rows.find((r) => r.field === "deadline_on")).toMatchObject({
      oldValue: '"2026-03-15"',
      newValue: '"2026-04-15"',
    });
    expect(rows.find((r) => r.field === "vacancies")).toMatchObject({
      oldValue: "5",
      newValue: "8",
    });
  });

  it("writes nothing for an unchanged save, and does not touch updated_at", async () => {
    const { jobId } = await create();
    const before = await getJob(t.db, jobId);
    const result = await updateJob(
      t.db,
      jobId,
      parse({ vacancies: 5, deadline_on: "2026-03-15" }),
      9000,
    );
    expect(result).toEqual({ ok: true, changed: [] });
    expect(await history(jobId)).toEqual([]);
    expect((await getJob(t.db, jobId))?.updatedAt).toBe(before?.updatedAt);
  });

  it("treats blank and absent as the same, and records clearing and setting as null values", async () => {
    const { jobId } = await create();
    await updateJob(t.db, jobId, parse({ deadline_on: "2026-03-15", vacancies: undefined }), 2000);
    await updateJob(t.db, jobId, parse({ deadline_on: "2026-03-15", vacancies: 3 }), 3000);
    await updateJob(
      t.db,
      jobId,
      parse({ deadline_on: "2026-03-15", vacancies: 3, source_url: "" }),
      4000,
    );

    const rows = (await history(jobId)).sort((a, b) => a.changedAt - b.changedAt);
    expect(rows.map((r) => [r.field, r.oldValue, r.newValue])).toEqual([
      ["vacancies", "5", null],
      ["vacancies", null, "3"],
    ]);
  });

  it("records a criteria change but not a re-ordering of the same criteria", async () => {
    const { jobId } = await create({ eligibility_criteria: ageCriteria(30) });
    const reordered = { age: { as_on: "2026-01-01", max: 30 }, schema_version: 1 as const };
    await updateJob(
      t.db,
      jobId,
      parse({ vacancies: 5, deadline_on: "2026-03-15", eligibility_criteria: reordered }),
      2000,
    );
    expect(await history(jobId)).toEqual([]);

    await updateJob(
      t.db,
      jobId,
      parse({ vacancies: 5, deadline_on: "2026-03-15", eligibility_criteria: ageCriteria(33) }),
      3000,
    );
    expect((await history(jobId)).map((r) => r.field)).toEqual(["eligibility_criteria"]);
  });

  it("does not record criteria that were kept as they were", async () => {
    const { jobId } = await create();
    await t.db
      .update(jobPostings)
      .set({ eligibilityCriteria: { schema_version: 2 } })
      .where(eq(jobPostings.id, jobId));
    await updateJob(
      t.db,
      jobId,
      parse({ vacancies: 5, deadline_on: "2026-03-15", keep_criteria: true }),
      2000,
    );
    expect(await history(jobId)).toEqual([]);
  });

  it("writes no history for a job that is missing or in another sector", async () => {
    const { jobId } = await create();
    await updateJob(t.db, jobId, parse({ sector_type: "PRIVATE", title: "Other" }));
    await updateJob(t.db, "missing", parse());
    expect(await t.db.select().from(jobPostingHistory)).toEqual([]);
  });

  it("rolls the edit and its history back together when the verdict step fails", async () => {
    const { jobId } = await create({ eligibility_criteria: ageCriteria(30) });
    await t.db.insert(profile).values({ id: 1, manualDemographics: { dob: "not-a-date" } });
    await expect(
      updateJob(
        t.db,
        jobId,
        parse({
          title: "Changed",
          vacancies: 5,
          deadline_on: "2026-03-15",
          eligibility_criteria: ageCriteria(30),
        }),
      ),
    ).rejects.toThrow();
    expect(await history(jobId)).toEqual([]);
    expect((await getJob(t.db, jobId))?.title).toBe("Junior Assistant");
  });

  it("lists a job's history newest first", async () => {
    const { jobId } = await create();
    await updateJob(t.db, jobId, parse({ vacancies: 6, deadline_on: "2026-03-15" }), 2000);
    await updateJob(
      t.db,
      jobId,
      parse({ vacancies: 6, deadline_on: "2026-04-15", title: "Renamed" }),
      3000,
    );
    const list = await listJobHistory(t.db, jobId);
    expect(list.map((r) => [r.changedAt, r.field])).toEqual([
      [3000, "deadline_on"],
      [3000, "title"],
      [2000, "vacancies"],
    ]);
    expect(await listJobHistory(t.db, "missing")).toEqual([]);
  });
});

describe("re-apply", () => {
  const reject = (applicationId: string, now = 2000) =>
    changeStage(
      t.db,
      applicationId,
      stageChangeInputSchema.parse({ to: "REJECTED", rejection_reason: "rejected" }),
      now,
    );
  const row = async (jobId: string) =>
    (await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId)))[0];
  const chainOf = async (jobId: string) =>
    (await getJobChain(t.db, jobId)).earlier.map((a) => a.jobId);

  /** A rejected posting that has every copyable and every non-copyable field set. */
  async function rejectedPosting(extra: Partial<JobInput> = {}) {
    const created = await createJob(
      t.db,
      parse({
        work_model: "hybrid",
        vacancies: 12,
        deadline_on: "2026-03-15",
        deadline_time: "17:00",
        source_url: "https://example.org/notice",
        description_text: "Pasted notice",
        criteria_note: "Not above 30",
        eligibility_criteria: ageCriteria(30),
        ...extra,
      }),
    );
    await reject(created.applicationId);
    return created;
  }

  it("copies the role and criteria, starts the dates fresh, and links to the rejected posting", async () => {
    await setProfile("1998-06-15");
    const first = await rejectedPosting();
    const result = await repostJob(t.db, first.jobId, 5000);
    if (!result.ok) throw new Error("repost failed");

    expect(await row(result.jobId)).toMatchObject({
      repostedFromJobId: first.jobId,
      sourceType: "MANUAL",
      sectorType: "GOVERNMENT",
      organization: "Kerala PSC",
      title: "Junior Assistant",
      workModel: "hybrid",
      descriptionText: "Pasted notice",
      criteriaNote: "Not above 30",
      eligibilityCriteria: ageCriteria(30),
      vacancies: null,
      deadlineOn: null,
      deadlineTime: null,
      sourceUrl: null,
      embedding: null,
    });
    const job = await getJob(t.db, result.jobId);
    expect(job?.application).toMatchObject({
      id: result.applicationId,
      stage: "DISCOVERED",
      eligibilityStatus: "eligible", // its own verdict, computed from the copied criteria
      evaluatedAt: 5000,
    });
    const trail = await t.db
      .select()
      .from(stageHistory)
      .where(eq(stageHistory.applicationId, result.applicationId));
    expect(trail).toEqual([
      expect.objectContaining({ fromStage: null, toStage: "DISCOVERED", changedAt: 5000 }),
    ]);
    // The old posting and its rejection are untouched.
    expect((await getJob(t.db, first.jobId))?.application.stage).toBe("REJECTED");
  });

  it("works for a posting with no criteria, and for a private one", async () => {
    const privateJob = await createJob(t.db, parse({ sector_type: "PRIVATE" }));
    await reject(privateJob.applicationId);
    const result = await repostJob(t.db, privateJob.jobId);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect((await getJob(t.db, result.jobId))?.application.eligibilityStatus).toBe(
        "not_evaluated",
      );
    }
  });

  it("is offered only on a rejected posting that exists", async () => {
    const open = await createJob(t.db, parse());
    expect(await repostJob(t.db, open.jobId)).toEqual({ ok: false, reason: "not_rejected" });
    expect(await repostJob(t.db, "missing")).toEqual({ ok: false, reason: "not_found" });
    expect(await t.db.select().from(jobPostings)).toHaveLength(1);
  });

  it("cannot be done twice for the same posting, even on a double submit", async () => {
    const first = await rejectedPosting();
    const [a, b] = await Promise.all([repostJob(t.db, first.jobId), repostJob(t.db, first.jobId)]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect([a, b].find((r) => !r.ok)).toEqual({ ok: false, reason: "already_reposted" });
    expect(await repostJob(t.db, first.jobId)).toEqual({ ok: false, reason: "already_reposted" });
    expect(await t.db.select().from(jobPostings)).toHaveLength(2);
  });

  it("the unique index refuses a second successor even when the check is bypassed", async () => {
    const first = await rejectedPosting();
    const result = await repostJob(t.db, first.jobId);
    expect(result.ok).toBe(true);
    await expect(
      t.db.insert(jobPostings).values({
        sourceType: "MANUAL",
        sectorType: "GOVERNMENT",
        organization: "X",
        title: "Y",
        repostedFromJobId: first.jobId,
      }),
    ).rejects.toThrow();
  });

  it("gives the new posting its own deadline reminder", async () => {
    const first = await rejectedPosting({ deadline_on: "2026-03-15" });
    const result = await repostJob(t.db, first.jobId);
    if (!result.ok) throw new Error("repost failed");
    await updateJob(
      t.db,
      result.jobId,
      parse({
        deadline_on: "2026-06-01",
        deadline_time: "17:00",
        eligibility_criteria: ageCriteria(30),
      }),
    );
    const { reminders } = await getDashboard(t.db, new Date(2026, 5, 1, 12, 0));
    expect(reminders.map((r) => [r.type, r.subject])).toEqual([["deadline_24h", result.jobId]]);
  });

  describe("the chain", () => {
    /** A -> B -> C, A and B rejected. */
    async function threeAttempts() {
      const a = await rejectedPosting({ title: "Attempt A" });
      const b = await repostJob(t.db, a.jobId);
      if (!b.ok) throw new Error("repost failed");
      await reject(b.applicationId, 3000);
      const c = await repostJob(t.db, b.jobId);
      if (!c.ok) throw new Error("repost failed");
      return { a: a.jobId, b: b.jobId, c: c.jobId };
    }

    it("lists the earlier attempts oldest first, with how each ended, and the successor", async () => {
      const { a, b, c } = await threeAttempts();
      const chain = await getJobChain(t.db, c);
      expect(chain.earlier.map((x) => [x.jobId, x.stage, x.rejectionReason])).toEqual([
        [a, "REJECTED", "rejected"],
        [b, "REJECTED", "rejected"],
      ]);
      expect(chain.next).toBeNull();
      expect((await getJobChain(t.db, b)).next).toBe(c);
      expect(await chainOf(a)).toEqual([]);
    });

    it("deleting the middle posting keeps the chain intact", async () => {
      const { a, b, c } = await threeAttempts();
      expect(await deleteJob(t.db, b)).toBe(true);
      expect((await row(c))?.repostedFromJobId).toBe(a);
      expect(await chainOf(c)).toEqual([a]);
      expect((await getJobChain(t.db, a)).next).toBe(c);
    });

    it("deleting the first posting makes the next one the start, and deleting the last frees the previous", async () => {
      const { a, b, c } = await threeAttempts();
      await deleteJob(t.db, a);
      expect((await row(b))?.repostedFromJobId).toBeNull();
      expect(await chainOf(c)).toEqual([b]);

      await deleteJob(t.db, c);
      expect((await getJobChain(t.db, b)).next).toBeNull();
      expect((await repostJob(t.db, b)).ok).toBe(true); // b can be reposted again
    });

    it("deleting a posting that is not in a chain changes nothing else", async () => {
      const { c } = await threeAttempts();
      const lone = await createJob(t.db, parse({ title: "Lone" }));
      expect(await deleteJob(t.db, lone.jobId)).toBe(true);
      expect(await chainOf(c)).toHaveLength(2);
    });

    it("stops at a cycle in damaged data instead of looping forever", async () => {
      const { a, c } = await threeAttempts();
      await t.db.update(jobPostings).set({ repostedFromJobId: c }).where(eq(jobPostings.id, a));
      const earlier = await chainOf(c);
      expect(earlier.length).toBeGreaterThan(0);
      expect(earlier.length).toBeLessThanOrEqual(100);
    });
  });
});
