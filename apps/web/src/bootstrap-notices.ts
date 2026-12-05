import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

// What went wrong at start-up, for the app to show (ADR 0008 step 8, ADR 0010). A file, not a
// database row: the database may be what failed, and the web app reads this without opening one.

const noticesSchema = z.array(
  z.strictObject({ kind: z.enum(["restore_failed", "seed_failed"]), message: z.string() }),
);
export type BootstrapNotice = z.infer<typeof noticesSchema>[number];

const noticesPath = (dataDir: string) =>
  join(/*turbopackIgnore: true*/ dataDir, "bootstrap-notices.json");

const isRestoreFailure = (notice: BootstrapNotice) => notice.kind === "restore_failed";

/** A missing or unreadable file means there is nothing to show: every page reads this. */
export function readNotices(dataDir: string): BootstrapNotice[] {
  try {
    const text = readFileSync(/*turbopackIgnore: true*/ noticesPath(dataDir), "utf8");
    return noticesSchema.parse(JSON.parse(text));
  } catch {
    return [];
  }
}

function writeNotices(dataDir: string, notices: BootstrapNotice[]) {
  if (notices.length === 0) rmSync(noticesPath(dataDir), { force: true });
  else writeFileSync(noticesPath(dataDir), JSON.stringify(notices));
}

/**
 * Saves what this start found. A failed restore is not tried again, so its notice stays until the
 * user dismisses it or a later restore succeeds. Any other notice is about this start only.
 */
export function saveNotices(dataDir: string, found: BootstrapNotice[], restored: boolean) {
  const superseded = restored || found.some(isRestoreFailure);
  const earlier = superseded ? [] : readNotices(dataDir).filter(isRestoreFailure);
  writeNotices(dataDir, [...earlier, ...found]);
}

export const restoreFailure = (dataDir: string) =>
  readNotices(dataDir).find(isRestoreFailure)?.message;

export function dismissRestoreFailure(dataDir: string) {
  writeNotices(
    dataDir,
    readNotices(dataDir).filter((notice) => !isRestoreFailure(notice)),
  );
}
