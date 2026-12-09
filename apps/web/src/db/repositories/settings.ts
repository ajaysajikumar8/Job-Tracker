import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { settings } from "../schema";
import {
  clipTokenSchema,
  DEFAULT_FOLLOW_UP_THRESHOLDS,
  type FollowUpThresholds,
  followUpThresholdsSchema,
  lastRestoreSchema,
  type ScheduledBackup,
  type ScraperSettings,
  type ScraperSource,
  scheduledBackupSchema,
  scraperRunSchema,
  scraperSettingsSchema,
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

export const SCHEDULED_BACKUP = "scheduled_backup";

export async function getScheduledBackup(db: Executor): Promise<ScheduledBackup | undefined> {
  return scheduledBackupSchema.safeParse(await getSetting(db, SCHEDULED_BACKUP)).data;
}

export const SCRAPER = "scraper";

/** The scraper's switch and keywords; undefined until they are saved, which means off. */
export async function getScraperSettings(db: Executor) {
  return scraperSettingsSchema.safeParse(await getSetting(db, SCRAPER)).data;
}

export async function setScraperSettings(
  db: Executor,
  value: ScraperSettings,
  now = Date.now(),
): Promise<void> {
  await setSetting(db, SCRAPER, scraperSettingsSchema.parse(value), now);
}

/** FreeJobAlert's run state kept its first key, so nothing stored before there were sources moves. */
export const SCRAPER_RUN = "scraper_run";

export const scraperRunKey = (source: ScraperSource) =>
  source === "freejobalert" ? SCRAPER_RUN : `${SCRAPER_RUN}_${source}`;

export async function getScraperRun(db: Executor, source: ScraperSource) {
  return scraperRunSchema.safeParse(await getSetting(db, scraperRunKey(source))).data;
}

export const LAST_RESTORE = "last_restore";

/** What the last restore recorded, or null if none, or if the stored value is unusable. */
export async function getLastRestore(db: Executor) {
  const parsed = lastRestoreSchema.safeParse(await getSetting(db, LAST_RESTORE));
  return parsed.success ? parsed.data : null;
}

/** The name makes it a secret setting (ADR 0008), so it never enters a backup. */
export const CLIP_TOKEN_HASH = "clip_token_hash";

const sha256 = (value: string) => createHash("sha256").update(value).digest();

/**
 * A new pairing token for the browser clipper (ADR 0007). Only its hash is stored, so the returned
 * value cannot be shown again. Replaces any earlier token.
 */
export async function createClipToken(db: Executor, now = Date.now()): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await setSetting(
    db,
    CLIP_TOKEN_HASH,
    { hash: sha256(token).toString("hex"), createdAt: now },
    now,
  );
  return token;
}

export async function revokeClipToken(db: Executor): Promise<void> {
  await db.delete(settings).where(eq(settings.key, CLIP_TOKEN_HASH));
}

async function storedClipToken(db: Executor) {
  const parsed = clipTokenSchema.safeParse(await getSetting(db, CLIP_TOKEN_HASH));
  return parsed.success ? parsed.data : null;
}

/** When the current pairing token was made, or null if the clipper is not paired. */
export async function getClipTokenCreatedAt(db: Executor): Promise<number | null> {
  return (await storedClipToken(db))?.createdAt ?? null;
}

export async function verifyClipToken(db: Executor, token: string): Promise<boolean> {
  const stored = await storedClipToken(db);
  // Both sides are SHA-256 digests, so the lengths always match and the comparison is constant-time.
  return stored !== null && timingSafeEqual(sha256(token), Buffer.from(stored.hash, "hex"));
}
