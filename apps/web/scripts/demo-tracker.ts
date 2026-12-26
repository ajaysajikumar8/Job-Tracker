// Loads the invented demo tracker (`demo-data.ts`) through the app's own repository functions, so the
// eligibility verdicts, stage history and reminders are exactly what the app would produce. Dates
// are worked out from `today`. No AI runs here: skills and fit scores come from the data file.
import { eq } from "drizzle-orm";
import { FIT_VERSION } from "../src/ai/fit";
import { changeStage, recordFollowUp, setRecruiter } from "../src/db/repositories/applications";
import { ingestToBacklog } from "../src/db/repositories/backlog";
import { setEligibilityOverride } from "../src/db/repositories/eligibility";
import type { Executor } from "../src/db/repositories/executor";
import { createJob, repostJob } from "../src/db/repositories/jobs";
import { setJobSyllabus } from "../src/db/repositories/preparedness";
import { saveProfile } from "../src/db/repositories/profile";
import { reviseTopics, setTopicDone } from "../src/db/repositories/revision";
import { storeJobSkills } from "../src/db/repositories/skills";
import { addSyllabusNode, listSyllabusNodes } from "../src/db/repositories/syllabus";
import { applications, profile } from "../src/db/schema";
import {
  followUpInputSchema,
  jobInputSchema,
  profileInputSchema,
  recruiterInputSchema,
  stageChangeInputSchema,
  syllabusNodeInputSchema,
} from "../src/db/validation";
import {
  DEMO_BACKLOG,
  DEMO_JOBS,
  DEMO_PROFILE,
  DEMO_SOURCE,
  DEMO_SYLLABUS,
  type DemoJob,
  type DemoTopic,
} from "./demo-data";

const DAY_MS = 86_400_000;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

const dayFrom = (today: Date, days: number | undefined) =>
  days === undefined ? undefined : isoDate(new Date(today.getTime() + days * DAY_MS));

function dateOfBirth(today: Date): string {
  const months = DEMO_PROFILE.ageYears * 12 + DEMO_PROFILE.ageExtraMonths;
  const month = today.getUTCFullYear() * 12 + today.getUTCMonth() - months;
  // Day 28 at most, so the date exists in every month.
  const day = Math.min(today.getUTCDate(), 28);
  return isoDate(new Date(Date.UTC(Math.floor(month / 12), month % 12, day)));
}

function criteriaFor(job: DemoJob, deadlineOn: string | undefined) {
  const c = job.criteria;
  if (!c || !deadlineOn) return undefined;
  return {
    schema_version: 1 as const,
    ...(c.age && {
      age: {
        max: c.age.max,
        ...(c.age.obc !== undefined && { limits: [{ category: "cat:obc", max: c.age.obc }] }),
        as_on: deadlineOn,
        as_on_basis: "last_date" as const,
      },
    }),
    ...(c.qualification && {
      qualifications: {
        options: [
          {
            min_level: c.qualification.minLevel,
            ...(c.qualification.disciplines && { disciplines: c.qualification.disciplines }),
          },
        ],
      },
    }),
    ...(c.domicile && { domicile: { allowed_regions: c.domicile } }),
  };
}

async function addTopics(
  db: Executor,
  parentId: string | null,
  topics: DemoTopic[],
  at: (daysAgo: number) => number,
) {
  for (const topic of topics) {
    const added = await addSyllabusNode(
      db,
      parentId,
      syllabusNodeInputSchema.parse({ title: topic.title }),
    );
    if (!added.ok) throw new Error(`${topic.title}: not added (${added.reason})`);
    if (topic.topics) await addTopics(db, added.id, topic.topics, at);
    if (topic.doneDaysAgo !== undefined) {
      const ticked = await setTopicDone(db, added.id, true, new Date(at(topic.doneDaysAgo)));
      if (!ticked.ok) throw new Error(`${topic.title}: not ticked (${ticked.reason})`);
    }
    for (const daysAgo of topic.revisedDaysAgo ?? []) {
      await reviseTopics(db, added.id, new Date(at(daysAgo)));
    }
  }
}

/** Writes the demo profile, every demo job, the study plan and the waiting Backlog items. Needs a migrated database with the lookups seeded. */
export async function buildDemoTracker(
  db: Executor,
  today: Date,
): Promise<Map<string, { jobId: string; applicationId: string }>> {
  const at = (daysAgo: number) => today.getTime() - daysAgo * DAY_MS;

  await saveProfile(
    db,
    profileInputSchema.parse({
      demographics: {
        dob: dateOfBirth(today),
        category: DEMO_PROFILE.category,
        domicile_region: DEMO_PROFILE.domicile,
      },
      professional: {
        qualifications: DEMO_PROFILE.qualifications,
        years_of_experience: DEMO_PROFILE.yearsOfExperience,
        ctc: DEMO_PROFILE.ctc,
        skills: DEMO_PROFILE.skills,
      },
    }),
    at(120),
  );
  // The profile "uses" the same label as the scores, so none of them reads as out of date.
  await db.update(profile).set({ embeddingModel: DEMO_SOURCE.model }).where(eq(profile.id, 1));

  const made = new Map<string, { jobId: string; applicationId: string }>();
  for (const job of DEMO_JOBS) {
    let ids: { jobId: string; applicationId: string };
    if (job.repostOf) {
      const previous = made.get(job.repostOf);
      if (!previous) throw new Error(`${job.ref}: ${job.repostOf} must come first`);
      const result = await repostJob(db, previous.jobId, at(job.createdDaysAgo));
      if (!result.ok) throw new Error(`${job.ref}: repost failed (${result.reason})`);
      ids = result;
    } else {
      const deadlineOn = dayFrom(today, job.deadlineInDays);
      ids = await createJob(
        db,
        jobInputSchema.parse({
          sector_type: job.sector,
          organization: job.organization,
          title: job.title,
          work_model: job.workModel,
          vacancies: job.vacancies,
          vacancy_breakdown: job.seats,
          deadline_on: deadlineOn,
          description_text: job.description,
          eligibility_criteria: criteriaFor(job, deadlineOn),
        }),
        at(job.createdDaysAgo),
      );
    }
    made.set(job.ref, ids);

    for (const step of job.steps ?? []) {
      const result = await changeStage(
        db,
        ids.applicationId,
        stageChangeInputSchema.parse({
          to: step.to,
          rejection_reason: step.reason,
          note: step.note,
        }),
        at(step.daysAgo),
      );
      if (!result.ok) throw new Error(`${job.ref}: stage ${step.to} refused (${result.reason})`);
    }
    if (job.skills) {
      await storeJobSkills(
        db,
        ids.jobId,
        job.skills,
        { ...DEMO_SOURCE, promptVersion: "demo" },
        at(job.createdDaysAgo),
      );
    }
    if (job.fit !== undefined) {
      await db
        .update(applications)
        .set({
          fitScore: job.fit,
          fitProvider: DEMO_SOURCE.provider,
          fitModel: DEMO_SOURCE.model,
          fitPromptVersion: FIT_VERSION,
          fitGeneratedAt: at(job.createdDaysAgo),
        })
        .where(eq(applications.id, ids.applicationId));
    }
    if (job.recruiter) {
      await setRecruiter(
        db,
        ids.applicationId,
        recruiterInputSchema.parse({
          recruiter_name: job.recruiter.name,
          recruiter_contact: job.recruiter.contact,
        }),
      );
    }
    for (const daysAgo of job.followUpsDaysAgo ?? []) {
      await recordFollowUp(db, ids.applicationId, followUpInputSchema.parse({}), at(daysAgo));
    }
    if (job.override) {
      await setEligibilityOverride(db, ids.applicationId, {
        override: job.override.value,
        note: job.override.note,
      });
    }
  }

  await addTopics(db, null, DEMO_SYLLABUS, at);
  // Two jobs are prepared against the first subject, so the demo shows a score (ADR 0019).
  const subject = (await listSyllabusNodes(db)).find(
    (node) => node.title === DEMO_SYLLABUS[0]?.title,
  );
  if (!subject) throw new Error("The demo syllabus was not written");
  for (const ref of ["g-je-cs", "g-asst-prog"]) {
    const job = made.get(ref);
    if (!job || !(await setJobSyllabus(db, job.jobId, subject.id))) {
      throw new Error(`${ref}: no syllabus linked`);
    }
  }

  for (const item of DEMO_BACKLOG) {
    const result = await ingestToBacklog(
      db,
      {
        sourceType: item.source,
        sourceUrl: item.url,
        candidate: {
          sector_type: item.sector,
          organization: item.organization,
          title: item.title,
          work_model: item.workModel,
          vacancies: item.vacancies,
          deadline_on: dayFrom(today, item.deadlineInDays),
          description_text: item.description,
        },
      },
      today.getTime(),
    );
    if (result.status !== "created") throw new Error(`${item.url}: ${result.status}`);
  }
  return made;
}
