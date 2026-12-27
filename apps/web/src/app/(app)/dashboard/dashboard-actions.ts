"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { closeStale, storeDismissal } from "../../../db/repositories/bound";
import { reminderDismissalInputSchema } from "../../../db/validation";
import { assertWritable } from "../../../write-guard";

export type DismissResult = { ok: true } | { ok: false; error: string };

export async function dismissReminderAction(input: unknown): Promise<DismissResult> {
  assertWritable();
  const parsed = reminderDismissalInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "This reminder could not be dismissed." };
  await storeDismissal(parsed.data);
  revalidatePath("/dashboard");
  return { ok: true };
}

export type CloseStaleResult =
  | { ok: true; closed: number; skipped: number }
  | { ok: false; error: string };

/** Closes the applications the user ticked as "no response". Nothing is ever closed on its own. */
export async function closeStaleAction(applicationIds: unknown): Promise<CloseStaleResult> {
  assertWritable();
  const parsed = z.array(z.string().min(1).max(64)).min(1).max(200).safeParse(applicationIds);
  if (!parsed.success) return { ok: false, error: "Choose at least one application to close." };
  const result = await closeStale(parsed.data);
  revalidatePath("/dashboard");
  revalidatePath("/private");
  return { ok: true, ...result };
}
