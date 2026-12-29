"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { UPLOAD_NAME } from "../../../backup/restore";
import { dismissRestoreFailure } from "../../../bootstrap-notices";
import { dataDir } from "../../../data-dir";
import {
  removeClipToken,
  startBackup,
  startRestore,
  startScrape,
  storeClipToken,
  storeScraper,
} from "../../../db/repositories/bound";
import { runnableSources, type ScraperSource, scraperSettingsSchema } from "../../../db/validation";
import { assertWritable } from "../../../write-guard";

export type StartBackupResult = { ok: true; alreadyQueued: boolean };

/** Queues a backup for the worker to build. The page watches the task until it ends. */
export async function startBackupAction(): Promise<StartBackupResult> {
  assertWritable();
  const queued = await startBackup();
  revalidatePath("/settings", "layout");
  return { ok: true, alreadyQueued: !queued };
}

const restoreInputSchema = z.strictObject({
  upload: z.string().regex(UPLOAD_NAME),
  key: z.string().regex(/^[0-9a-fA-F]{64}$/, "Enter the 64-character recovery key of that backup."),
});

export type StartRestoreResult = { ok: true } | { ok: false; error: string };

/**
 * Queues the restore of an uploaded backup. The key travels in the task payload until the worker
 * has decrypted the backup, then is removed (ADR 0008).
 */
export async function startRestoreAction(input: unknown): Promise<StartRestoreResult> {
  assertWritable();
  const parsed = restoreInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "That restore request is not valid.",
    };
  }
  if ((await startRestore(parsed.data)) === "busy") {
    return { ok: false, error: "A restore is already in progress." };
  }
  revalidatePath("/settings", "layout");
  return { ok: true };
}

/** Hides the warning that the last restore could not be put in place. */
export async function dismissRestoreFailureAction(): Promise<void> {
  assertWritable();
  dismissRestoreFailure(dataDir());
  revalidatePath("/", "layout");
}

/** Makes a new pairing token for the browser clipper. This response is the only time it is shown. */
export async function createClipTokenAction(): Promise<{ token: string }> {
  assertWritable();
  const token = await storeClipToken();
  revalidatePath("/settings", "layout");
  return { token };
}

export async function revokeClipTokenAction(): Promise<void> {
  assertWritable();
  await removeClipToken();
  revalidatePath("/settings", "layout");
}

export type SaveScraperResult =
  | { ok: true; queued: ScraperSource[] }
  | { ok: false; error: string };

export async function saveScraperAction(input: unknown): Promise<SaveScraperResult> {
  assertWritable();
  const parsed = scraperSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Use at most 50 keywords, each of up to 60 characters." };
  }
  if (parsed.data.enabled && parsed.data.sources.length === 0) {
    return { ok: false, error: "Choose at least one place to look before switching it on." };
  }
  if (parsed.data.enabled && runnableSources(parsed.data).length === 0) {
    return { ok: false, error: "Add at least one keyword before switching it on." };
  }
  const queued = await storeScraper(parsed.data);
  revalidatePath("/", "layout");
  return { ok: true, queued };
}

export type RunScraperResult = { ok: true; queued: ScraperSource[] } | { ok: false; error: string };

const NOT_STARTED = {
  off: "Switch the scraper on and choose where to look first.",
  busy: "A run is already queued or going for every place you chose.",
  held: "Every place you chose asked us to wait. Try again later.",
} as const;

/** Queues a run now, outside the daily limit. The page watches the task until it ends. */
export async function runScraperNowAction(): Promise<RunScraperResult> {
  assertWritable();
  const result = await startScrape();
  revalidatePath("/settings", "layout");
  return result.status === "queued"
    ? { ok: true, queued: result.sources }
    : { ok: false, error: NOT_STARTED[result.status] };
}
