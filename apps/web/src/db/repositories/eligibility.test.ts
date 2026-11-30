import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ENGINE_VERSION } from "../../eligibility/evaluate";
import { applications, jobPostings, type LIFECYCLE_STAGES, refDisciplines, tasks } from "../schema";
import { seedLookups } from "../seed/seed";
import { createTestDb } from "../testing";
import {
  eligibilityOverrideInputSchema,
  eligibilityResultSchema,
  profileInputSchema,
} from "../validation";
import {
  listVerdictChanges,
  RECOMPUTE_ALL_KEY,
  RECOMPUTE_PROFILE_KEY,
  recomputeAll,
  recomputeApplication,
  requestRecomputeIfEngineChanged,
  setEligibilityOverride,
} from "./eligibility";
import { saveProfile, saveProfileAndRequestRecompute } from "./profile";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seedLookups(t);
  await t.db.delete(tasks);
});
afterEach(() => t.cleanup());

const profileWith = (dob: string, extra: object = {}) =>
  profileInputSchema.parse({
    demographics: { dob, category: "cat:obc", domicile_region: "reg:kerala" },
    professional: {
      years_of_experience: 2,
      qualifications: [
        {
          level: "lvl:bachelor",
          discipline: "disc:cs",
          status: "completed",
          completed_on: "2016-06-30",
        },
      ],
      ...extra,
    },
  });

const criteria = (max = 30) => ({ schema_version: 1, age: { max, as_on: "2026-01-01" } });

async function addApplication(
  jobCriteria: unknown,
  {
    stage = "DISCOVERED",
    title = "Clerk",
  }: { stage?: (typeof LIFECYCLE_STAGES)[number]; title?: string } = {},
) {
  const [job] = await t.db
    .insert(jobPostings)
    .values({
      sourceType: "MANUAL",
      sectorType: "GOVERNMENT",
      organization: "Org",
      title,
      eligibilityCriteria: jobCriteria,
    })
    .returning({ id: jobPostings.id });
  const [app] = await t.db
    .insert(applications)
    .values({ jobId: job?.id as string, lifecycleStage: stage })
    .returning({ id: applications.id });
  return app?.id as string;
}

const load = async (id: string) => {
  const [row] = await t.db.select().from(applications).where(eq(applications.id, id));
  return row as NonNullable<typeof row>;
};

describe("recomputeApplication", () => {
  it("stores the verdict, the first failing reason, the full result and the engine version", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const id = await addApplication(criteria(30));

    const summary = await recomputeApplication(t.db, id, { now: 5000 });
    expect(summary).toEqual({ evaluated: 1, skipped: 0, changed: 0 });

    const row = await load(id);
    expect(row).toMatchObject({
      eligibilityStatus: "ineligible",
      ineligibilityReason: "Age 31 on 2026-01-01 is above the limit of 30.",
      eligibilityEvaluatedAt: 5000,
      engineVersion: ENGINE_VERSION,
      previousEligibilityStatus: null,
      eligibilityChangedAt: null,
    });
    expect(eligibilityResultSchema.safeParse(row.eligibilityResult).success).toBe(true);
    expect(JSON.stringify(row.eligibilityResult)).not.toContain("1994-06-15");
  });

  it("clears the reason once the verdict is no longer a failure", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const id = await addApplication(criteria(30));
    await recomputeApplication(t.db, id);
    await t.db.update(jobPostings).set({ eligibilityCriteria: criteria(40) });
    await recomputeApplication(t.db, id);
    expect(await load(id)).toMatchObject({
      eligibilityStatus: "eligible",
      ineligibilityReason: null,
    });
  });

  it("gives needs_info when there is no profile yet", async () => {
    const id = await addApplication(criteria());
    await recomputeApplication(t.db, id);
    expect((await load(id)).eligibilityStatus).toBe("needs_info");
  });

  it("gives not_evaluated for a job with no criteria", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const id = await addApplication(null);
    await recomputeApplication(t.db, id);
    expect((await load(id)).eligibilityStatus).toBe("not_evaluated");
  });

  it("skips criteria that no longer match the schema and leaves the row untouched", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const id = await addApplication({ schema_version: 2, age: "thirty" });
    const summary = await recomputeApplication(t.db, id);
    expect(summary).toEqual({ evaluated: 0, skipped: 1, changed: 0 });
    expect(await load(id)).toMatchObject({
      eligibilityStatus: "not_evaluated",
      eligibilityEvaluatedAt: null,
    });
  });

  it("reads the discipline tree and level ranks from the lookup tables", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const id = await addApplication({
      schema_version: 1,
      qualifications: {
        options: [{ min_level: "lvl:bachelor", disciplines: ["disc:engineering"] }],
      },
    });
    await recomputeApplication(t.db, id);
    expect((await load(id)).eligibilityStatus).toBe("eligible");
  });
});

describe("recomputeAll", () => {
  it("recomputes every application except REJECTED ones", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const open = await addApplication(criteria(30));
    const rejected = await addApplication(criteria(30), { stage: "REJECTED" });

    expect(await recomputeAll(t.db)).toEqual({ evaluated: 1, skipped: 0, changed: 0 });
    expect((await load(open)).eligibilityStatus).toBe("ineligible");
    expect((await load(rejected)).eligibilityStatus).toBe("not_evaluated");
  });

  it("changing the date of birth changes the affected verdicts", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const id = await addApplication(criteria(30));
    await recomputeAll(t.db);
    expect((await load(id)).eligibilityStatus).toBe("ineligible");

    await saveProfile(t.db, profileWith("1998-06-15"));
    await recomputeAll(t.db);
    expect((await load(id)).eligibilityStatus).toBe("eligible");
  });

  describe("reporting changed verdicts", () => {
    it("records nothing on a first evaluation or when the user caused the change", async () => {
      await saveProfile(t.db, profileWith("1994-06-15"));
      const id = await addApplication(criteria(30));
      await recomputeAll(t.db, { report: true }); // not_evaluated -> ineligible
      expect(await load(id)).toMatchObject({
        previousEligibilityStatus: null,
        eligibilityChangedAt: null,
      });

      await saveProfile(t.db, profileWith("1998-06-15"));
      expect((await recomputeAll(t.db, { report: false })).changed).toBe(0);
      expect(await load(id)).toMatchObject({
        previousEligibilityStatus: null,
        eligibilityChangedAt: null,
      });
    });

    it("records the old status and the time when a reported recompute flips a verdict", async () => {
      await saveProfile(t.db, profileWith("1994-06-15"));
      const id = await addApplication(criteria(30));
      await recomputeAll(t.db);
      await saveProfile(t.db, profileWith("1998-06-15"));

      expect(await recomputeAll(t.db, { report: true, now: 9000 })).toMatchObject({ changed: 1 });
      expect(await load(id)).toMatchObject({
        eligibilityStatus: "eligible",
        previousEligibilityStatus: "ineligible",
        eligibilityChangedAt: 9000,
      });
    });

    it("does not record an unchanged verdict, and keeps an earlier report as it was", async () => {
      await saveProfile(t.db, profileWith("1994-06-15"));
      const id = await addApplication(criteria(30));
      await recomputeAll(t.db);
      await saveProfile(t.db, profileWith("1998-06-15"));
      await recomputeAll(t.db, { report: true, now: 9000 });

      expect((await recomputeAll(t.db, { report: true, now: 12000 })).changed).toBe(0);
      expect(await load(id)).toMatchObject({
        eligibilityChangedAt: 9000,
        eligibilityEvaluatedAt: 12000,
      });
    });

    it("a seeded discipline change that flips one verdict reports exactly that application", async () => {
      await saveProfile(t.db, profileWith("1994-06-15"));
      const needsEngineering = await addApplication({
        schema_version: 1,
        qualifications: {
          options: [{ min_level: "lvl:bachelor", disciplines: ["disc:engineering"] }],
        },
      });
      const unaffected = await addApplication(criteria(40));
      await recomputeAll(t.db);
      expect((await load(needsEngineering)).eligibilityStatus).toBe("eligible");

      // A later seed release moves Computer Science out of the Engineering tree.
      await t.db
        .update(refDisciplines)
        .set({ parentKey: null })
        .where(eq(refDisciplines.key, "disc:cs"));
      expect(await recomputeAll(t.db, { report: true, now: 7000 })).toMatchObject({ changed: 1 });

      expect(await load(needsEngineering)).toMatchObject({
        eligibilityStatus: "ineligible",
        previousEligibilityStatus: "eligible",
        eligibilityChangedAt: 7000,
      });
      expect(await load(unaffected)).toMatchObject({ eligibilityChangedAt: null });
    });
  });

  it("never overwrites an override or its note", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const id = await addApplication(criteria(30));
    await t.db
      .update(applications)
      .set({ eligibilityOverride: "eligible", eligibilityOverrideNote: "Notice says 33 for OBC" })
      .where(eq(applications.id, id));

    await recomputeAll(t.db, { report: true });
    expect(await load(id)).toMatchObject({
      eligibilityStatus: "ineligible",
      eligibilityOverride: "eligible",
      eligibilityOverrideNote: "Notice says 33 for OBC",
    });
  });
});

describe("saveProfileAndRequestRecompute", () => {
  it("saves the profile and queues one quiet recompute, however often it is saved", async () => {
    await saveProfileAndRequestRecompute(t.db, profileWith("1994-06-15"));
    await saveProfileAndRequestRecompute(t.db, profileWith("1995-06-15"));

    const queued = await t.db.select().from(tasks);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      type: "recompute_eligibility",
      status: "queued",
      dedupeKey: RECOMPUTE_PROFILE_KEY,
      payload: { report: false },
    });
  });

  it("does not swallow a queued task that must report", async () => {
    await seedLookups(t, { categories: [], regions: [], qualificationLevels: [], disciplines: [] }); // deprecates everything: queues a reporting task
    await saveProfileAndRequestRecompute(t.db, profileWith("1994-06-15"));

    const keys = (await t.db.select().from(tasks)).map((row) => row.dedupeKey).sort();
    expect(keys).toEqual([RECOMPUTE_ALL_KEY, RECOMPUTE_PROFILE_KEY].sort());
  });

  it("queues nothing when the profile write fails", async () => {
    await expect(
      saveProfileAndRequestRecompute(t.db, null as unknown as Parameters<typeof saveProfile>[1]),
    ).rejects.toThrow();
    expect(await t.db.select().from(tasks)).toHaveLength(0);
  });
});

describe("listVerdictChanges", () => {
  it("lists only reported flips, with the application's names and the reason", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const flipped = await addApplication(criteria(30), { title: "Junior Assistant" });
    await addApplication(criteria(40));
    await recomputeAll(t.db);
    expect(await listVerdictChanges(t.db)).toEqual([]);

    await saveProfile(t.db, profileWith("1998-06-15"));
    await recomputeAll(t.db, { report: true, now: 4000 });

    expect(await listVerdictChanges(t.db)).toEqual([
      {
        applicationId: flipped,
        jobId: expect.any(String),
        stage: "DISCOVERED",
        organization: "Org",
        title: "Junior Assistant",
        previousStatus: "ineligible",
        status: "eligible",
        reason: null,
        changedAt: 4000,
      },
    ]);
  });

  it("lists the newest first", async () => {
    await saveProfile(t.db, profileWith("1994-06-15"));
    const first = await addApplication(criteria(30), { title: "A" });
    const second = await addApplication(criteria(30), { title: "B" });
    await recomputeAll(t.db);
    await saveProfile(t.db, profileWith("1998-06-15"));
    await recomputeApplication(t.db, first, { report: true, now: 1000 });
    await recomputeApplication(t.db, second, { report: true, now: 2000 });
    expect((await listVerdictChanges(t.db)).map((c) => c.applicationId)).toEqual([second, first]);
  });
});

describe("requestRecomputeIfEngineChanged", () => {
  it("queues nothing when there are no applications or all verdicts are current", async () => {
    expect(await requestRecomputeIfEngineChanged(t.db)).toBe(false);
    await saveProfile(t.db, profileWith("1994-06-15"));
    const id = await addApplication(criteria(30));
    expect(await requestRecomputeIfEngineChanged(t.db)).toBe(false); // never evaluated: no version yet
    await recomputeApplication(t.db, id);
    expect(await requestRecomputeIfEngineChanged(t.db)).toBe(false);
    expect(await t.db.select().from(tasks)).toHaveLength(0);
  });

  it("queues one reporting recompute when a verdict came from another engine version", async () => {
    const id = await addApplication(criteria(30));
    await t.db
      .update(applications)
      .set({ engineVersion: ENGINE_VERSION - 1 })
      .where(eq(applications.id, id));

    expect(await requestRecomputeIfEngineChanged(t.db)).toBe(true);
    expect(await requestRecomputeIfEngineChanged(t.db)).toBe(false); // already queued
    const queued = await t.db.select().from(tasks);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ dedupeKey: RECOMPUTE_ALL_KEY, payload: { report: true } });
  });
});

describe("setEligibilityOverride", () => {
  it("sets an override with its note, and clears both together", async () => {
    const id = await addApplication(criteria(30));
    expect(
      await setEligibilityOverride(t.db, id, { override: "eligible", note: "Notice gives 33" }),
    ).toBe(true);
    expect(await load(id)).toMatchObject({
      eligibilityOverride: "eligible",
      eligibilityOverrideNote: "Notice gives 33",
    });
    await setEligibilityOverride(t.db, id, { override: null });
    expect(await load(id)).toMatchObject({
      eligibilityOverride: null,
      eligibilityOverrideNote: null,
    });
  });

  it("returns false for an unknown application", async () => {
    expect(await setEligibilityOverride(t.db, "missing", { override: null })).toBe(false);
  });

  it("requires a note when an override is set, and nothing else when it is cleared", () => {
    const parse = (input: unknown) => eligibilityOverrideInputSchema.safeParse(input).success;
    expect(parse({ override: "eligible", note: "  " })).toBe(false);
    expect(parse({ override: "eligible" })).toBe(false);
    expect(parse({ override: "maybe", note: "x" })).toBe(false);
    expect(parse({ override: null, note: "x" })).toBe(false);
    expect(parse({ override: "ineligible", note: "x".repeat(501) })).toBe(false);
    expect(parse({ override: "ineligible", note: " Needs 5 years " })).toBe(true);
    expect(parse({ override: null })).toBe(true);
  });
});
