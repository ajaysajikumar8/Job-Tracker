import { describe, expect, it } from "vitest";
import {
  BACKUP_STALE_DAYS,
  backupReminder,
  cutoffReminder,
  deadlineInstant,
  deadlineReminder,
  dismissalKey,
  RESTORE_NOTICE_DAYS,
  restoreReminder,
  revisionReminder,
  verdictReminder,
} from "./reminders";

const at = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime();
const job = (deadlineOn: string | null, deadlineTime: string | null = null) => ({
  jobId: "job-1",
  title: "Clerk",
  organization: "Kerala PSC",
  deadlineOn,
  deadlineTime,
});

describe("deadlineInstant", () => {
  it("is the given local time, or the end of the day when none is given", () => {
    expect(deadlineInstant("2026-03-15", "17:30")).toBe(at(2026, 3, 15, 17, 30));
    const endOfDay = deadlineInstant("2026-03-15", null);
    expect(endOfDay).toBeGreaterThanOrEqual(at(2026, 3, 15, 23, 59));
    expect(endOfDay).toBeLessThan(at(2026, 3, 16));
  });

  it("throws on a bad date instead of guessing", () => {
    expect(() => deadlineInstant("15/03/2026", null)).toThrow(RangeError);
  });
});

describe("deadlineReminder", () => {
  it("reminds within 24 hours, with the hours left rounded up", () => {
    const reminder = deadlineReminder(job("2026-03-15", "17:00"), at(2026, 3, 15, 12, 30));
    expect(reminder).toMatchObject({
      type: "deadline_24h",
      subject: "job-1",
      jobId: "job-1",
      triggerKey: "2026-03-15T17:00",
      severity: "bad",
      message: "Clerk at Kerala PSC closes in 5 hours.",
    });
  });

  it("says '1 hour' for the last hour, and reminds up to exactly 24 hours ahead", () => {
    expect(
      deadlineReminder(job("2026-03-15", "17:00"), at(2026, 3, 15, 16, 30))?.message,
    ).toContain("in 1 hour.");
    expect(deadlineReminder(job("2026-03-16", "17:00"), at(2026, 3, 15, 17, 0))).toBeDefined();
  });

  it("does not remind further than 24 hours ahead, after the deadline, or with no deadline", () => {
    expect(deadlineReminder(job("2026-03-16", "17:01"), at(2026, 3, 15, 17, 0))).toBeUndefined();
    expect(deadlineReminder(job("2026-03-15", "17:00"), at(2026, 3, 15, 17, 1))).toBeUndefined();
    expect(deadlineReminder(job(null), at(2026, 3, 15))).toBeUndefined();
  });

  it("keys the trigger on the deadline, so a moved deadline reminds again", () => {
    const first = deadlineReminder(job("2026-03-15"), at(2026, 3, 15, 8));
    const moved = deadlineReminder(job("2026-03-16"), at(2026, 3, 16, 8));
    expect(first?.triggerKey).toBe("2026-03-15Tend");
    expect(moved?.triggerKey).not.toBe(first?.triggerKey);
  });
});

describe("verdictReminder", () => {
  const change = {
    applicationId: "app-1",
    jobId: "job-1",
    title: "Clerk",
    organization: "Kerala PSC",
    previousStatus: "eligible",
    status: "ineligible",
    reason: "Age 31 is above the limit of 30.",
    changedAt: 7000,
  };

  it("names the old and new status and the reason, and keys on the change time", () => {
    expect(verdictReminder(change)).toEqual({
      type: "verdict_changed",
      subject: "app-1",
      triggerKey: "7000",
      jobId: "job-1",
      severity: "warn",
      message:
        "Clerk at Kerala PSC: eligibility changed from Eligible to Ineligible. Age 31 is above the limit of 30.",
    });
  });

  it("leaves the reason out when there is none, and falls back to the raw status", () => {
    const message = verdictReminder({
      ...change,
      reason: null,
      previousStatus: "mystery",
      status: "eligible",
    }).message;
    expect(message).toBe("Clerk at Kerala PSC: eligibility changed from mystery to Eligible.");
  });
});

describe("cutoffReminder", () => {
  const stale = {
    applicationId: "app-1",
    jobId: "job-1",
    title: "Clerk",
    organization: "Kerala PSC",
    deadlineOn: "2026-04-20",
    asOn: "2026-04-01",
  };

  it("names both dates, opens the edit form and keys on the pair", () => {
    expect(cutoffReminder(stale)).toEqual({
      type: "cutoff_stale",
      subject: "app-1",
      triggerKey: "2026-04-20|2026-04-01",
      jobId: "job-1",
      href: "/jobs/job-1/edit",
      actionLabel: "Check cutoff",
      severity: "warn",
      message:
        "Clerk at Kerala PSC: the last date is now 2026-04-20, but ages are counted on 2026-04-01. Check the cutoff date.",
    });
  });

  it("comes back under a new key when either date moves", () => {
    const key = (s: typeof stale) => cutoffReminder(s).triggerKey;
    expect(key({ ...stale, deadlineOn: "2026-05-02" })).not.toBe(key(stale));
    expect(key({ ...stale, asOn: "2026-04-10" })).not.toBe(key(stale));
  });
});

describe("revisionReminder", () => {
  const subject = { rootId: "root-1", title: "Maths", due: 6, latestDue: "2026-12-07" };

  it("names the subject and how many topics are due, and keys on the latest due date", () => {
    expect(revisionReminder(subject)).toEqual({
      type: "revision_due",
      subject: "root-1",
      triggerKey: "2026-12-07",
      jobId: null,
      href: "/learn",
      actionLabel: "Open",
      severity: "warn",
      message: "Maths: 6 topics are due for revision.",
    });
  });

  it("says one topic in the singular", () => {
    expect(revisionReminder({ ...subject, due: 1 }).message).toBe(
      "Maths: 1 topic is due for revision.",
    );
  });
});

describe("dismissalKey", () => {
  it("joins the three parts", () => {
    expect(dismissalKey("deadline_24h", "job-1", "2026-03-15Tend")).toBe(
      "deadline_24h|job-1|2026-03-15Tend",
    );
  });
});

describe("backupReminder", () => {
  const day = 86_400_000;
  const now = at(2026, 12, 1, 12);

  it("reminds when there has never been a backup", () => {
    expect(backupReminder(null, now)).toMatchObject({
      type: "backup_stale",
      subject: "backup",
      triggerKey: "never",
      href: "/settings/backups",
      actionLabel: "Back up now",
      severity: "warn",
    });
    expect(backupReminder(null, now)?.message).toContain("never backed up");
  });

  it("stays quiet for 30 days, then reminds with how long it has been", () => {
    expect(BACKUP_STALE_DAYS).toBe(30);
    expect(backupReminder(now - 30 * day, now)).toBeUndefined();
    expect(backupReminder(now - 30 * day - 1, now)).toBeUndefined(); // not yet a full 31 days
    expect(backupReminder(now - 31 * day, now)?.message).toBe("Your last backup was 31 days ago.");
    expect(backupReminder(now - 90 * day, now)?.message).toBe("Your last backup was 90 days ago.");
  });

  it("is keyed on the backup, so a new backup that goes stale again reminds again", () => {
    const first = backupReminder(now - 40 * day, now);
    const later = backupReminder(now + 5 * day - 31 * day, now + 5 * day);
    expect(first?.triggerKey).not.toBe(later?.triggerKey);
    expect(backupReminder(null, now)?.triggerKey).not.toBe(first?.triggerKey);
  });
});

describe("restoreReminder", () => {
  const pair = "If you use the browser clipper, pair it again in Settings → Browser clipper.";
  const day = 86_400_000;
  const now = at(2026, 12, 1, 12);
  const restore = {
    at: now - day,
    backup_created_at: "2026-11-28T17:14:07.367Z",
    pre_restore: "pre-restore-x.zip",
  };

  it("says when the backup was made and where the previous data went", () => {
    expect(restoreReminder(restore, now)).toMatchObject({
      type: "restore_done",
      subject: "restore",
      triggerKey: String(restore.at),
      href: "/settings/restore",
      message: `Your data was restored from a backup made on 2026-11-28. What was here before is saved as pre-restore-x.zip (see Settings → Restore). ${pair}`,
    });
  });

  it("leaves out the previous-data sentence on an install that had nothing", () => {
    expect(restoreReminder({ ...restore, pre_restore: null }, now)?.message).toBe(
      `Your data was restored from a backup made on 2026-11-28. ${pair}`,
    );
  });

  it("adds the API key hint only when the restored settings need a key", () => {
    const hint = "Your API key is not stored in backups: enter it again in Settings → AI.";
    expect(restoreReminder(restore, now, true)?.message).toBe(
      `Your data was restored from a backup made on 2026-11-28. What was here before is saved as pre-restore-x.zip (see Settings → Restore). ${hint} ${pair}`,
    );
    expect(restoreReminder(restore, now, false)?.message).not.toContain("API key");
    expect(restoreReminder(restore, now)?.message).not.toContain("API key");
  });

  it("goes away after two weeks, and for an install that never restored", () => {
    expect(RESTORE_NOTICE_DAYS).toBe(14);
    expect(restoreReminder({ ...restore, at: now - 14 * day }, now)).toBeDefined();
    expect(restoreReminder({ ...restore, at: now - 14 * day - 1 }, now)).toBeUndefined();
    expect(restoreReminder(null, now)).toBeUndefined();
  });
});
