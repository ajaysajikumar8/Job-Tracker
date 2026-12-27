"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  removeJob,
  retryFit,
  retryJobSkills,
  storeFollowUp,
  storeJobEdit,
  storeJobSyllabus,
  storeNewJob,
  storeOverride,
  storeRecruiter,
  storeRepost,
  storeStageChange,
} from "../../../db/repositories/bound";
import {
  eligibilityOverrideInputSchema,
  followUpInputSchema,
  jobInputSchema,
  recruiterInputSchema,
  stageChangeInputSchema,
} from "../../../db/validation";
import { assertWritable } from "../../../write-guard";

const idSchema = z.string().min(1).max(64);

const refresh = (jobId?: string) => {
  revalidatePath("/dashboard");
  revalidatePath("/government");
  revalidatePath("/private");
  if (jobId) revalidatePath(`/jobs/${jobId}`);
};

export type SaveJobResult =
  | { ok: true; id: string }
  | { ok: false; errors: Record<string, string> };

/** `jobId` is null to create. Validates again on the server: the client check is a convenience. */
export async function saveJobAction(jobId: string | null, input: unknown): Promise<SaveJobResult> {
  assertWritable();
  const id = jobId === null ? null : idSchema.safeParse(jobId);
  if (id && !id.success) return { ok: false, errors: { root: "This job could not be found." } };
  const parsed = jobInputSchema.safeParse(input);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      errors[issue.path.join(".") || "root"] ??= issue.message;
    }
    return { ok: false, errors };
  }
  if (id === null) {
    const created = await storeNewJob(parsed.data);
    refresh();
    return { ok: true, id: created.jobId };
  }
  const result = await storeJobEdit(id.data, parsed.data);
  if (!result.ok) {
    return {
      ok: false,
      errors: {
        root:
          result.reason === "not_found"
            ? "This job no longer exists."
            : "A job's sector cannot be changed.",
      },
    };
  }
  refresh(id.data);
  return { ok: true, id: id.data };
}

export type DeleteJobResult = { ok: true } | { ok: false; error: string };

export async function deleteJobAction(jobId: string): Promise<DeleteJobResult> {
  assertWritable();
  const id = idSchema.safeParse(jobId);
  if (!id.success || !(await removeJob(id.data))) {
    return { ok: false, error: "This job no longer exists." };
  }
  refresh();
  return { ok: true };
}

export type OverrideResult = { ok: true } | { ok: false; error: string };

export async function setOverrideAction(
  jobId: string,
  applicationId: string,
  input: unknown,
): Promise<OverrideResult> {
  assertWritable();
  const ids = z.tuple([idSchema, idSchema]).safeParse([jobId, applicationId]);
  const parsed = eligibilityOverrideInputSchema.safeParse(input);
  if (!ids.success || !parsed.success) {
    return { ok: false, error: parsed.success ? "Not found." : "Say why you are overriding." };
  }
  if (!(await storeOverride(ids.data[1], parsed.data))) return { ok: false, error: "Not found." };
  refresh(ids.data[0]);
  return { ok: true };
}

export type StageResult = { ok: true } | { ok: false; errors: Record<string, string> };

export async function changeStageAction(
  jobId: string,
  applicationId: string,
  input: unknown,
): Promise<StageResult> {
  assertWritable();
  const ids = z.tuple([idSchema, idSchema]).safeParse([jobId, applicationId]);
  if (!ids.success) return { ok: false, errors: { root: "This application could not be found." } };
  const parsed = stageChangeInputSchema.safeParse(input);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      errors[issue.path.join(".") || "root"] ??= issue.message;
    }
    return { ok: false, errors };
  }
  const result = await storeStageChange(ids.data[1], parsed.data);
  if (!result.ok) {
    return {
      ok: false,
      errors: {
        root:
          result.reason === "not_found"
            ? "This application no longer exists."
            : "It cannot move to that stage from where it is now. Reload the page.",
      },
    };
  }
  refresh(ids.data[0]);
  return { ok: true };
}

export type FollowUpActionResult = { ok: true } | { ok: false; errors: Record<string, string> };

const FOLLOW_UP_ERRORS = {
  not_found: "This application no longer exists.",
  not_private: "Follow-ups apply to private jobs only.",
  not_waiting: "Only an application waiting for a reply can be followed up.",
  snooze_not_in_future: "Choose a date after today.",
} as const;

function issues(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) errors[issue.path.join(".") || "root"] ??= issue.message;
  return errors;
}

export async function saveRecruiterAction(
  jobId: string,
  applicationId: string,
  input: unknown,
): Promise<FollowUpActionResult> {
  assertWritable();
  const ids = z.tuple([idSchema, idSchema]).safeParse([jobId, applicationId]);
  if (!ids.success) return { ok: false, errors: { root: FOLLOW_UP_ERRORS.not_found } };
  const parsed = recruiterInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: issues(parsed.error) };
  const result = await storeRecruiter(ids.data[1], parsed.data);
  if (!result.ok) return { ok: false, errors: { root: FOLLOW_UP_ERRORS[result.reason] } };
  refresh(ids.data[0]);
  return { ok: true };
}

export async function followUpAction(
  jobId: string,
  applicationId: string,
  input: unknown,
): Promise<FollowUpActionResult> {
  assertWritable();
  const ids = z.tuple([idSchema, idSchema]).safeParse([jobId, applicationId]);
  if (!ids.success) return { ok: false, errors: { root: FOLLOW_UP_ERRORS.not_found } };
  const parsed = followUpInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: issues(parsed.error) };
  const result = await storeFollowUp(ids.data[1], parsed.data);
  if (!result.ok) {
    const field = result.reason === "snooze_not_in_future" ? "snooze_until" : "root";
    return { ok: false, errors: { [field]: FOLLOW_UP_ERRORS[result.reason] } };
  }
  refresh(ids.data[0]);
  return { ok: true };
}

export type RepostActionResult = { ok: true; id: string } | { ok: false; error: string };

const REPOST_ERRORS = {
  not_found: "This job no longer exists.",
  not_rejected: "Only a rejected application can be applied for again.",
  already_reposted: "This posting has already been applied for again.",
} as const;

/** Creates the next attempt at a rejected posting, ready to edit. */
export async function repostJobAction(jobId: string): Promise<RepostActionResult> {
  assertWritable();
  const id = idSchema.safeParse(jobId);
  if (!id.success) return { ok: false, error: REPOST_ERRORS.not_found };
  const result = await storeRepost(id.data);
  if (!result.ok) return { ok: false, error: REPOST_ERRORS[result.reason] };
  refresh(id.data);
  return { ok: true, id: result.jobId };
}

/** "Try again" after reading a job's skills failed. */
export async function retryJobSkillsAction(jobId: string): Promise<void> {
  assertWritable();
  await retryJobSkills(idSchema.parse(jobId));
  refresh(jobId);
}

/** "Try again" after a job's fit could not be made. */
export async function retryJobFitAction(jobId: string): Promise<void> {
  assertWritable();
  await retryFit(idSchema.parse(jobId));
  refresh(jobId);
}

/** Links a government job to the syllabus it is prepared against; null removes the link. */
export async function setJobSyllabusAction(
  jobId: string,
  subjectId: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  assertWritable();
  const ids = z.tuple([idSchema, idSchema.nullable()]).safeParse([jobId, subjectId]);
  if (!ids.success || !(await storeJobSyllabus(...ids.data))) {
    return { ok: false, error: "That job or syllabus no longer exists. Reload the page." };
  }
  refresh(ids.data[0]);
  return { ok: true };
}
