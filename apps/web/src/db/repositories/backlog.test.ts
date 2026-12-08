import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashCandidate } from "../../jobs/intake";
import {
  applications,
  backlogItems,
  jobPostingHistory,
  jobPostings,
  reminderDismissals,
  stageHistory,
  tasks,
} from "../schema";
import { seedLookups } from "../seed/seed";
import { createTestDb } from "../testing";
import { jobInputSchema } from "../validation";
import {
  acceptBacklogItem,
  acceptBacklogItems,
  cleanBacklog,
  countBacklog,
  findDuplicateGroups,
  getBacklogItem,
  ingestToBacklog,
  keepBoth,
  listBacklog,
  rejectBacklogItems,
  updateTrackedFromItem,
} from "./backlog";
import { createJob, updateJob } from "./jobs";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seedLookups(t);
  await t.db.delete(tasks); // seeding queues a recompute; these tests count only what ingest queues
});
afterEach(() => t.cleanup());

const URL_A = "https://jobs.example.test/post/12";
const candidate = {
  sector_type: "GOVERNMENT" as const,
  organization: "Example Commission",
  title: "Clerk",
  deadline_on: "2027-03-15",
};
const ingest = (over: Record<string, unknown> = {}, url = URL_A, now = 1_000) =>
  ingestToBacklog(
    t.db,
    { sourceType: "CLIPPER", sourceUrl: url, candidate: { ...candidate, ...over } },
    now,
  );
const rows = () => t.db.select().from(backlogItems);

describe("a new item", () => {
  it("lands in the Backlog as pending, under its normalised address, with no posting and no AI work", async () => {
    const result = await ingest({}, `${URL_A}/?utm_source=mail#top`);
    expect(result.status).toBe("created");
    expect(await rows()).toEqual([
      expect.objectContaining({
        sourceType: "CLIPPER",
        sourceUrl: URL_A,
        status: "pending",
        candidate: expect.objectContaining({ title: "Clerk" }),
        contentHash: hashCandidate(candidate),
      }),
    ]);
    expect(await t.db.select().from(jobPostings)).toHaveLength(0);
    expect(await t.db.select().from(applications)).toHaveLength(0);
    expect(await t.db.select().from(tasks)).toHaveLength(0);
  });

  it("trims text, drops blanks and unknown keys, and keeps a partial candidate", async () => {
    await ingest({ title: "  Clerk ", organization: "  ", salary: "high", deadline_on: undefined });
    const [row] = await rows();
    expect(row?.candidate).toEqual({ sector_type: "GOVERNMENT", title: "Clerk" });
  });

  it("is refused when the address, the details or the identity are unusable", async () => {
    expect(await ingest({}, "javascript:alert(1)")).toMatchObject({ status: "invalid" });
    expect(await ingest({ deadline_on: "15/03/2027" })).toMatchObject({ status: "invalid" });
    expect(await ingest({ title: " ", organization: "" })).toMatchObject({ status: "invalid" });
    expect(await rows()).toHaveLength(0);
  });
});

describe("the same source again", () => {
  it("is recognised through any form of the address, and changes nothing", async () => {
    await ingest();
    const again = await ingest({}, "https://JOBS.example.test/post/12/?fbclid=1");
    expect(again).toMatchObject({ status: "unchanged", target: "backlog" });
    expect(await rows()).toHaveLength(1);
  });

  it("updates a pending item in place when the notification changed", async () => {
    await ingest();
    const result = await ingest({ deadline_on: "2027-04-30" }, URL_A, 5_000);
    expect(result).toMatchObject({ status: "updated", target: "backlog" });
    const [row] = await rows();
    expect(row).toMatchObject({ updatedAt: 5_000, status: "pending" });
    expect(row?.candidate).toMatchObject({ deadline_on: "2027-04-30" });
    expect(row?.contentHash).toBe(hashCandidate({ ...candidate, deadline_on: "2027-04-30" }));
  });

  const reject = () =>
    t.db
      .update(backlogItems)
      .set({ status: "rejected", candidate: null })
      .where(eq(backlogItems.sourceUrl, URL_A));
  const scrape = (over: Record<string, unknown> = {}) =>
    ingestToBacklog(t.db, {
      sourceType: "SCRAPER",
      sourceUrl: URL_A,
      candidate: { ...candidate, ...over },
    });

  it("stays rejected for a scraper, even when the notification changed", async () => {
    await ingest();
    await reject();
    expect(await scrape()).toMatchObject({ status: "ignored", reason: "rejected" });
    expect(await scrape({ deadline_on: "2027-09-09" })).toMatchObject({
      status: "ignored",
      reason: "rejected",
    });
    const [row] = await rows();
    expect(row).toMatchObject({ status: "rejected", candidate: null });
  });

  it("is brought back by a clip, as a pending item found now", async () => {
    const { id } = (await ingest()) as { id: string };
    await reject();
    expect(await ingest({}, URL_A, 7_000)).toEqual({ status: "restored", id });
    const all = await rows();
    expect(all).toEqual([
      expect.objectContaining({
        status: "pending",
        candidate: expect.objectContaining({ title: "Clerk" }),
        createdAt: 7_000,
      }),
    ]);
  });
});

describe("the extra candidate fields", () => {
  it("are stored, and do not stop a list row being ready or a bulk Accept", async () => {
    const extra = {
      reference: "Advt. 12/2027",
      other_dates: [{ label: "Exam", on: "2027-06-01" }],
    };
    const { id } = (await ingest(extra)) as { id: string };
    const [row] = await rows();
    expect(row?.candidate).toMatchObject(extra);
    expect(await listBacklog(t.db)).toEqual([expect.objectContaining({ id, ready: true })]);
    expect(await acceptBacklogItems(t.db, [id], 2_000)).toEqual([
      expect.objectContaining({ id, status: "accepted" }),
    ]);
  });
});

describe("a notification already in the tracker (corrigendum)", () => {
  const accepted = async () => {
    const data = jobInputSchema.parse({
      ...candidate,
      source_url: URL_A,
      criteria_note: "My own note",
      eligibility_criteria: { schema_version: 1, age: { max: 40, as_on: "2027-01-01" } },
    });
    const job = await createJob(t.db, data, 1_000, {
      sourceType: "CLIPPER",
      contentHash: hashCandidate(candidate),
    });
    await t.db.delete(tasks);
    return job;
  };

  it("records the source on the job it creates", async () => {
    const { jobId } = await accepted();
    const [job] = await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId));
    expect(job).toMatchObject({
      sourceType: "CLIPPER",
      sourceUrl: URL_A,
      contentHash: hashCandidate(candidate),
    });
  });

  it("updates the posting and writes a history row, instead of adding a Backlog item", async () => {
    const { jobId } = await accepted();
    const result = await ingest({ deadline_on: "2027-04-30" }, URL_A, 9_000);
    expect(result).toMatchObject({ status: "updated", target: "posting", id: jobId });
    expect(result.status === "updated" && "changed" in result && result.changed).toEqual([
      "deadline_on",
    ]);

    const [job] = await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId));
    expect(job).toMatchObject({
      deadlineOn: "2027-04-30",
      updatedAt: 9_000,
      contentHash: hashCandidate({ ...candidate, deadline_on: "2027-04-30" }),
      criteriaNote: "My own note",
    });
    expect(job?.eligibilityCriteria).toMatchObject({ age: { max: 40 } });
    const history = await t.db.select().from(jobPostingHistory);
    expect(history).toEqual([
      expect.objectContaining({
        jobId,
        field: "deadline_on",
        oldValue: JSON.stringify("2027-03-15"),
        newValue: JSON.stringify("2027-04-30"),
        changedAt: 9_000,
      }),
    ]);
    expect(await rows()).toHaveLength(0);
  });

  it("keeps the stage the user has moved it to", async () => {
    const { applicationId } = await accepted();
    await t.db
      .update(applications)
      .set({ lifecycleStage: "APPLIED" })
      .where(eq(applications.id, applicationId));
    await ingest({ deadline_on: "2027-04-30" });
    const [app] = await t.db.select().from(applications);
    expect(app?.lifecycleStage).toBe("APPLIED");
    expect(await t.db.select().from(stageHistory)).toHaveLength(1);
  });

  it("does nothing when the source said the same thing", async () => {
    const { jobId } = await accepted();
    expect(await ingest()).toMatchObject({ status: "unchanged", target: "posting", id: jobId });
    expect(await t.db.select().from(jobPostingHistory)).toHaveLength(0);
  });

  it("a hand-entered breakdown of seats survives a corrigendum that changes the vacancy count", async () => {
    const { jobId } = await accepted();
    const breakdown = { "cat:gen": 3, "cat:obc": 2 };
    await t.db
      .update(jobPostings)
      .set({ vacancyBreakdown: breakdown })
      .where(eq(jobPostings.id, jobId));
    const result = await ingest({ vacancies: 40, deadline_on: "2027-04-30" });
    expect(result).toMatchObject({ status: "updated", target: "posting" });
    const [job] = await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId));
    expect(job).toMatchObject({ vacancies: 40, vacancyBreakdown: breakdown });
  });

  it("a corrected title survives a deadline-only corrigendum", async () => {
    const { jobId } = await accepted();
    await t.db
      .update(jobPostings)
      .set({ title: "My corrected title" })
      .where(eq(jobPostings.id, jobId));
    const result = await ingest({
      title: "Their new title",
      description_text: "new text",
      deadline_on: "2027-04-30",
    });
    expect(result).toMatchObject({
      status: "updated",
      target: "posting",
      changed: ["deadline_on"],
    });
    const [job] = await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId));
    expect(job).toMatchObject({
      title: "My corrected title",
      descriptionText: null,
      deadlineOn: "2027-04-30",
      contentHash: hashCandidate({
        ...candidate,
        title: "Their new title",
        description_text: "new text",
        deadline_on: "2027-04-30",
      }),
    });
    const history = await t.db.select().from(jobPostingHistory);
    expect(history.map((h) => h.field)).toEqual(["deadline_on"]);
  });

  it("applies the vacancy count and the deadline time, and nothing when only other fields changed", async () => {
    const { jobId } = await accepted();
    expect(await ingest({ title: "Other title" })).toMatchObject({
      status: "updated",
      target: "posting",
      changed: [],
    });
    expect(await t.db.select().from(jobPostingHistory)).toHaveLength(0);
    const result = await ingest({ vacancies: 25, deadline_time: "17:00" });
    expect(result).toMatchObject({ status: "updated", target: "posting" });
    const [job] = await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId));
    expect(job).toMatchObject({ vacancies: 25, deadlineTime: "17:00", title: "Clerk" });
  });

  it("keeps a corrected date and count when the source did not change them", async () => {
    const { jobId } = await accepted();
    await ingest({ vacancies: 25 });
    await t.db
      .update(jobPostings)
      .set({ deadlineOn: "2027-03-05", vacancies: 30 })
      .where(eq(jobPostings.id, jobId));
    expect(await ingest({ vacancies: 25, description_text: "new" })).toMatchObject({
      changed: [],
    });
    const [job] = await t.db.select().from(jobPostings);
    expect(job).toMatchObject({ deadlineOn: "2027-03-05", vacancies: 30 });
    expect(await ingest({ vacancies: 25, deadline_on: "2027-04-30" })).toMatchObject({
      changed: ["deadline_on"],
    });
  });

  it("does not keep the old closing time on a new last date", async () => {
    await accepted();
    await ingest({ deadline_time: "17:00" });
    await ingest({ deadline_on: "2027-04-30" });
    expect(await t.db.select().from(jobPostings)).toMatchObject([
      { deadlineOn: "2027-04-30", deadlineTime: null },
    ]);
    // The source then states a time for the new date: it counts as new, though it was said before.
    await ingest({ deadline_on: "2027-04-30", deadline_time: "17:00" });
    expect(await t.db.select().from(jobPostings)).toMatchObject([{ deadlineTime: "17:00" }]);
  });

  it("does not apply a new time to a job whose date the user removed", async () => {
    const { jobId } = await accepted();
    await t.db.update(jobPostings).set({ deadlineOn: null }).where(eq(jobPostings.id, jobId));
    expect(await ingest({ deadline_time: "17:00" })).toMatchObject({ status: "updated" });
    expect(await t.db.select().from(jobPostings)).toMatchObject([
      { deadlineOn: null, deadlineTime: null },
    ]);
  });

  it("finds a job entered by hand however its link was typed", async () => {
    const manual = await createJob(
      t.db,
      jobInputSchema.parse({ ...candidate, source_url: `${URL_A}/?utm_source=mail` }),
    );
    expect(await ingest()).toMatchObject({ status: "ignored", id: manual.jobId });
    expect(await rows()).toHaveLength(0);
  });

  it("never changes the sector", async () => {
    const { jobId } = await accepted();
    await ingest({ sector_type: "PRIVATE", deadline_on: "2027-04-30" });
    const [job] = await t.db.select().from(jobPostings).where(eq(jobPostings.id, jobId));
    expect(job).toMatchObject({ sectorType: "GOVERNMENT", deadlineOn: "2027-04-30" });
  });

  it("leaves a job entered by hand alone, even when it has the same address", async () => {
    const manual = await createJob(
      t.db,
      jobInputSchema.parse({ ...candidate, source_url: URL_A, title: "My title" }),
    );
    const result = await ingest({ title: "Their title" });
    expect(result).toMatchObject({
      status: "ignored",
      reason: "already_tracked",
      id: manual.jobId,
    });
    const [job] = await t.db.select().from(jobPostings);
    expect(job).toMatchObject({ title: "My title", contentHash: null });
    expect(await rows()).toHaveLength(0);
  });
});

const pending = async (over: Record<string, unknown> = {}, url = URL_A) => {
  await ingest(over, url);
  const [row] = await t.db.select().from(backlogItems).where(eq(backlogItems.sourceUrl, url));
  return row as typeof backlogItems.$inferSelect;
};

describe("accepting an item", () => {
  it("creates the job at DISCOVERED and removes the item, keeping the source and hash", async () => {
    const item = await pending();
    const data = jobInputSchema.parse({ ...candidate, source_url: item.sourceUrl });
    const result = await acceptBacklogItem(t.db, item.id, data, 7_000);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(await rows()).toHaveLength(0);
    const [job] = await t.db.select().from(jobPostings);
    expect(job).toMatchObject({
      id: result.jobId,
      sourceType: "CLIPPER",
      sourceUrl: URL_A,
      contentHash: item.contentHash,
      title: "Clerk",
    });
    const [app] = await t.db.select().from(applications);
    expect(app).toMatchObject({ jobId: result.jobId, lifecycleStage: "DISCOVERED" });
    expect(await t.db.select().from(stageHistory)).toEqual([
      expect.objectContaining({ fromStage: null, toStage: "DISCOVERED", changedAt: 7_000 }),
    ]);
  });

  it("uses what the user edited, but always the item's own address", async () => {
    const item = await pending({ organization: undefined });
    const data = jobInputSchema.parse({
      ...candidate,
      organization: "Fixed by me",
      source_url: "https://elsewhere.example.test/x",
    });
    await acceptBacklogItem(t.db, item.id, data);
    const [job] = await t.db.select().from(jobPostings);
    expect(job).toMatchObject({ organization: "Fixed by me", sourceUrl: URL_A });
  });

  it("is atomic: when creating the job fails, the item is still there", async () => {
    const item = await pending();
    await t.db.run(sql`drop table stage_history`);
    const data = jobInputSchema.parse({ ...candidate });
    await expect(acceptBacklogItem(t.db, item.id, data)).rejects.toThrow();
    expect(await rows()).toHaveLength(1);
    expect(await t.db.select().from(jobPostings)).toHaveLength(0);
  });

  it("cannot be done twice, or for a rejected item", async () => {
    const item = await pending();
    const data = jobInputSchema.parse({ ...candidate });
    expect((await acceptBacklogItem(t.db, item.id, data)).ok).toBe(true);
    expect(await acceptBacklogItem(t.db, item.id, data)).toEqual({
      ok: false,
      reason: "not_found",
    });

    const other = await pending({}, "https://jobs.example.test/post/99");
    await rejectBacklogItems(t.db, [other.id]);
    expect(await acceptBacklogItem(t.db, other.id, data)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await t.db.select().from(jobPostings)).toHaveLength(1);
  });

  it("sees a job typed with another form of the address after the item arrived", async () => {
    const item = await pending();
    const mine = await createJob(
      t.db,
      jobInputSchema.parse({ ...candidate, source_url: `${URL_A}/#apply` }),
    );
    expect(await acceptBacklogItem(t.db, item.id, jobInputSchema.parse(candidate))).toMatchObject({
      reason: "already_tracked",
      jobId: mine.jobId,
    });
  });

  it("does not make a second job for an address already in the tracker", async () => {
    const item = await pending();
    const mine = await createJob(
      t.db,
      jobInputSchema.parse({ ...candidate, source_url: URL_A, title: "Mine" }),
    );
    const data = jobInputSchema.parse({ ...candidate });
    expect(await acceptBacklogItem(t.db, item.id, data)).toEqual({
      ok: false,
      reason: "already_tracked",
      jobId: mine.jobId,
    });
    expect(await rows()).toHaveLength(1);
    expect(await t.db.select().from(jobPostings)).toHaveLength(1);
  });
});

describe("accepting several at once", () => {
  it("accepts the good ones and reports each of the others, in order", async () => {
    const good = await pending({}, "https://jobs.example.test/post/1");
    const missing = await pending({ organization: undefined }, "https://jobs.example.test/post/2");
    const alsoGood = await pending({ title: "Typist" }, "https://jobs.example.test/post/3");
    const results = await acceptBacklogItems(t.db, [
      good.id,
      missing.id,
      "no-such-id",
      alsoGood.id,
      good.id,
    ]);
    expect(results.map((r) => r.status)).toEqual([
      "accepted",
      "needs_edits",
      "not_found",
      "accepted",
    ]);
    expect(results[1]).toMatchObject({
      problems: [{ field: "organization", message: "Enter the organisation" }],
    });
    expect((await rows()).map((r) => r.id)).toEqual([missing.id]);
    expect(await t.db.select().from(jobPostings)).toHaveLength(2);
  });

  it("asks for an edit when the source did not say whether the job is government or private", async () => {
    const item = await pending({ sector_type: undefined });
    const [result] = await acceptBacklogItems(t.db, [item.id]);
    expect(result).toMatchObject({ status: "needs_edits" });
    expect(await rows()).toHaveLength(1);
  });

  it("does nothing for an empty selection", async () => {
    expect(await acceptBacklogItems(t.db, [])).toEqual([]);
  });
});

describe("rejecting items", () => {
  it("keeps a tombstone that a later scrape ignores", async () => {
    const item = await pending();
    expect(await rejectBacklogItems(t.db, [item.id], 8_000)).toBe(1);
    const [row] = await rows();
    expect(row).toMatchObject({
      status: "rejected",
      candidate: null,
      updatedAt: 8_000,
      sourceUrl: URL_A,
      contentHash: item.contentHash,
    });
    const scraped = await ingestToBacklog(t.db, {
      sourceType: "SCRAPER",
      sourceUrl: URL_A,
      candidate: { ...candidate, title: "Changed" },
    });
    expect(scraped).toMatchObject({ status: "ignored" });
    expect(await t.db.select().from(jobPostings)).toHaveLength(0);
  });

  it("counts only the items that were pending", async () => {
    const one = await pending({}, "https://jobs.example.test/post/1");
    const two = await pending({}, "https://jobs.example.test/post/2");
    expect(await rejectBacklogItems(t.db, [one.id])).toBe(1);
    expect(await rejectBacklogItems(t.db, [one.id, two.id, "no-such-id"])).toBe(1);
    expect(await rejectBacklogItems(t.db, [])).toBe(0);
  });
});

describe("reading the Backlog", () => {
  it("lists pending items newest first, says which are ready, and leaves tombstones out", async () => {
    await ingest({}, "https://jobs.example.test/post/1", 1_000);
    await ingest({ organization: undefined }, "https://jobs.example.test/post/2", 2_000);
    const gone = await pending({}, "https://jobs.example.test/post/3");
    await rejectBacklogItems(t.db, [gone.id]);
    // createdAt is set by the database, so order by what is stored
    await t.db
      .update(backlogItems)
      .set({ createdAt: 1_000 })
      .where(eq(backlogItems.sourceUrl, "https://jobs.example.test/post/1"));
    await t.db
      .update(backlogItems)
      .set({ createdAt: 2_000 })
      .where(eq(backlogItems.sourceUrl, "https://jobs.example.test/post/2"));

    const list = await listBacklog(t.db);
    expect(list.map((r) => [r.sourceUrl, r.ready])).toEqual([
      ["https://jobs.example.test/post/2", false],
      ["https://jobs.example.test/post/1", true],
    ]);
    expect(list[1]).toMatchObject({
      sector: "GOVERNMENT",
      organization: "Example Commission",
      title: "Clerk",
      deadlineOn: "2027-03-15",
      foundAt: 1_000,
    });
    expect(await countBacklog(t.db)).toBe(2);
  });

  it("shows an unreadable candidate as empty and not ready, without failing", async () => {
    const item = await pending();
    await t.db
      .update(backlogItems)
      .set({ candidate: { deadline_on: "not a date" } })
      .where(eq(backlogItems.id, item.id));
    expect(await listBacklog(t.db)).toEqual([
      expect.objectContaining({ title: null, ready: false }),
    ]);
    expect((await getBacklogItem(t.db, item.id))?.candidate).toEqual({});
  });

  it("gets one pending item, and nothing for a rejected or missing one", async () => {
    const item = await pending();
    expect(await getBacklogItem(t.db, item.id)).toMatchObject({
      id: item.id,
      sourceUrl: URL_A,
      candidate: { title: "Clerk" },
    });
    await rejectBacklogItems(t.db, [item.id]);
    expect(await getBacklogItem(t.db, item.id)).toBeUndefined();
    expect(await getBacklogItem(t.db, "no-such-id")).toBeUndefined();
    expect(await countBacklog(t.db)).toBe(0);
  });
});

describe("likely duplicates", () => {
  const NOW = Date.now();
  const DAY = 86_400_000;
  const SITE_B = "https://other.example.test/clerk";
  const SITE_C = "https://third.example.test/clerk";
  const typed = (over: Record<string, unknown> = {}) =>
    jobInputSchema.parse({ ...candidate, source_url: SITE_B, ...over });
  const groups = () => findDuplicateGroups(t.db, NOW);
  const keepAll = async () =>
    keepBoth(
      t.db,
      (await groups()).flatMap((g) => g.pairs),
    );

  it("groups a pending item with a tracked job, and says why", async () => {
    const item = await pending();
    const job = await createJob(t.db, typed(), NOW);
    expect(await groups()).toMatchObject([
      {
        members: [
          { id: item.id, kind: "backlog" },
          { id: job.jobId, kind: "posting" },
        ],
        pairs: [
          {
            a: item.id,
            b: job.jobId,
            level: "likely",
            reason: "same organisation, same title, same last date",
            subject: expect.stringMatching(/^[0-9a-f]{64}$/),
            triggerKey: expect.stringMatching(/^[0-9a-f]{64}$/),
          },
        ],
      },
    ]);
  });

  it("makes one group of rows that share a pair, and keeps unrelated ones apart", async () => {
    await ingest();
    await ingest({}, SITE_B);
    await createJob(t.db, typed({ source_url: SITE_C }), NOW);
    const other = { organization: "Water Board", title: "Pharmacist" };
    await ingest(other, "https://jobs.example.test/post/90");
    await ingest(other, "https://other.example.test/post/90");
    const found = await groups();
    expect(found.map((g) => g.members.length).sort()).toEqual([2, 3]);
    expect(found.find((g) => g.members.length === 3)?.pairs).toHaveLength(3);
  });

  it("looks at pending items and recent jobs only", async () => {
    await ingest();
    await ingest({}, SITE_B);
    const [, second] = await rows();
    await rejectBacklogItems(t.db, [second?.id ?? ""]);
    const { jobId } = await createJob(t.db, typed({ source_url: SITE_C }), NOW);
    await t.db
      .update(jobPostings)
      .set({ createdAt: NOW - 121 * DAY })
      .where(eq(jobPostings.id, jobId));
    expect(await groups()).toEqual([]);
  });

  it("keeps a whole group in one call, and keeping it twice is harmless", async () => {
    await ingest();
    await ingest({}, SITE_B);
    await createJob(t.db, typed({ source_url: SITE_C }), NOW);
    const [group] = await groups();
    await keepBoth(t.db, group?.pairs ?? []);
    await keepBoth(t.db, group?.pairs ?? []);
    expect(await groups()).toEqual([]);
    expect(await t.db.select().from(reminderDismissals)).toHaveLength(3);
  });

  it("still pairs a third copy with the two that were kept", async () => {
    await ingest();
    await ingest({}, SITE_B);
    await keepAll();
    await ingest({}, SITE_C);
    const [group] = await groups();
    expect(group?.members).toHaveLength(3);
    expect(group?.pairs).toHaveLength(2);
  });

  it("stays kept after one side is accepted, and through the same clip again", async () => {
    const item = await pending();
    await ingest({}, SITE_B);
    await keepAll();
    await acceptBacklogItem(t.db, item.id, jobInputSchema.parse(candidate), NOW);
    await ingest();
    await ingest({}, SITE_B);
    expect(await groups()).toEqual([]);
  });

  it("comes back when a pending item's source changes", async () => {
    await ingest();
    await ingest({}, SITE_B);
    await keepAll();
    await ingest({ description_text: "Now with a syllabus" }, SITE_B);
    expect(await groups()).toHaveLength(1);
  });

  it("comes back when a job typed by hand is edited", async () => {
    await ingest();
    const { jobId } = await createJob(t.db, typed(), NOW);
    await keepAll();
    expect(await groups()).toEqual([]);
    await updateJob(t.db, jobId, typed({ description_text: "My notes from the notice" }));
    expect(await groups()).toHaveLength(1);
  });

  it("comes back when an accepted job gets a corrigendum", async () => {
    const item = await pending();
    await ingest({}, SITE_B);
    await keepAll();
    await acceptBacklogItem(t.db, item.id, jobInputSchema.parse(candidate), NOW);
    await ingest({ deadline_on: "2027-03-20" });
    expect(await groups()).toHaveLength(1);
  });

  it("does not hide a pair that changed after it was shown", async () => {
    await ingest();
    await ingest({}, SITE_B);
    const [shown] = await groups();
    await ingest({ description_text: "changed meanwhile" }, SITE_B);
    await keepBoth(t.db, shown?.pairs ?? []);
    expect(await groups()).toHaveLength(1);
  });
});

describe("updating a tracked job from a duplicate", () => {
  const NOW = Date.now();
  const SITE_B = "https://other.example.test/clerk";
  const trackedJob = async (over: Record<string, unknown> = {}) =>
    (
      await createJob(
        t.db,
        jobInputSchema.parse({
          ...candidate,
          source_url: SITE_B,
          deadline_time: "17:00",
          description_text: "My notes",
          ...over,
        }),
        NOW,
      )
    ).jobId;
  const shownPair = async () => {
    const [group] = await findDuplicateGroups(t.db, NOW);
    const pair = group?.pairs[0];
    if (!pair) throw new Error("no pair");
    return { itemId: pair.a, jobId: pair.b, triggerKey: pair.triggerKey, update: pair.update };
  };
  const jobRow = async (id: string) =>
    (await t.db.select().from(jobPostings).where(eq(jobPostings.id, id)))[0];

  it("says what it would change, and changes only the dates and the posts", async () => {
    const jobId = await trackedJob({ vacancies: 10 });
    await ingest({ deadline_on: "2027-03-20", deadline_time: "23:00", vacancies: 12 });
    const shown = await shownPair();
    expect(shown.update).toEqual([
      { field: "deadline_on", from: "2027-03-15", to: "2027-03-20" },
      { field: "deadline_time", from: "17:00", to: "23:00" },
      { field: "vacancies", from: 10, to: 12 },
    ]);
    expect(await updateTrackedFromItem(t.db, shown, NOW)).toEqual({ ok: true });
    expect(await jobRow(jobId)).toMatchObject({
      title: candidate.title,
      deadlineOn: "2027-03-20",
      deadlineTime: "23:00",
      vacancies: 12,
      descriptionText: "My notes",
      sourceUrl: SITE_B,
    });
    expect(await rows()).toMatchObject([{ status: "rejected", candidate: null }]);
    const history = await t.db.select().from(jobPostingHistory);
    expect(history.map((h) => h.field).sort()).toEqual([
      "deadline_on",
      "deadline_time",
      "vacancies",
    ]);
  });

  it("drops the old closing time with the old date", async () => {
    const jobId = await trackedJob();
    await ingest({ deadline_on: "2027-03-20" });
    await updateTrackedFromItem(t.db, await shownPair(), NOW);
    expect(await jobRow(jobId)).toMatchObject({ deadlineOn: "2027-03-20", deadlineTime: null });
  });

  it("keeps the job's date when the item has none", async () => {
    const jobId = await trackedJob();
    await ingest({ deadline_on: undefined, vacancies: 4 });
    const shown = await shownPair();
    expect(shown.update).toEqual([{ field: "vacancies", from: null, to: 4 }]);
    await updateTrackedFromItem(t.db, shown, NOW);
    expect(await jobRow(jobId)).toMatchObject({
      deadlineOn: "2027-03-15",
      deadlineTime: "17:00",
      vacancies: 4,
    });
  });

  it.each([
    ["an earlier date", "17:00", { deadline_on: "2027-03-10", deadline_time: "23:00" }],
    ["an earlier time on the same date", "17:00", { deadline_time: "12:00" }],
    ["a time for a date that closed at the end of its day", undefined, { deadline_time: "17:00" }],
  ])("never brings the closing forward: %s", async (_case, jobTime, said) => {
    await trackedJob({ deadline_time: jobTime });
    await ingest(said);
    expect((await shownPair()).update).toEqual([]);
  });

  it("still offers the posts of a notice with an earlier date", async () => {
    const jobId = await trackedJob({ vacancies: 10 });
    await ingest({ deadline_on: "2027-03-10", vacancies: 12 });
    const shown = await shownPair();
    expect(shown.update).toEqual([{ field: "vacancies", from: 10, to: 12 }]);
    await updateTrackedFromItem(t.db, shown, NOW);
    expect(await jobRow(jobId)).toMatchObject({ deadlineOn: "2027-03-15", deadlineTime: "17:00" });
  });

  it("offers a later time on the same date, and a date for a job without one", async () => {
    await trackedJob();
    await ingest({ deadline_time: "23:00" });
    expect((await shownPair()).update).toEqual([
      { field: "deadline_time", from: "17:00", to: "23:00" },
    ]);
    await t.db.update(jobPostings).set({ deadlineOn: null, deadlineTime: null });
    expect((await shownPair()).update).toEqual([
      { field: "deadline_on", from: null, to: "2027-03-15" },
      { field: "deadline_time", from: null, to: "23:00" },
    ]);
  });

  it("offers nothing when the dates and posts already match, or for two pending items", async () => {
    await trackedJob();
    await ingest();
    expect((await shownPair()).update).toEqual([]);
    await ingest({ deadline_on: "2027-03-20" }, "https://third.example.test/clerk");
    const [group] = await findDuplicateGroups(t.db, NOW);
    for (const pair of group?.pairs ?? []) {
      const pending = group?.members.find((m) => m.id === pair.b)?.kind === "backlog";
      if (pending) expect(pair.update).toEqual([]);
    }
  });

  it("does nothing when the item has changed since it was shown, or is gone", async () => {
    const jobId = await trackedJob();
    await ingest({ deadline_on: "2027-03-20" });
    const shown = await shownPair();
    await ingest({ deadline_on: "2027-03-25" });
    expect(await updateTrackedFromItem(t.db, shown, NOW)).toEqual({ ok: false, reason: "changed" });
    const fresh = await shownPair();
    await rejectBacklogItems(t.db, [fresh.itemId]);
    expect(await updateTrackedFromItem(t.db, fresh, NOW)).toEqual({ ok: false, reason: "changed" });
    expect(await jobRow(jobId)).toMatchObject({ deadlineOn: "2027-03-15" });
  });
});

describe("cleanBacklog", () => {
  const DAY = 86_400_000;
  const NOW = new Date(2027, 2, 15, 12).getTime();
  type Row = Partial<typeof backlogItems.$inferInsert>;

  const add = async (name: string, over: Row, deadline?: string) => {
    await t.db.insert(backlogItems).values({
      sourceType: "SCRAPER",
      sourceUrl: `https://jobs.example.test/${name}`,
      contentHash: "x",
      candidate: { title: name, ...(deadline && { deadline_on: deadline }) },
      createdAt: NOW,
      updatedAt: NOW,
      ...over,
    });
  };
  const left = async () =>
    Object.fromEntries(
      (await rows()).map((row) => [row.sourceUrl.split("/").pop(), row.status] as const),
    );

  it("rejects a scraped item once its last date has passed, keeping only its address", async () => {
    await add("past", {}, "2027-03-14");
    await add("today", {}, "2027-03-15");
    await add("later", { createdAt: NOW - 400 * DAY }, "2027-06-01");
    expect(await cleanBacklog(t.db, NOW)).toEqual({ rejected: 1, deleted: 0 });
    expect(await left()).toEqual({ past: "rejected", today: "pending", later: "pending" });
    const past = (await rows()).find((row) => row.status === "rejected");
    expect(past).toMatchObject({ candidate: null, contentHash: "x", updatedAt: NOW });
  });

  it("rejects a scraped item without a last date after 60 days of waiting", async () => {
    await add("recent", { createdAt: NOW - 59 * DAY });
    await add("old", { createdAt: NOW - 61 * DAY });
    await cleanBacklog(t.db, NOW);
    expect(await left()).toEqual({ recent: "pending", old: "rejected" });
  });

  it("leaves clipped items to the user", async () => {
    await add("dated", { sourceType: "CLIPPER" }, "2027-01-01");
    await add("undated", { sourceType: "CLIPPER", createdAt: NOW - 400 * DAY });
    expect(await cleanBacklog(t.db, NOW)).toEqual({ rejected: 0, deleted: 0 });
  });

  it("deletes rejected records untouched for 180 days, whoever added them", async () => {
    const tombstone: Row = { status: "rejected", candidate: null };
    await add("young", { ...tombstone, updatedAt: NOW - 179 * DAY });
    await add("stale", { ...tombstone, updatedAt: NOW - 181 * DAY });
    await add("clip", { ...tombstone, sourceType: "CLIPPER", updatedAt: NOW - 181 * DAY });
    expect(await cleanBacklog(t.db, NOW)).toEqual({ rejected: 0, deleted: 2 });
    expect(await left()).toEqual({ young: "rejected" });
  });

  it.each([
    ["the same details", {}],
    ["other details", { title: "Senior Clerk" }],
  ])("leaves a scraped item alone once it has been clipped with %s", async (_case, over) => {
    await ingestToBacklog(t.db, { sourceType: "SCRAPER", sourceUrl: URL_A, candidate });
    await ingest(over);
    expect((await rows())[0]?.sourceType).toBe("CLIPPER");
    expect(await cleanBacklog(t.db, new Date(2028, 0, 1).getTime())).toMatchObject({ rejected: 0 });
  });
});
