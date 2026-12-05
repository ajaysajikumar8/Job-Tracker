"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { BulkAcceptResult } from "../../../db/repositories/backlog";
import {
  storeBacklogAccept,
  storeBacklogAccepts,
  storeBacklogRejects,
  storeKeepBoth,
  storeTrackedUpdate,
} from "../../../db/repositories/bound";
import { jobInputSchema } from "../../../db/validation";
import { assertWritable } from "../../../write-guard";

const idSchema = z.string().min(1).max(64);
const idsSchema = z.array(idSchema).min(1).max(200);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
/** 2,000 pairs is every pair of a group of sixty. */
const keptSchema = z
  .array(z.strictObject({ subject: digest, triggerKey: digest }))
  .min(1)
  .max(2000);
const shownSchema = z.strictObject({ itemId: idSchema, jobId: idSchema, triggerKey: digest });

const refresh = () => {
  revalidatePath("/", "layout");
};

export type AcceptManyResult =
  | { ok: true; results: BulkAcceptResult[] }
  | { ok: false; error: string };

export async function acceptItemsAction(ids: unknown): Promise<AcceptManyResult> {
  assertWritable();
  const parsed = idsSchema.safeParse(ids);
  if (!parsed.success) return { ok: false, error: "Choose between 1 and 200 items." };
  const results = await storeBacklogAccepts(parsed.data);
  refresh();
  return { ok: true, results };
}

export type RejectManyResult = { ok: true; rejected: number } | { ok: false; error: string };

export async function rejectItemsAction(ids: unknown): Promise<RejectManyResult> {
  assertWritable();
  const parsed = idsSchema.safeParse(ids);
  if (!parsed.success) return { ok: false, error: "Choose between 1 and 200 items." };
  const rejected = await storeBacklogRejects(parsed.data);
  refresh();
  return { ok: true, rejected };
}

export type AcceptOneResult =
  | { ok: true; jobId: string }
  | { ok: false; errors: Record<string, string> };

/** Edit then Accept: the form's data, checked again here, becomes the job. */
export async function acceptItemAction(id: unknown, input: unknown): Promise<AcceptOneResult> {
  assertWritable();
  const itemId = idSchema.safeParse(id);
  if (!itemId.success) return { ok: false, errors: { root: "This item could not be found." } };
  const parsed = jobInputSchema.safeParse(input);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      errors[issue.path.join(".") || "root"] ??= issue.message;
    }
    return { ok: false, errors };
  }
  const result = await storeBacklogAccept(itemId.data, parsed.data);
  if (!result.ok) {
    return {
      ok: false,
      errors: {
        root:
          result.reason === "not_found"
            ? "This item is no longer in the Backlog."
            : "A job with this address is already in your tracker.",
      },
    };
  }
  refresh();
  return { ok: true, jobId: result.jobId };
}

export type DuplicateActionResult = { ok: true } | { ok: false; error: string };

export async function keepBothAction(pairs: unknown): Promise<DuplicateActionResult> {
  assertWritable();
  const parsed = keptSchema.safeParse(pairs);
  if (!parsed.success) return { ok: false, error: "This group could not be kept." };
  await storeKeepBoth(parsed.data);
  refresh();
  return { ok: true };
}

export async function updateTrackedJobAction(shown: unknown): Promise<DuplicateActionResult> {
  assertWritable();
  const parsed = shownSchema.safeParse(shown);
  if (!parsed.success) return { ok: false, error: "This pair could not be found." };
  const result = await storeTrackedUpdate(parsed.data);
  refresh();
  if (result.ok) return { ok: true };
  return {
    ok: false,
    error:
      result.reason === "changed"
        ? "One of the two has changed since this page was loaded. Check it again."
        : "The job could not be updated. Edit it by hand.",
  };
}
