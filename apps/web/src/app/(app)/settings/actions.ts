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
  storeClipToken,
} from "../../../db/repositories/bound";
import { assertWritable } from "../../../write-guard";

export type StartBackupResult = { ok: true; alreadyQueued: boolean };

/** Queues a backup for the worker to build. The page watches the task until it ends. */
export async function startBackupAction(): Promise<StartBackupResult> {
  assertWritable();
  const queued = await startBackup();
  revalidatePath("/settings");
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
  revalidatePath("/settings");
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
  revalidatePath("/settings");
  return { token };
}

export async function revokeClipTokenAction(): Promise<void> {
  assertWritable();
  await removeClipToken();
  revalidatePath("/settings");
}
