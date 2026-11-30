import { describe, expect, it } from "vitest";
import {
  deriveFollowUps,
  FOLLOW_UP_CAP,
  type FollowUpCandidate,
  type FollowUpThresholds,
} from "./followups";

const thresholds: FollowUpThresholds = { applied_days: 7, assessment_days: 5, cold_days: 45 };
const day = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
const now = day(2026, 3, 20);

let counter = 0;
const candidate = (extra: Partial<FollowUpCandidate> = {}): FollowUpCandidate => {
  counter += 1;
  return {
    applicationId: `app-${counter}`,
    jobId: `job-${counter}`,
    title: "Dev",
    organization: "Acme",
    stage: "APPLIED",
    enteredAt: day(2026, 3, 12), // 8 days before `now`
    lastContactAt: null,
    nextActionDue: null,
    hasRecruiterContact: true,
    followUps: 0,
    ...extra,
  };
};
const run = (list: FollowUpCandidate[]) => deriveFollowUps(list, thresholds, now);

describe("awaiting a reply", () => {
  it("reminds for an APPLIED application with a recruiter contact, 8 days old", () => {
    const c = candidate();
    expect(run([c])).toEqual([
      expect.objectContaining({
        type: "followup",
        subject: c.applicationId,
        jobId: c.jobId,
        triggerKey: "2026-03-19", // applied 12 March + 7 days
        message: "No reply from Acme in 8 days.",
        severity: "warn",
      }),
    ]);
  });

  it("does not remind before the threshold, or without a recruiter contact", () => {
    expect(run([candidate({ enteredAt: day(2026, 3, 14) })])).toEqual([]); // 6 days
    expect(run([candidate({ hasRecruiterContact: false })])).toEqual([]);
  });

  it("uses 5 days after an assessment or interview, with or without a contact", () => {
    for (const stage of ["ASSESSMENT", "INTERVIEW"]) {
      expect(
        run([candidate({ stage, hasRecruiterContact: false, enteredAt: day(2026, 3, 15) })]),
      ).toHaveLength(1);
      expect(run([candidate({ stage, enteredAt: day(2026, 3, 16) })])).toEqual([]);
    }
  });

  it("'Followed up' restarts the clock and returns after the next threshold", () => {
    const followedUp = candidate({ lastContactAt: day(2026, 3, 20) });
    expect(run([followedUp])).toEqual([]);
    expect(deriveFollowUps([followedUp], thresholds, day(2026, 3, 27))).toHaveLength(1);
    expect(deriveFollowUps([followedUp], thresholds, day(2026, 3, 26))).toEqual([]);
  });

  it("a snooze date replaces the threshold: hidden until that date, then shown", () => {
    const snoozed = candidate({ lastContactAt: day(2026, 3, 1), nextActionDue: "2026-03-25" });
    expect(run([snoozed])).toEqual([]);
    const reminders = deriveFollowUps([snoozed], thresholds, day(2026, 3, 25));
    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.triggerKey).toBe("2026-03-25");
  });

  it("returns with a new trigger after a new follow-up, so an earlier dismissal does not hide it", () => {
    const first = run([candidate()])[0];
    const later = deriveFollowUps(
      [candidate({ lastContactAt: day(2026, 3, 20) })],
      thresholds,
      day(2026, 4, 5),
    )[0];
    expect(first?.triggerKey).not.toBe(later?.triggerKey);
  });

  it("suggests closing after repeated follow-ups", () => {
    expect(run([candidate({ followUps: 1 })])[0]?.message).toBe("No reply from Acme in 8 days.");
    expect(run([candidate({ followUps: 2 })])[0]?.message).toContain(
      "followed up 2 times; consider closing it as no response",
    );
  });

  it("says '1 day' for one day", () => {
    const one = deriveFollowUps(
      [candidate({ nextActionDue: "2026-03-19", enteredAt: day(2026, 3, 19) })],
      thresholds,
      now,
    );
    expect(one[0]?.message).toBe("No reply from Acme in 1 day.");
  });

  it("lists the oldest first", () => {
    const older = candidate({ enteredAt: day(2026, 3, 1) });
    const newer = candidate({ enteredAt: day(2026, 3, 12) });
    expect(run([newer, older]).map((r) => r.subject)).toEqual([
      older.applicationId,
      newer.applicationId,
    ]);
  });
});

describe("a grouped line", () => {
  const many = (n: number) => Array.from({ length: n }, () => candidate());

  it("stays individual up to the cap", () => {
    expect(run(many(FOLLOW_UP_CAP))).toHaveLength(FOLLOW_UP_CAP);
  });

  it("renders 20 stale applications as one line that names them all", () => {
    const list = many(20);
    const reminders = run(list);
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({
      type: "followup_group",
      jobId: null,
      message: "20 applications awaiting reply.",
    });
    expect(reminders[0]?.items).toHaveLength(20);
  });

  it("returns when its members change, but not when only their order does", () => {
    const list = many(FOLLOW_UP_CAP + 1);
    const key = run(list)[0]?.triggerKey;
    expect(run([...list].reverse())[0]?.triggerKey).toBe(key);
    expect(run([...list, candidate()])[0]?.triggerKey).not.toBe(key);
  });
});

describe("cold applications", () => {
  const cold = (extra: Partial<FollowUpCandidate> = {}) =>
    candidate({ hasRecruiterContact: false, enteredAt: day(2026, 2, 1), ...extra }); // 47 days

  it("joins one line after 45 days with no recruiter contact, naming the applications", () => {
    const a = cold();
    const b = cold();
    const [line] = run([a, b, candidate({ hasRecruiterContact: false })]);
    expect(line).toMatchObject({
      type: "cold_applications",
      jobId: null,
      message: "2 applications with no response. Close them?",
    });
    expect(line?.items?.map((i) => i.applicationId)).toEqual([a.applicationId, b.applicationId]);
  });

  it("says 'application' for one, and ignores a recent one or one with a contact", () => {
    expect(run([cold()])[0]?.message).toBe("1 application with no response. Close them?");
    expect(run([cold({ enteredAt: day(2026, 2, 10) })])).toEqual([]); // 38 days
    expect(run([cold({ hasRecruiterContact: true })])[0]?.type).toBe("followup");
  });

  it("a follow-up restarts its clock, and the line returns when the set changes", () => {
    expect(run([cold({ lastContactAt: day(2026, 3, 19) })])).toEqual([]);
    const one = run([cold()])[0]?.triggerKey;
    expect(run([cold(), cold()])[0]?.triggerKey).not.toBe(one);
  });
});

describe("dates", () => {
  it("counts calendar days across a month end", () => {
    const c = candidate({ enteredAt: day(2026, 2, 25) }); // due 4 March
    expect(run([c])[0]).toMatchObject({
      triggerKey: "2026-03-04",
      message: "No reply from Acme in 23 days.",
    });
  });
});
