import { sql } from "drizzle-orm";
import type { z } from "zod";
import { skillKey } from "../../jobs/skill-gap";
import { profile } from "../schema";
import {
  dedupeIgnoringCase,
  MAX_SKILLS,
  manualDemographicsSchema,
  manualProfessionalDataSchema,
  type ProfileData,
  skillsSchema,
} from "../validation";
import { requestRecompute } from "./eligibility";
import { withProfileEmbeddingSync } from "./embeddings";
import type { Executor } from "./executor";

export type ProfileView = {
  demographics: z.infer<typeof manualDemographicsSchema> | null;
  professional: z.infer<typeof manualProfessionalDataSchema> | null;
  resumeFileId: string | null;
  resumeCorpusText: string | null;
  focusSkills: string[];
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
      focusSkills: profile.focusSkills,
      updatedAt: profile.updatedAt,
    })
    .from(profile);
  if (!row) return undefined;
  return {
    ...row,
    demographics: manualDemographicsSchema.nullable().parse(row.demographics),
    professional: manualProfessionalDataSchema.nullable().parse(row.professional),
    focusSkills: skillsSchema.nullable().parse(row.focusSkills) ?? [],
  };
}

async function readFocusSkills(db: Executor): Promise<string[]> {
  const [row] = await db.select({ value: profile.focusSkills }).from(profile);
  return skillsSchema.nullable().parse(row?.value ?? null) ?? [];
}

/** Leaves `updated_at` as it was: it tells the user when the profile itself changed. */
async function writeFocusSkills(db: Executor, skills: string[]): Promise<void> {
  await db
    .insert(profile)
    .values({ id: 1, focusSkills: skills })
    .onConflictDoUpdate({
      target: profile.id,
      set: { focusSkills: skills, updatedAt: sql`${profile.updatedAt}` },
    });
}

/** Adds what is not already listed, ignoring case. Run it inside a transaction. */
export async function addFocusSkills(db: Executor, skills: string[]): Promise<void> {
  await writeFocusSkills(db, dedupeIgnoringCase([...(await readFocusSkills(db)), ...skills]));
}

export async function removeFocusSkill(db: Executor, skill: string): Promise<void> {
  await db.transaction(async (tx) => {
    const kept = (await readFocusSkills(tx)).filter((s) => s.toLowerCase() !== skill.toLowerCase());
    await writeFocusSkills(tx, kept);
  });
}

/**
 * Adds one skill the user already has, and takes it off the focus list. Nothing else in the profile
 * changes. False when the profile is full.
 */
export async function addProfileSkill(
  db: Executor,
  skill: string,
  now = Date.now(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ value: profile.manualProfessionalData }).from(profile);
    const professional = manualProfessionalDataSchema.nullable().parse(row?.value ?? null) ?? {};
    const skills = professional.skills ?? [];
    const key = skillKey(skill);

    if (!skills.some((s) => skillKey(s) === key)) {
      if (skills.length >= MAX_SKILLS) return false;
      const manual = { manualProfessionalData: { ...professional, skills: [...skills, skill] } };
      await withProfileEmbeddingSync(tx, () =>
        tx
          .insert(profile)
          .values({ id: 1, ...manual, updatedAt: now })
          .onConflictDoUpdate({ target: profile.id, set: { ...manual, updatedAt: now } }),
      );
    }

    const focus = await readFocusSkills(tx);
    const kept = focus.filter((s) => skillKey(s) !== key);
    if (kept.length < focus.length) await writeFocusSkills(tx, kept);
    return true;
  });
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
