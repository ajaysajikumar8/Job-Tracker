import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applications, jobPostings } from "../schema";
import { seedLookups } from "../seed/seed";
import { createTestDb } from "../testing";
import {
  followUpInputSchema,
  type JobInput,
  jobInputSchema,
  profileInputSchema,
  recruiterInputSchema,
  syllabusNodeInputSchema,
} from "../validation";
import { saveAiOverrides, saveByokApiKey } from "./ai-config";
import { changeStage, recordFollowUp, setRecruiter } from "./applications";
import { saveScheduledBackup } from "./backups";
import { dismissReminder, getDashboard } from "./dashboard";
import { recomputeAll, setEligibilityOverride } from "./eligibility";
import { createJob, updateJob } from "./jobs";
import { setJobSyllabus } from "./preparedness";
import { saveProfile } from "./profile";
import { reviseTopics, setTopicDone } from "./revision";
import { LAST_RESTORE, setSetting } from "./settings";
import { addSyllabusNode } from "./syllabus";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seedLookups(t);
});
afterEach(() => t.cleanup());

const now = new Date(2026, 2, 15, 12, 0); // 15 March 2026, noon, local
const setProfile = (dob: string) =>
  saveProfile(
    t.db,
    profileInputSchema.parse({
      demographics: { dob, category: "cat:obc", domicile_region: "reg:kerala" },
      professional: { years_of_experience: 1 },
    }),
  );
const job = async (title: string, extra: Partial<JobInput> = {}) =>
  createJob(
    t.db,
    jobInputSchema.parse({ sector_type: "GOVERNMENT", organization: "Org", title, ...extra }),
  );
const ageCriteria = (max: number) => ({
  schema_version: 1 as const,
  age: { max, as_on: "2026-01-01" },
});
const titles = (list: { title: string }[]) => list.map((j) => j.title);

describe("getDashboard", () => {
  it("is empty before anything is tracked", async () => {
    expect(await getDashboard(t.db, now)).toEqual({
      counts: { total: 0, byStage: {}, bySector: { GOVERNMENT: 0, PRIVATE: 0 } },
      upcoming: [],
      bestGovernment: null,
      bestPrivate: null,
      reminders: [],
    });
  });

  it("counts applications by stage and by sector", async () => {
    await job("A");
    await job("B");
    const c = await job("C", { sector_type: "PRIVATE" });
    await changeStage(t.db, c.applicationId, { to: "APPLIED" });
    const { counts } = await getDashboard(t.db, now);
    expect(counts).toEqual({
      total: 3,
      byStage: { DISCOVERED: 2, APPLIED: 1 },
      bySector: { GOVERNMENT: 2, PRIVATE: 1 },
    });
  });

  describe("upcoming deadlines", () => {
    it("lists the next three not yet applied to, soonest first, skipping past and undated jobs", async () => {
      await job("Past", { deadline_on: "2026-03-10" });
      await job("Earlier today, past time", { deadline_on: "2026-03-15", deadline_time: "09:00" });
      await job("Undated");
      await job("D", { deadline_on: "2026-05-01" });
      await job("B", { deadline_on: "2026-03-20" });
      await job("A", { deadline_on: "2026-03-15", deadline_time: "17:00" });
      await job("C", { deadline_on: "2026-04-01" });
      const applied = await job("Applied already", { deadline_on: "2026-03-16" });
      await changeStage(t.db, applied.applicationId, { to: "APPLIED" });

      expect(titles((await getDashboard(t.db, now)).upcoming)).toEqual(["A", "B", "C"]);
    });
  });

  describe("deadline reminders", () => {
    it("shows a deadline within 24 hours, for a job not yet applied to", async () => {
      await job("Closing today", { deadline_on: "2026-03-15", deadline_time: "17:00" });
      await job("Closing tomorrow night", { deadline_on: "2026-03-16", deadline_time: "20:00" });
      const done = await job("Applied", { deadline_on: "2026-03-15", deadline_time: "17:00" });
      await changeStage(t.db, done.applicationId, { to: "APPLIED" });

      const { reminders } = await getDashboard(t.db, now);
      expect(reminders.map((r) => r.message)).toEqual(["Closing today at Org closes in 5 hours."]);
    });

    it("stays hidden once dismissed, and comes back when the deadline moves", async () => {
      const { jobId } = await job("Closing", { deadline_on: "2026-03-15", deadline_time: "17:00" });
      const [reminder] = (await getDashboard(t.db, now)).reminders;
      expect(reminder).toBeDefined();
      if (!reminder) return;

      await dismissReminder(t.db, {
        type: reminder.type,
        subject: reminder.subject,
        trigger_key: reminder.triggerKey,
      });
      await dismissReminder(t.db, {
        type: reminder.type,
        subject: reminder.subject,
        trigger_key: reminder.triggerKey,
      }); // twice is harmless
      expect((await getDashboard(t.db, now)).reminders).toEqual([]);

      await t.db
        .update(jobPostings)
        .set({ deadlineTime: "18:00" })
        .where(eq(jobPostings.id, jobId));
      expect((await getDashboard(t.db, now)).reminders).toHaveLength(1);
    });
  });

  describe("verdict-change reminders", () => {
    async function flipVerdict() {
      await setProfile("1994-06-15");
      const { applicationId } = await job("Clerk", { eligibility_criteria: ageCriteria(30) });
      await recomputeAll(t.db);
      await setProfile("1998-06-15");
      await recomputeAll(t.db, { report: true, now: 4000 });
      return applicationId;
    }

    it("reports a changed verdict until it is dismissed", async () => {
      const applicationId = await flipVerdict();
      const { reminders } = await getDashboard(t.db, now);
      expect(reminders).toEqual([
        expect.objectContaining({
          type: "verdict_changed",
          subject: applicationId,
          triggerKey: "4000",
          message: "Clerk at Org: eligibility changed from Ineligible to Eligible.",
        }),
      ]);

      await dismissReminder(t.db, {
        type: "verdict_changed",
        subject: applicationId,
        trigger_key: "4000",
      });
      expect((await getDashboard(t.db, now)).reminders).toEqual([]);
    });

    it("comes back when the verdict changes again", async () => {
      const applicationId = await flipVerdict();
      await dismissReminder(t.db, {
        type: "verdict_changed",
        subject: applicationId,
        trigger_key: "4000",
      });
      await setProfile("1990-06-15");
      await recomputeAll(t.db, { report: true, now: 9000 });
      const { reminders } = await getDashboard(t.db, now);
      expect(reminders.map((r) => r.triggerKey)).toEqual(["9000"]);
    });

    it("does not report a change on a rejected application", async () => {
      const applicationId = await flipVerdict();
      await changeStage(t.db, applicationId, { to: "REJECTED", rejection_reason: "rejected" });
      expect((await getDashboard(t.db, now)).reminders).toEqual([]);
    });
  });

  describe("stale cutoff reminders", () => {
    const withCutoff = (deadline: string, basis?: "last_date" | "jan_1" | "custom") =>
      ({
        deadline_on: deadline,
        eligibility_criteria: {
          schema_version: 1 as const,
          age: { max: 30, as_on: "2026-04-01", ...(basis && { as_on_basis: basis }) },
        },
      }) satisfies Partial<JobInput>;
    const base = { sector_type: "GOVERNMENT", organization: "Org", title: "Clerk" } as const;
    // What a corrigendum does: the deadline moves through updateJob and nothing else does.
    const moveDeadline = (jobId: string, to: string, basis?: "last_date" | "jan_1" | "custom") =>
      updateJob(t.db, jobId, jobInputSchema.parse({ ...base, ...withCutoff(to, basis) }));
    const cutoffReminders = async () =>
      (await getDashboard(t.db, now)).reminders.filter((r) => r.type === "cutoff_stale");

    async function sourceMovesDeadline() {
      const { jobId, applicationId } = await job("Clerk", withCutoff("2026-04-01", "last_date"));
      expect(await cutoffReminders()).toEqual([]);
      await moveDeadline(jobId, "2026-04-20", "last_date");
      return { jobId, applicationId };
    }

    it("appears when a source moves the deadline and the cutoff follows the last date", async () => {
      const { jobId, applicationId } = await sourceMovesDeadline();
      expect(await cutoffReminders()).toEqual([
        expect.objectContaining({
          subject: applicationId,
          triggerKey: "2026-04-20|2026-04-01",
          href: `/jobs/${jobId}/edit`,
          message:
            "Clerk at Org: the last date is now 2026-04-20, but ages are counted on 2026-04-01. Check the cutoff date.",
        }),
      ]);
    });

    it("stays hidden once dismissed, and returns when the deadline moves again", async () => {
      const { jobId, applicationId } = await sourceMovesDeadline();
      await dismissReminder(t.db, {
        type: "cutoff_stale",
        subject: applicationId,
        trigger_key: "2026-04-20|2026-04-01",
      });
      expect(await cutoffReminders()).toEqual([]);
      await moveDeadline(jobId, "2026-05-02", "last_date");
      expect((await cutoffReminders()).map((r) => r.triggerKey)).toEqual(["2026-05-02|2026-04-01"]);
    });

    it("goes away when the cutoff is moved to the deadline", async () => {
      const { jobId } = await sourceMovesDeadline();
      await updateJob(
        t.db,
        jobId,
        jobInputSchema.parse({
          ...base,
          deadline_on: "2026-04-20",
          eligibility_criteria: {
            schema_version: 1,
            age: { max: 30, as_on: "2026-04-20", as_on_basis: "last_date" },
          },
        }),
      );
      expect(await cutoffReminders()).toEqual([]);
    });

    it.each([
      ["a custom cutoff (what Keep saves)", "custom"],
      ["a Jan 1 cutoff", "jan_1"],
      ["no stated basis", undefined],
    ] as const)("is not made for %s", async (_name, basis) => {
      const { jobId } = await job("Clerk", withCutoff("2026-04-01", basis));
      await moveDeadline(jobId, "2026-04-20", basis);
      expect(await cutoffReminders()).toEqual([]);
    });

    it("is not made for a rejected application, a job with no deadline or a private job", async () => {
      const { applicationId } = await sourceMovesDeadline();
      await changeStage(t.db, applicationId, { to: "REJECTED", rejection_reason: "rejected" });
      expect(await cutoffReminders()).toEqual([]);

      await job("Open-ended", { ...withCutoff("2026-04-01", "last_date"), deadline_on: undefined });
      await createJob(
        t.db,
        jobInputSchema.parse({ sector_type: "PRIVATE", organization: "Org", title: "Dev" }),
      );
      expect(await cutoffReminders()).toEqual([]);
    });
  });

  describe("revision reminders", () => {
    const day = (d: number) => new Date(2026, 11, d, 12, 0);
    const add = async (title: string, parentId: string | null = null) => {
      const result = await addSyllabusNode(
        t.db,
        parentId,
        syllabusNodeInputSchema.parse({ title }),
      );
      if (!result.ok) throw new Error(result.reason);
      return result.id;
    };
    const revisions = async (on: number) =>
      (await getDashboard(t.db, day(on))).reminders.filter((r) => r.type === "revision_due");

    it("appears per subject once ticked topics fall due, and is dismissed until something new does", async () => {
      const maths = await add("Maths");
      const a = await add("Algebra", maths);
      const b = await add("Calculus", maths);
      await setTopicDone(t.db, a, true, day(1)); // due on the 2nd
      await setTopicDone(t.db, b, true, day(1));
      expect(await revisions(1)).toEqual([]);

      const [reminder] = await revisions(2);
      expect(reminder).toMatchObject({
        subject: maths,
        triggerKey: "2026-12-02",
        message: "Maths: 2 topics are due for revision.",
        href: "/learn",
      });

      await dismissReminder(t.db, {
        type: "revision_due",
        subject: maths,
        trigger_key: "2026-12-02",
      });
      expect(await revisions(2)).toEqual([]);

      // Revising Algebra puts it back on the ladder (due on the 5th); the dismissal still holds
      // on the 4th, and the reminder returns on the 5th with a new latest due date.
      await reviseTopics(t.db, a, day(2));
      expect(await revisions(4)).toEqual([]);
      expect((await revisions(5)).map((r) => r.triggerKey)).toEqual(["2026-12-05"]);
    });

    it("goes away when the topics are revised", async () => {
      const maths = await add("Maths");
      const a = await add("Algebra", maths);
      await setTopicDone(t.db, a, true, day(1));
      expect(await revisions(2)).toHaveLength(1);
      await reviseTopics(t.db, maths, day(2));
      expect(await revisions(2)).toEqual([]);
    });
  });

  describe("best match", () => {
    it("is an eligible government job that is still open, using an override when there is one", async () => {
      await setProfile("1994-06-15"); // age 31
      await job("Too old", { deadline_on: "2026-04-01", eligibility_criteria: ageCriteria(30) });
      const overridden = await job("Overridden", {
        deadline_on: "2026-05-01",
        eligibility_criteria: ageCriteria(30),
      });
      await setEligibilityOverride(t.db, overridden.applicationId, {
        override: "eligible",
        note: "Notice gives 33",
      });
      await job("Eligible but closed", {
        deadline_on: "2026-03-01",
        eligibility_criteria: ageCriteria(40),
      });
      await job("Eligible, sooner", {
        deadline_on: "2026-04-10",
        eligibility_criteria: ageCriteria(40),
      });

      expect((await getDashboard(t.db, now)).bestGovernment?.title).toBe("Eligible, sooner");
    });

    it("keeps the sectors apart, and a private job counts only once it is scored", async () => {
      await setProfile("1994-06-15");
      await job("Eligible", { deadline_on: "2026-04-10", eligibility_criteria: ageCriteria(40) });
      const unscored = await job("Unscored", { sector_type: "PRIVATE", deadline_on: "2026-03-20" });
      expect((await getDashboard(t.db, now)).bestPrivate).toBeNull();
      expect(unscored).toBeDefined();

      const scored = await job("Scored", { sector_type: "PRIVATE", deadline_on: "2026-06-01" });
      await t.db
        .update(applications)
        .set({ fitScore: 82 })
        .where(eq(applications.id, scored.applicationId));
      expect((await getDashboard(t.db, now)).bestPrivate).toBeNull(); // AI is off: no fit shown
      await saveAiOverrides(t.db, { mode: "ollama" });
      const found = await getDashboard(t.db, now);
      expect(found.bestPrivate?.title).toBe("Scored");
      expect(found.bestGovernment?.title).toBe("Eligible");
    });

    it("picks the government job the learner is readiest for, over the one closing sooner", async () => {
      await setProfile("1994-06-15");
      await job("Sooner", { deadline_on: "2026-04-01", eligibility_criteria: ageCriteria(40) });
      const ready = await job("Ready", {
        deadline_on: "2026-05-01",
        eligibility_criteria: ageCriteria(40),
      });
      const subject = await addSyllabusNode(
        t.db,
        null,
        syllabusNodeInputSchema.parse({ title: "Maths" }),
      );
      if (!subject.ok) throw new Error(subject.reason);
      await addSyllabusNode(t.db, subject.id, syllabusNodeInputSchema.parse({ title: "Sets" }));
      await setJobSyllabus(t.db, ready.jobId, subject.id);

      expect((await getDashboard(t.db, now)).bestGovernment).toMatchObject({
        title: "Ready",
        preparedness: { score: 0, topics: 1 },
      });
    });

    it("shows a stored score in the demo even though AI is off", async () => {
      const scored = await job("Scored", { sector_type: "PRIVATE", deadline_on: "2026-06-01" });
      await t.db
        .update(applications)
        .set({ fitScore: 82 })
        .where(eq(applications.id, scored.applicationId));
      expect((await getDashboard(t.db, now)).bestPrivate).toBeNull();
      vi.stubEnv("DEMO_MODE", "1");
      try {
        expect((await getDashboard(t.db, now)).bestPrivate).toMatchObject({
          title: "Scored",
          fitScore: 82,
        });
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("is null when nothing qualifies", async () => {
      await job("No criteria");
      expect(await getDashboard(t.db, now)).toMatchObject({
        bestGovernment: null,
        bestPrivate: null,
      });
    });
  });
});

describe("follow-up reminders", () => {
  const day = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
  const later = new Date(2026, 2, 20, 12, 0); // 20 March 2026
  /** A private application that went to APPLIED on the given day. */
  const applied = async (title: string, appliedAt: number, contact?: string) => {
    const created = await createJob(
      t.db,
      jobInputSchema.parse({ sector_type: "PRIVATE", organization: "Acme", title }),
      appliedAt - 1000,
    );
    await changeStage(t.db, created.applicationId, { to: "APPLIED" }, appliedAt);
    if (contact) {
      await setRecruiter(
        t.db,
        created.applicationId,
        recruiterInputSchema.parse({ recruiter_contact: contact }),
      );
    }
    return created.applicationId;
  };
  const messages = async () => (await getDashboard(t.db, later)).reminders.map((r) => r.message);

  it("reminds for an APPLIED application with a recruiter contact, but not without one", async () => {
    await applied("With contact", day(2026, 3, 12), "asha@acme.example");
    await applied("Cold", day(2026, 3, 12));
    expect(await messages()).toEqual(["No reply from Acme in 8 days."]);
  });

  it("'Followed up' removes it until the next threshold, and a snooze keeps it hidden until its date", async () => {
    const id = await applied("Dev", day(2026, 3, 12), "asha@acme.example");
    await recordFollowUp(t.db, id, followUpInputSchema.parse({}), later.getTime());
    expect(await messages()).toEqual([]);

    await recordFollowUp(
      t.db,
      id,
      followUpInputSchema.parse({ snooze_until: "2026-04-10" }),
      later.getTime(),
    );
    expect((await getDashboard(t.db, new Date(2026, 3, 9, 12))).reminders).toEqual([]);
    expect((await getDashboard(t.db, new Date(2026, 3, 10, 12))).reminders).toHaveLength(1);
  });

  it("counts follow-ups since the stage changed and then suggests closing", async () => {
    const id = await applied("Dev", day(2026, 3, 1), "asha@acme.example");
    await recordFollowUp(t.db, id, followUpInputSchema.parse({}), day(2026, 3, 9));
    await recordFollowUp(t.db, id, followUpInputSchema.parse({}), day(2026, 3, 12));
    const [reminder] = (await getDashboard(t.db, later)).reminders;
    expect(reminder?.message).toContain("followed up 2 times");
  });

  it("stays hidden once dismissed, until a new follow-up changes its trigger", async () => {
    const id = await applied("Dev", day(2026, 3, 12), "asha@acme.example");
    const [reminder] = (await getDashboard(t.db, later)).reminders;
    if (!reminder) throw new Error("expected a reminder");
    await dismissReminder(t.db, {
      type: reminder.type,
      subject: reminder.subject,
      trigger_key: reminder.triggerKey,
    });
    expect(await messages()).toEqual([]);

    await recordFollowUp(t.db, id, followUpInputSchema.parse({}), day(2026, 3, 13));
    expect((await getDashboard(t.db, new Date(2026, 3, 1, 12))).reminders).toHaveLength(1);
  });

  it("shows 20 stale applications as one line, and cold ones as a separate closing line", async () => {
    for (let i = 0; i < 20; i++)
      await applied(`Dev ${i}`, day(2026, 3, 1), "recruiter@acme.example");
    const cold = await applied("Cold one", day(2026, 1, 20));
    const reminders = (await getDashboard(t.db, later)).reminders;
    expect(reminders.map((r) => r.message)).toEqual([
      "20 applications awaiting reply.",
      "1 application with no response. Close them?",
    ]);
    expect(reminders[1]?.items?.map((i) => i.applicationId)).toEqual([cold]);
  });

  it("ignores government applications", async () => {
    const created = await createJob(
      t.db,
      jobInputSchema.parse({ sector_type: "GOVERNMENT", organization: "Org", title: "Clerk" }),
      day(2026, 1, 1),
    );
    await changeStage(t.db, created.applicationId, { to: "APPLIED" }, day(2026, 1, 2));
    expect(await messages()).toEqual([]);
  });
});

describe("backup and restore notices", () => {
  const day = 86_400_000;
  const noon = new Date(2026, 11, 1, 12, 0);
  const types = async (options?: Parameters<typeof getDashboard>[2]) =>
    (await getDashboard(t.db, noon, options)).reminders.map((r) => r.type);

  it("make no backup reminder unless the caller says when the last backup was", async () => {
    expect(await types()).toEqual([]);
  });

  it("remind when there has never been a backup, and when the last one is over 30 days old", async () => {
    expect(await types({ lastBackupAt: null })).toEqual(["backup_stale"]);
    expect(await types({ lastBackupAt: noon.getTime() - 31 * day })).toEqual(["backup_stale"]);
    expect(await types({ lastBackupAt: noon.getTime() - 5 * day })).toEqual([]);
  });

  it("count a scheduled backup, and say when the last one failed", async () => {
    const folder = "/synced";
    const good = { folder, lastAttemptAt: noon.getTime() - day, lastError: null };
    await saveScheduledBackup(t.db, { ...good, lastOkAt: good.lastAttemptAt });
    expect(await types({ lastBackupAt: null, backupFolder: folder })).toEqual([]);

    const failed = {
      folder,
      lastAttemptAt: noon.getTime(),
      lastOkAt: null,
      lastError: "disk full",
    };
    await saveScheduledBackup(t.db, failed);
    expect(await types({ lastBackupAt: null, backupFolder: folder })).toEqual([
      "backup_stale",
      "scheduled_backup_failed",
    ]);
    // Turned off, or pointed elsewhere: an old failure no longer matters.
    expect(await types({ lastBackupAt: null })).toEqual(["backup_stale"]);

    await dismissReminder(t.db, {
      type: "scheduled_backup_failed",
      subject: "backup",
      trigger_key: String(failed.lastAttemptAt),
    });
    expect(await types({ lastBackupAt: null, backupFolder: folder })).toEqual(["backup_stale"]);
    await saveScheduledBackup(t.db, { ...failed, lastAttemptAt: failed.lastAttemptAt + day });
    expect(await types({ lastBackupAt: null, backupFolder: folder })).toContain(
      "scheduled_backup_failed",
    );
  });

  it("stay hidden once dismissed, until the situation changes", async () => {
    const [never] = (await getDashboard(t.db, noon, { lastBackupAt: null })).reminders;
    if (!never) throw new Error("expected a reminder");
    await dismissReminder(t.db, {
      type: never.type,
      subject: never.subject,
      trigger_key: never.triggerKey,
    });
    expect(await types({ lastBackupAt: null })).toEqual([]);

    // A backup is made and goes stale: that is a new reminder.
    const old = noon.getTime() - 40 * day;
    expect(await types({ lastBackupAt: old })).toEqual(["backup_stale"]);
    const [stale] = (await getDashboard(t.db, noon, { lastBackupAt: old })).reminders;
    if (!stale) throw new Error("expected a reminder");
    await dismissReminder(t.db, {
      type: stale.type,
      subject: stale.subject,
      trigger_key: stale.triggerKey,
    });
    expect(await types({ lastBackupAt: old })).toEqual([]);
    expect(await types({ lastBackupAt: old - day })).toEqual(["backup_stale"]);
  });

  it("show a notice for a recent restore, which can be dismissed and expires", async () => {
    await setSetting(t.db, LAST_RESTORE, {
      at: noon.getTime() - day,
      backup_created_at: "2026-11-28T17:14:07.367Z",
      pre_restore: null,
    });
    const [notice] = (await getDashboard(t.db, noon)).reminders;
    expect(notice).toMatchObject({ type: "restore_done" });
    expect(notice?.message).toContain("2026-11-28");

    await dismissReminder(t.db, {
      type: "restore_done",
      subject: "restore",
      trigger_key: String(noon.getTime() - day),
    });
    expect(await types()).toEqual([]);
    expect((await getDashboard(t.db, new Date(noon.getTime() + 30 * day))).reminders).toEqual([]);
  });

  it("tell you to enter the API key again only when the restored mode needs one", async () => {
    await setSetting(t.db, LAST_RESTORE, {
      at: noon.getTime() - day,
      backup_created_at: "2026-11-28T17:14:07.367Z",
      pre_restore: null,
    });
    const message = async () => (await getDashboard(t.db, noon)).reminders[0]?.message ?? "";

    expect(await message()).not.toContain("API key"); // AI off
    await saveAiOverrides(t.db, { mode: "ollama" });
    expect(await message()).not.toContain("API key"); // Ollama needs no key
    await saveAiOverrides(t.db, { mode: "byok" });
    expect(await message()).toContain("enter it again in Settings → AI");
    await saveByokApiKey(t.db, "sk-DB-KEY");
    expect(await message()).not.toContain("API key"); // already entered
  });

  it("ignore a stored restore record that is not usable", async () => {
    await setSetting(t.db, LAST_RESTORE, { at: "yesterday" });
    expect(await types()).toEqual([]);
  });
});
