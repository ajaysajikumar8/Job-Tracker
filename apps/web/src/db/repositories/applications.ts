import { desc, eq } from "drizzle-orm";
import { canTransition, isReopen } from "../../jobs/lifecycle";
import { localDate } from "../../jobs/table";
import { applications, jobPostings, stageHistory } from "../schema";
import type { FollowUpData, RecruiterData, StageChange } from "../validation";
import { recomputeApplication } from "./eligibility";
import type { Executor } from "./executor";
import { addFocusSkills } from "./profile";

export type ChangeStageResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "invalid_transition" };

/**
 * Moves an application to another stage and records it, in one transaction. The transaction holds
 * the write lock from its first read, so two tabs cannot both apply a move from the same stage.
 *
 * A rejection stores its reason; any note goes into the history row. Only after being `rejected` is
 * the note also kept on the application as its post-mortem, and focus skills added to the profile:
 * silence or a withdrawal has no failure to learn from. A reopen clears the reason on the
 * application; the history keeps it. A reopen also refreshes the eligibility verdict, because
 * recomputes skip rejected applications.
 */
export async function changeStage(
  db: Executor,
  applicationId: string,
  change: StageChange,
  now = Date.now(),
): Promise<ChangeStageResult> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ stage: applications.lifecycleStage })
      .from(applications)
      .where(eq(applications.id, applicationId));
    if (!current) return { ok: false, reason: "not_found" } as const;
    if (!canTransition(current.stage, change.to)) {
      return { ok: false, reason: "invalid_transition" } as const;
    }

    const rejecting = change.to === "REJECTED";
    await tx
      .update(applications)
      .set({
        lifecycleStage: change.to,
        rejectionReason: rejecting ? (change.rejection_reason ?? null) : null,
        ...(change.rejection_reason === "rejected" && change.note !== undefined
          ? { postMortemNotes: change.note }
          : {}),
      })
      .where(eq(applications.id, applicationId));

    await tx.insert(stageHistory).values({
      applicationId,
      fromStage: current.stage,
      toStage: change.to,
      rejectionReason: rejecting ? (change.rejection_reason ?? null) : null,
      note: change.note ?? null,
      changedAt: now,
    });
    if (change.focus_skills?.length) await addFocusSkills(tx, change.focus_skills);
    if (isReopen(current.stage, change.to)) await recomputeApplication(tx, applicationId, { now });
    return { ok: true } as const;
  });
}

export type StageChangeRow = {
  fromStage: (typeof stageHistory.$inferSelect)["fromStage"];
  toStage: (typeof stageHistory.$inferSelect)["toStage"];
  rejectionReason: (typeof stageHistory.$inferSelect)["rejectionReason"];
  note: string | null;
  changedAt: number;
};

/** The trail of one application, newest first. */
export async function listStageHistory(
  db: Executor,
  applicationId: string,
): Promise<StageChangeRow[]> {
  return db
    .select({
      fromStage: stageHistory.fromStage,
      toStage: stageHistory.toStage,
      rejectionReason: stageHistory.rejectionReason,
      note: stageHistory.note,
      changedAt: stageHistory.changedAt,
    })
    .from(stageHistory)
    .where(eq(stageHistory.applicationId, applicationId))
    .orderBy(desc(stageHistory.changedAt), desc(stageHistory.id));
}

const WAITING_STAGES = ["APPLIED", "ASSESSMENT", "INTERVIEW"];

async function lookUp(db: Executor, applicationId: string) {
  const [row] = await db
    .select({ stage: applications.lifecycleStage, sector: jobPostings.sectorType })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobId, jobPostings.id))
    .where(eq(applications.id, applicationId));
  return row;
}

export type FollowUpResult =
  | { ok: true }
  | {
      ok: false;
      reason: "not_found" | "not_private" | "not_waiting" | "snooze_not_in_future";
    };

/**
 * "Followed up": restarts the clock (`last_contact_at`), sets or clears the snooze date, and records
 * it in the history as a row whose from and to stage are the same, so repeated follow-ups can be
 * counted. Private applications that are waiting for a reply only.
 */
export async function recordFollowUp(
  db: Executor,
  applicationId: string,
  data: FollowUpData,
  now = Date.now(),
): Promise<FollowUpResult> {
  return db.transaction(async (tx) => {
    const current = await lookUp(tx, applicationId);
    if (!current) return { ok: false, reason: "not_found" } as const;
    if (current.sector !== "PRIVATE") return { ok: false, reason: "not_private" } as const;
    if (!WAITING_STAGES.includes(current.stage))
      return { ok: false, reason: "not_waiting" } as const;
    if (data.snooze_until !== undefined && data.snooze_until <= localDate(new Date(now))) {
      return { ok: false, reason: "snooze_not_in_future" } as const;
    }

    await tx
      .update(applications)
      .set({ lastContactAt: now, nextActionDue: data.snooze_until ?? null })
      .where(eq(applications.id, applicationId));
    await tx.insert(stageHistory).values({
      applicationId,
      fromStage: current.stage,
      toStage: current.stage,
      note: data.snooze_until
        ? `Followed up; reminder snoozed until ${data.snooze_until}`
        : "Followed up",
      changedAt: now,
    });
    return { ok: true } as const;
  });
}

export type RecruiterResult = { ok: true } | { ok: false; reason: "not_found" | "not_private" };

/** Recruiter name and contact for a private application. A blank field is cleared. */
export async function setRecruiter(
  db: Executor,
  applicationId: string,
  data: RecruiterData,
): Promise<RecruiterResult> {
  return db.transaction(async (tx) => {
    const current = await lookUp(tx, applicationId);
    if (!current) return { ok: false, reason: "not_found" } as const;
    if (current.sector !== "PRIVATE") return { ok: false, reason: "not_private" } as const;
    await tx
      .update(applications)
      .set({
        recruiterName: data.recruiter_name ?? null,
        recruiterContact: data.recruiter_contact ?? null,
      })
      .where(eq(applications.id, applicationId));
    return { ok: true } as const;
  });
}

export type CloseResult = { closed: number; skipped: number };

/**
 * Closes the chosen applications as "no response", one transaction each. Only the ones the user
 * picked are touched; one that cannot move (already closed, unknown) is skipped and counted.
 */
export async function closeAsNoResponse(
  db: Executor,
  applicationIds: string[],
  now = Date.now(),
): Promise<CloseResult> {
  const result: CloseResult = { closed: 0, skipped: 0 };
  for (const id of new Set(applicationIds)) {
    const moved = await changeStage(
      db,
      id,
      {
        to: "REJECTED",
        rejection_reason: "no_response",
        note: "Closed from the dashboard: no response",
      },
      now,
    );
    if (moved.ok) result.closed += 1;
    else result.skipped += 1;
  }
  return result;
}
