import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb } from "../testing";
import { DEFAULT_FOLLOW_UP_THRESHOLDS, followUpThresholdsSchema } from "../validation";
import {
  FOLLOW_UP_THRESHOLDS,
  getFollowUpThresholds,
  setFollowUpThresholds,
  setSetting,
} from "./settings";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

describe("follow-up thresholds", () => {
  it("default to 7, 5 and 45 days", async () => {
    expect(DEFAULT_FOLLOW_UP_THRESHOLDS).toEqual({
      applied_days: 7,
      assessment_days: 5,
      cold_days: 45,
    });
    expect(await getFollowUpThresholds(t.db)).toEqual(DEFAULT_FOLLOW_UP_THRESHOLDS);
  });

  it("are stored and read back", async () => {
    const custom = { applied_days: 10, assessment_days: 3, cold_days: 60 };
    await setFollowUpThresholds(t.db, custom);
    expect(await getFollowUpThresholds(t.db)).toEqual(custom);
  });

  it("fall back to the defaults when the stored value is unusable, and refuse to store one", async () => {
    await setSetting(t.db, FOLLOW_UP_THRESHOLDS, { applied_days: "soon" });
    expect(await getFollowUpThresholds(t.db)).toEqual(DEFAULT_FOLLOW_UP_THRESHOLDS);
    await expect(
      setFollowUpThresholds(t.db, { applied_days: 0, assessment_days: 5, cold_days: 45 }),
    ).rejects.toThrow();
  });

  it("accept whole days from 1 to 365 only", () => {
    const ok = { applied_days: 7, assessment_days: 5, cold_days: 45 };
    expect(followUpThresholdsSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { applied_days: 0 },
      { cold_days: 366 },
      { assessment_days: 2.5 },
      { extra: 1 },
    ]) {
      expect(followUpThresholdsSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
    }
  });
});
