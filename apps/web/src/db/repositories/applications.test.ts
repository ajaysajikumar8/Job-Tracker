import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applications, profile } from "../schema";
import { seedLookups } from "../seed/seed";
import { createTestDb } from "../testing";
import {
  followUpInputSchema,
  jobInputSchema,
  recruiterInputSchema,
  type StageChangeInput,
  stageChangeInputSchema,
} from "../validation";
import {
  changeStage,
  closeAsNoResponse,
  listStageHistory,
  recordFollowUp,
  setRecruiter,
} from "./applications";
import { createJob } from "./jobs";
import { getProfile, removeFocusSkill } from "./profile";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seedLookups(t);
});
afterEach(() => t.cleanup());

const newApplication = async () =>
  (
    await createJob(
      t.db,
      jobInputSchema.parse({ sector_type: "GOVERNMENT", organization: "Org", title: "Clerk" }),
      1000,
    )
  ).applicationId;
const move = (id: string, change: StageChangeInput, now: number) =>
  changeStage(t.db, id, stageChangeInputSchema.parse(change), now);
const load = async (id: string) =>
  (await t.db.select().from(applications).where(eq(applications.id, id)))[0];

describe("stageChangeInputSchema", () => {
  it("requires a reason for a rejection and forbids one otherwise", () => {
    const ok = (input: unknown) => stageChangeInputSchema.safeParse(input).success;
    expect(ok({ to: "REJECTED", rejection_reason: "no_response" })).toBe(true);
    expect(ok({ to: "REJECTED" })).toBe(false);
    expect(ok({ to: "APPLIED" })).toBe(true);
    expect(ok({ to: "APPLIED", rejection_reason: "rejected" })).toBe(false);
    expect(ok({ to: "REJECTED", rejection_reason: "ghosted" })).toBe(false);
  });

  it("refuses BACKLOG and unknown stages, trims the note and drops a blank one", () => {
    expect(stageChangeInputSchema.safeParse({ to: "BACKLOG" }).success).toBe(false);
    expect(stageChangeInputSchema.safeParse({ to: "DONE" }).success).toBe(false);
    expect(stageChangeInputSchema.parse({ to: "APPLIED", note: "  sent  " }).note).toBe("sent");
    expect(stageChangeInputSchema.parse({ to: "APPLIED", note: "   " }).note).toBeUndefined();
    expect(
      stageChangeInputSchema.safeParse({ to: "APPLIED", note: "x".repeat(1001) }).success,
    ).toBe(false);
  });
});

describe("changeStage", () => {
  it("moves forward, may skip a stage, and records each move", async () => {
    const id = await newApplication();
    expect(await move(id, { to: "APPLIED", note: "Sent online" }, 2000)).toEqual({ ok: true });
    expect(await move(id, { to: "INTERVIEW" }, 3000)).toEqual({ ok: true });

    expect((await load(id))?.lifecycleStage).toBe("INTERVIEW");
    const trail = await listStageHistory(t.db, id);
    expect(trail.map((r) => [r.fromStage, r.toStage, r.note])).toEqual([
      ["APPLIED", "INTERVIEW", null],
      ["DISCOVERED", "APPLIED", "Sent online"],
      [null, "DISCOVERED", null],
    ]);
  });

  it("refuses a backward or repeated move and an unknown application, changing nothing", async () => {
    const id = await newApplication();
    await move(id, { to: "ASSESSMENT" }, 2000);
    expect(await move(id, { to: "APPLIED" }, 3000)).toEqual({
      ok: false,
      reason: "invalid_transition",
    });
    expect(await move(id, { to: "ASSESSMENT" }, 3000)).toEqual({
      ok: false,
      reason: "invalid_transition",
    });
    expect(await move("missing", { to: "APPLIED" }, 3000)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect((await load(id))?.lifecycleStage).toBe("ASSESSMENT");
    expect(await listStageHistory(t.db, id)).toHaveLength(2);
  });

  it("stores a rejection's reason and note on the application and in the history row", async () => {
    const id = await newApplication();
    await move(id, { to: "REJECTED", rejection_reason: "rejected", note: "Cut-off was 78" }, 2000);
    expect(await load(id)).toMatchObject({
      lifecycleStage: "REJECTED",
      rejectionReason: "rejected",
      postMortemNotes: "Cut-off was 78",
    });
    expect((await listStageHistory(t.db, id))[0]).toMatchObject({
      toStage: "REJECTED",
      rejectionReason: "rejected",
      note: "Cut-off was 78",
    });
  });

  it.each(["no_response", "withdrawn"] as const)(
    "keeps a note after %s in the history only, never as a post-mortem",
    async (rejection_reason) => {
      const id = await newApplication();
      await move(id, { to: "REJECTED", rejection_reason, note: "Took another offer" }, 2000);
      expect((await load(id))?.postMortemNotes).toBeNull();
      expect((await listStageHistory(t.db, id))[0]?.note).toBe("Took another offer");
    },
  );

  it("adds focus skills with a rejection, once each whatever the case", async () => {
    const first = await newApplication();
    const second = await newApplication();
    const rejected = { to: "REJECTED", rejection_reason: "rejected" } as const;
    await move(first, { ...rejected, focus_skills: [" System Design ", "system design"] }, 2000);
    await move(second, { ...rejected, focus_skills: ["SYSTEM DESIGN", "SQL"] }, 3000);
    expect((await getProfile(t.db))?.focusSkills).toEqual(["System Design", "SQL"]);

    await removeFocusSkill(t.db, "system design");
    expect((await getProfile(t.db))?.focusSkills).toEqual(["SQL"]);
  });

  it("adds no focus skill when the move is refused", async () => {
    const id = await newApplication();
    const rejected = { to: "REJECTED", rejection_reason: "rejected" } as const;
    await move(id, rejected, 2000);
    expect(await move(id, { ...rejected, focus_skills: ["SQL"] }, 3000)).toEqual({
      ok: false,
      reason: "invalid_transition",
    });
    expect(await getProfile(t.db)).toBeUndefined();
  });

  it("refuses focus skills with any other move", () => {
    for (const change of [
      { to: "APPLIED", focus_skills: ["SQL"] },
      { to: "REJECTED", rejection_reason: "withdrawn", focus_skills: ["SQL"] },
    ]) {
      expect(stageChangeInputSchema.safeParse(change).success).toBe(false);
    }
  });

  it("keeps an earlier note when a rejection comes without one", async () => {
    const id = await newApplication();
    await move(id, { to: "REJECTED", rejection_reason: "rejected", note: "First note" }, 2000);
    await move(id, { to: "APPLIED" }, 3000);
    await move(id, { to: "REJECTED", rejection_reason: "withdrawn" }, 4000);
    expect((await load(id))?.postMortemNotes).toBe("First note");
  });

  it("a reopened no_response application shows the full trail", async () => {
    const id = await newApplication();
    await move(id, { to: "APPLIED" }, 2000);
    await move(
      id,
      { to: "REJECTED", rejection_reason: "no_response", note: "Never heard back" },
      3000,
    );
    await move(id, { to: "INTERVIEW", note: "They wrote back" }, 4000);

    expect(await load(id)).toMatchObject({
      lifecycleStage: "INTERVIEW",
      rejectionReason: null,
      postMortemNotes: null,
    });
    const trail = await listStageHistory(t.db, id);
    expect(trail.map((r) => [r.fromStage, r.toStage, r.rejectionReason, r.note])).toEqual([
      ["REJECTED", "INTERVIEW", null, "They wrote back"],
      ["APPLIED", "REJECTED", "no_response", "Never heard back"],
      ["DISCOVERED", "APPLIED", null, null],
      [null, "DISCOVERED", null, null],
    ]);
  });

  it("a later rejection cannot erase the earlier note, which stays in the history", async () => {
    const id = await newApplication();
    await move(id, { to: "REJECTED", rejection_reason: "rejected", note: "Round one note" }, 2000);
    await move(id, { to: "APPLIED" }, 3000);
    await move(id, { to: "REJECTED", rejection_reason: "rejected", note: "Round two note" }, 4000);
    const notes = (await listStageHistory(t.db, id)).map((r) => r.note);
    expect(notes).toContain("Round one note");
    expect(notes).toContain("Round two note");
  });

  it("refuses to reject an application that is already rejected", async () => {
    const id = await newApplication();
    await move(id, { to: "REJECTED", rejection_reason: "rejected" }, 2000);
    expect(await move(id, { to: "REJECTED", rejection_reason: "withdrawn" }, 3000)).toEqual({
      ok: false,
      reason: "invalid_transition",
    });
  });

  it("rolls the move back with its history when the verdict refresh on reopen fails", async () => {
    const id = await newApplication();
    await move(id, { to: "REJECTED", rejection_reason: "rejected" }, 2000);
    // A stored profile that no longer matches its schema makes the recompute throw.
    await t.db.insert(profile).values({ id: 1, manualDemographics: { dob: "not-a-date" } });
    await expect(move(id, { to: "APPLIED" }, 3000)).rejects.toThrow();
    expect((await load(id))?.lifecycleStage).toBe("REJECTED");
    expect(await listStageHistory(t.db, id)).toHaveLength(2);
  });
});

describe("listStageHistory", () => {
  it("is empty for an unknown application", async () => {
    expect(await listStageHistory(t.db, "missing")).toEqual([]);
  });
});

describe("follow-ups", () => {
  const noon = new Date(2026, 2, 15, 12, 0).getTime(); // 15 March 2026
  const privateApplication = async (stage?: StageChangeInput["to"]) => {
    const id = (
      await createJob(
        t.db,
        jobInputSchema.parse({ sector_type: "PRIVATE", organization: "Acme", title: "Dev" }),
        1000,
      )
    ).applicationId;
    if (stage) await move(id, { to: stage }, 2000);
    return id;
  };
  const followUp = (id: string, input: unknown, now = noon) =>
    recordFollowUp(t.db, id, followUpInputSchema.parse(input), now);

  it("restarts the clock, clears an old snooze and leaves a trail entry", async () => {
    const id = await privateApplication("APPLIED");
    await t.db
      .update(applications)
      .set({ nextActionDue: "2026-03-01" })
      .where(eq(applications.id, id));
    expect(await followUp(id, {})).toEqual({ ok: true });

    expect(await load(id)).toMatchObject({ lastContactAt: noon, nextActionDue: null });
    expect((await listStageHistory(t.db, id))[0]).toMatchObject({
      fromStage: "APPLIED",
      toStage: "APPLIED",
      note: "Followed up",
      changedAt: noon,
    });
  });

  it("stores a snooze date, and names it in the trail", async () => {
    const id = await privateApplication("INTERVIEW");
    await followUp(id, { snooze_until: "2026-03-30" });
    expect(await load(id)).toMatchObject({ nextActionDue: "2026-03-30" });
    expect((await listStageHistory(t.db, id))[0]?.note).toBe(
      "Followed up; reminder snoozed until 2026-03-30",
    );
  });

  it("refuses a snooze that is not in the future, or not a date", async () => {
    const id = await privateApplication("APPLIED");
    expect(await followUp(id, { snooze_until: "2026-03-15" })).toEqual({
      ok: false,
      reason: "snooze_not_in_future",
    });
    expect(await followUp(id, { snooze_until: "2026-03-14" })).toMatchObject({ ok: false });
    expect(followUpInputSchema.safeParse({ snooze_until: "15/03/2026" }).success).toBe(false);
    expect(followUpInputSchema.parse({ snooze_until: "" }).snooze_until).toBeUndefined();
    expect((await load(id))?.lastContactAt).toBeNull();
  });

  it("only applies to a private application that is waiting for a reply", async () => {
    const discovered = await privateApplication();
    expect(await followUp(discovered, {})).toEqual({ ok: false, reason: "not_waiting" });
    const rejected = await privateApplication("APPLIED");
    await move(rejected, { to: "REJECTED", rejection_reason: "rejected" }, 3000);
    expect(await followUp(rejected, {})).toEqual({ ok: false, reason: "not_waiting" });
    expect(await followUp("missing", {})).toEqual({ ok: false, reason: "not_found" });
    const government = await newApplication();
    await move(government, { to: "APPLIED" }, 2000);
    expect(await followUp(government, {})).toEqual({ ok: false, reason: "not_private" });
  });

  it("sets and clears recruiter details, for private applications only", async () => {
    const id = await privateApplication("APPLIED");
    const data = (input: unknown) => recruiterInputSchema.parse(input);
    expect(
      await setRecruiter(
        t.db,
        id,
        data({ recruiter_name: " Asha ", recruiter_contact: "asha@acme.example" }),
      ),
    ).toEqual({ ok: true });
    expect(await load(id)).toMatchObject({
      recruiterName: "Asha",
      recruiterContact: "asha@acme.example",
    });

    await setRecruiter(t.db, id, data({ recruiter_name: "", recruiter_contact: "  " }));
    expect(await load(id)).toMatchObject({ recruiterName: null, recruiterContact: null });

    expect(await setRecruiter(t.db, "missing", data({}))).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await setRecruiter(t.db, await newApplication(), data({}))).toEqual({
      ok: false,
      reason: "not_private",
    });
    expect(recruiterInputSchema.safeParse({ recruiter_name: "x".repeat(201) }).success).toBe(false);
  });
});

describe("closeAsNoResponse", () => {
  it("closes only the chosen applications and leaves the rest alone", async () => {
    const [a, b, c] = [await newApplication(), await newApplication(), await newApplication()] as [
      string,
      string,
      string,
    ];
    for (const id of [a, b, c]) await move(id, { to: "APPLIED" }, 2000);

    expect(await closeAsNoResponse(t.db, [a, b], 5000)).toEqual({ closed: 2, skipped: 0 });
    expect((await load(a))?.lifecycleStage).toBe("REJECTED");
    expect(await load(a)).toMatchObject({ rejectionReason: "no_response" });
    expect((await load(c))?.lifecycleStage).toBe("APPLIED");
    expect((await listStageHistory(t.db, b))[0]).toMatchObject({
      toStage: "REJECTED",
      rejectionReason: "no_response",
    });
  });

  it("skips ones that cannot be closed, counts a repeated id once, and does nothing for an empty list", async () => {
    const id = await newApplication();
    await move(id, { to: "REJECTED", rejection_reason: "rejected" }, 2000);
    expect(await closeAsNoResponse(t.db, [id, "missing", id])).toEqual({ closed: 0, skipped: 2 });
    expect(await closeAsNoResponse(t.db, [])).toEqual({ closed: 0, skipped: 0 });
  });
});
