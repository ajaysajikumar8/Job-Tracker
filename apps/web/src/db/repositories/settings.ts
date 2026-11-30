import { eq } from "drizzle-orm";
import { settings } from "../schema";
import {
  DEFAULT_FOLLOW_UP_THRESHOLDS,
  type FollowUpThresholds,
  followUpThresholdsSchema,
  lastRestoreSchema,
} from "../validation";
import type { Executor } from "./executor";

export const RECOVERY_KEY_CONFIRMED = "recovery_key_confirmed";

export async function getSetting(db: Executor, key: string): Promise<unknown> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, key));
  return row?.value;
}

export async function setSetting(
  db: Executor,
  key: string,
  value: unknown,
  now = Date.now(),
): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: now } });
}

/** First-run gate (ADR 0009): true once the user has confirmed the recovery key is saved. */
export async function isRecoveryKeyConfirmed(db: Executor): Promise<boolean> {
  return (await getSetting(db, RECOVERY_KEY_CONFIRMED)) !== undefined;
}

export function confirmRecoveryKey(db: Executor, now = Date.now()): Promise<void> {
  return setSetting(db, RECOVERY_KEY_CONFIRMED, { at: now }, now);
}

export const FOLLOW_UP_THRESHOLDS = "follow_up_thresholds";

/** The stored thresholds, or the defaults when none are stored or the stored value is unusable. */
export async function getFollowUpThresholds(db: Executor): Promise<FollowUpThresholds> {
  const parsed = followUpThresholdsSchema.safeParse(await getSetting(db, FOLLOW_UP_THRESHOLDS));
  return parsed.success ? parsed.data : DEFAULT_FOLLOW_UP_THRESHOLDS;
}

export async function setFollowUpThresholds(
  db: Executor,
  thresholds: FollowUpThresholds,
  now = Date.now(),
): Promise<void> {
  await setSetting(db, FOLLOW_UP_THRESHOLDS, followUpThresholdsSchema.parse(thresholds), now);
}

export const LAST_RESTORE = "last_restore";

/** What the last restore recorded, or null if none, or if the stored value is unusable. */
export async function getLastRestore(db: Executor) {
  const parsed = lastRestoreSchema.safeParse(await getSetting(db, LAST_RESTORE));
  return parsed.success ? parsed.data : null;
}
