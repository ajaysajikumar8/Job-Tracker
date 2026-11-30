import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { files, profile, tasks } from "../schema";
import { withProfileEmbeddingSync } from "./embeddings";
import type { Executor } from "./executor";
import { requestResumeParse } from "./skills";
import { enqueue } from "./tasks";

export const EXTRACT_RESUME_TASK = "extract_resume_text";

type NewResume = { mime: string; content: Buffer };

/**
 * Replaces the resume in one transaction: new file, profile pointer, old file removed, extraction
 * queued. The profile row is created if the user uploads before filling in the form.
 */
export async function saveResume(db: Executor, resume: NewResume, now = Date.now()) {
  await db.transaction((tx) =>
    withProfileEmbeddingSync(tx, async () => {
      const [file] = await tx
        .insert(files)
        .values({
          kind: "resume",
          mime: resume.mime,
          size: resume.content.length,
          sha256: createHash("sha256").update(resume.content).digest("hex"),
          content: resume.content,
        })
        .returning({ id: files.id });
      if (!file) throw new Error("Resume insert returned no row");

      const [previous] = await tx.select({ id: profile.resumeFileId }).from(profile);
      await tx
        .insert(profile)
        .values({ id: 1, resumeFileId: file.id, updatedAt: now })
        .onConflictDoUpdate({
          target: profile.id,
          set: {
            resumeFileId: file.id,
            resumeCorpusText: null,
            suggestedSkills: null,
            updatedAt: now,
          },
        });
      if (previous?.id) await tx.delete(files).where(eq(files.id, previous.id));
      await enqueue(tx, { type: EXTRACT_RESUME_TASK, payload: { fileId: file.id } }, now);
    }),
  );
}

export async function removeResume(db: Executor, now = Date.now()) {
  await db.transaction((tx) =>
    withProfileEmbeddingSync(tx, async () => {
      const [current] = await tx.select({ id: profile.resumeFileId }).from(profile);
      if (!current?.id) return;
      await tx
        .update(profile)
        .set({ resumeFileId: null, resumeCorpusText: null, suggestedSkills: null, updatedAt: now })
        .where(eq(profile.id, 1));
      await tx.delete(files).where(eq(files.id, current.id));
    }),
  );
}

/** The stored file for extraction, or undefined if it is gone. */
export async function getResumeFile(db: Executor, fileId: string) {
  const [file] = await db
    .select({ mime: files.mime, content: files.content })
    .from(files)
    .where(eq(files.id, fileId));
  return file;
}

/**
 * Stores the extracted text, but only while `fileId` is still the current resume, so a slow task for an
 * old upload cannot overwrite a newer one. Returns whether the text was stored.
 */
export async function setResumeText(db: Executor, fileId: string, text: string) {
  return withProfileEmbeddingSync(db, async () => {
    const updated = await db
      .update(profile)
      .set({ resumeCorpusText: text })
      .where(and(eq(profile.id, 1), eq(profile.resumeFileId, fileId)))
      .returning({ id: profile.id });
    if (updated.length > 0) await requestResumeParse(db);
    return updated.length > 0;
  });
}

/** Name-free facts about the current resume for the profile page. */
export async function getResumeInfo(db: Executor) {
  const [row] = await db
    .select({
      id: files.id,
      mime: files.mime,
      size: files.size,
      uploadedAt: files.createdAt,
      // The task ended as `failed` (the worker could not run it), so the text will never arrive.
      extractionFailed: sql<number>`exists (
        select 1 from ${tasks}
        where ${tasks.type} = ${EXTRACT_RESUME_TASK}
          and ${tasks.status} = 'failed'
          and json_extract(${tasks.payload}, '$.fileId') = ${files.id}
      )`,
    })
    .from(profile)
    .innerJoin(files, eq(files.id, profile.resumeFileId));
  return row && { ...row, extractionFailed: Boolean(row.extractionFailed) };
}
