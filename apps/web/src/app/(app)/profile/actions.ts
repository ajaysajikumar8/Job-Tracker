"use server";

import { revalidatePath } from "next/cache";
import {
  deleteResume,
  dismissResumeSkills,
  retryResumeSkills,
  storeFocusSkillRemoval,
  storeProfile,
  storeResume,
} from "../../../db/repositories/bound";
import { profileInputSchema, skillNameSchema } from "../../../db/validation";
import { inspectResume, MAX_RESUME_BYTES } from "../../../resume/inspect";
import { assertWritable } from "../../../write-guard";

export type SaveResult = { ok: true } | { ok: false; errors: Record<string, string> };

/** Validates again on the server: the client check is a convenience, not the rule. */
export async function saveProfileAction(input: unknown): Promise<SaveResult> {
  assertWritable();
  const parsed = profileInputSchema.safeParse(input);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      errors[issue.path.join(".") || "root"] ??= issue.message;
    }
    return { ok: false, errors };
  }
  await storeProfile(parsed.data);
  revalidatePath("/profile");
  return { ok: true };
}

export type ResumeResult = { ok: true } | { ok: false; error: string };

export async function uploadResumeAction(formData: FormData): Promise<ResumeResult> {
  assertWritable();
  const file = formData.get("resume");
  if (!(file instanceof File)) return { ok: false, error: "Choose a file to upload." };
  // Reject on the declared size before reading the bytes into memory.
  if (file.size > MAX_RESUME_BYTES) return { ok: false, error: "The file is larger than 10 MB." };

  const content = Buffer.from(await file.arrayBuffer());
  const checked = inspectResume(content, file.type || undefined);
  if (!checked.ok) return checked;
  await storeResume({ mime: checked.mime, content });
  revalidatePath("/profile");
  return { ok: true };
}

export async function removeResumeAction(): Promise<void> {
  assertWritable();
  await deleteResume();
  revalidatePath("/profile");
}

/** "Dismiss" on the skills found in the resume: they are not offered again. */
export async function dismissResumeSkillsAction(): Promise<void> {
  assertWritable();
  await dismissResumeSkills();
  revalidatePath("/profile");
}

/** "Try again" after reading the resume failed. */
export async function retryResumeSkillsAction(): Promise<void> {
  assertWritable();
  await retryResumeSkills();
  revalidatePath("/profile");
}

export async function removeFocusSkillAction(skill: unknown): Promise<void> {
  assertWritable();
  await storeFocusSkillRemoval(skillNameSchema.parse(skill));
  revalidatePath("/profile");
}
