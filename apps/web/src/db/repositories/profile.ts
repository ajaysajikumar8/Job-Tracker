import { sql } from "drizzle-orm";
import type { z } from "zod";
import { profile } from "../schema";
import {
  manualDemographicsSchema,
  manualProfessionalDataSchema,
  type ProfileData,
} from "../validation";
import { requestRecompute } from "./eligibility";
import { withProfileEmbeddingSync } from "./embeddings";
import type { Executor } from "./executor";

export type ProfileView = {
  demographics: z.infer<typeof manualDemographicsSchema> | null;
  professional: z.infer<typeof manualProfessionalDataSchema> | null;
  resumeFileId: string | null;
  resumeCorpusText: string | null;
  updatedAt: number;
};

/** The one profile row (`id = 1`), or undefined before the first save. Never selects the embedding. */
export async function getProfile(db: Executor): Promise<ProfileView | undefined> {
  const [row] = await db
    .select({
      demographics: profile.manualDemographics,
      professional: profile.manualProfessionalData,
      resumeFileId: profile.resumeFileId,
      resumeCorpusText: profile.resumeCorpusText,
      updatedAt: profile.updatedAt,
    })
    .from(profile);
  if (!row) return undefined;
  return {
    ...row,
    demographics: manualDemographicsSchema.nullable().parse(row.demographics),
    professional: manualProfessionalDataSchema.nullable().parse(row.professional),
  };
}

/** `$onUpdateFn` does not run for an upsert's conflict branch, so `updated_at` is set here. */
export async function saveProfile(
  db: Executor,
  data: ProfileData,
  now = Date.now(),
): Promise<void> {
  const manual = {
    manualDemographics: data.demographics,
    manualProfessionalData: data.professional,
  };
  await withProfileEmbeddingSync(db, () =>
    db
      .insert(profile)
      .values({ id: 1, ...manual, updatedAt: now })
      .onConflictDoUpdate({ target: profile.id, set: { ...manual, updatedAt: now } }),
  );
}

/** Saves the profile and queues a quiet eligibility recompute in one transaction. */
export async function saveProfileAndRequestRecompute(
  db: Executor,
  data: ProfileData,
  now = Date.now(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await saveProfile(tx, data, now);
    await requestRecompute(tx, { report: false }, now);
  });
}

/**
 * Skills the user has already written (profile, and job postings once they exist), trimmed and
 * deduplicated ignoring case. Offered as suggestions in the skills combobox.
 */
export async function listSkillSuggestions(db: Executor): Promise<string[]> {
  const rows = await db.all<{ skill: string }>(sql`
    select min(trim(value)) as skill from (
      select value from profile, json_each(profile.manual_professional_data, '$.skills')
      union all
      select value from job_postings, json_each(job_postings.extracted_skills)
    )
    where trim(value) <> ''
    group by lower(trim(value))
    order by lower(trim(value))
  `);
  return rows.map((row) => row.skill);
}
