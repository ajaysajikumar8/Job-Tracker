import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { TrackedField } from "../../jobs/fields";
import { hashCandidate, normalizeSourceUrl, trimCandidate } from "../../jobs/intake";
import { backlogItems, jobPostings } from "../schema";
import {
  type BacklogCandidate,
  backlogCandidateSchema,
  type JobData,
  jobInputSchema,
} from "../validation";
import type { Executor } from "./executor";
import { createJob, updateJob } from "./jobs";

// The single way a scraper or the clipper puts a job into the app (P2-M1). It never creates a posting
// and never queues AI work for a new item: a posting exists only after Accept. The one exception is
// a notification the user already accepted, which is updated through `updateJob` so the change shows
// in the job's history (a corrigendum).

export type IngestInput = {
  sourceType: "SCRAPER" | "CLIPPER";
  sourceUrl: string;
  candidate: Record<string, unknown>;
};

export type IngestResult =
  | { status: "created"; id: string }
  /** A clip brought a rejected item back. */
  | { status: "restored"; id: string }
  | { status: "updated"; target: "backlog"; id: string }
  | { status: "updated"; target: "posting"; id: string; changed: TrackedField[] }
  | { status: "unchanged"; target: "backlog" | "posting"; id: string }
  /** A scraper leaves a rejected item rejected; a job entered by hand is never overwritten. */
  | { status: "ignored"; reason: "rejected" | "already_tracked"; id: string }
  | { status: "invalid"; reason: string };

/** The fields of a stored posting in the form's shape, as the base for a corrigendum. */
function currentData(job: typeof jobPostings.$inferSelect) {
  return {
    sector_type: job.sectorType,
    organization: job.organization,
    title: job.title,
    work_model: job.workModel ?? undefined,
    vacancies: job.vacancies ?? undefined,
    deadline_on: job.deadlineOn ?? undefined,
    deadline_time: job.deadlineTime ?? undefined,
    source_url: job.sourceUrl ?? undefined,
    description_text: job.descriptionText ?? undefined,
    criteria_note: job.criteriaNote ?? undefined,
    keep_criteria: true as const,
  };
}

const CORRIGENDUM_FIELDS = ["deadline_on", "deadline_time", "vacancies"] as const;

function pickCorrigendum(candidate: BacklogCandidate) {
  return Object.fromEntries(
    CORRIGENDUM_FIELDS.flatMap((field) =>
      candidate[field] === undefined ? [] : [[field, candidate[field]]],
    ),
  );
}

export async function ingestToBacklog(
  db: Executor,
  input: IngestInput,
  now = Date.now(),
): Promise<IngestResult> {
  const sourceUrl = normalizeSourceUrl(input.sourceUrl);
  if (!sourceUrl) return { status: "invalid", reason: "The address is not a web page." };
  const parsed = backlogCandidateSchema.safeParse(trimCandidate(input.candidate));
  if (!parsed.success) return { status: "invalid", reason: "The job details are not valid." };
  const candidate: BacklogCandidate = parsed.data;
  if (!candidate.title && !candidate.organization) {
    return { status: "invalid", reason: "There is no title or organisation." };
  }
  const contentHash = hashCandidate(candidate);

  return db.transaction(async (tx): Promise<IngestResult> => {
    // A notification already in the tracker. A posting entered by hand has no hash and is left alone.
    const [posting] = await tx
      .select()
      .from(jobPostings)
      .where(inArray(jobPostings.sourceUrl, [sourceUrl, input.sourceUrl.trim()]));
    if (posting) {
      if (posting.contentHash === null) {
        return { status: "ignored", reason: "already_tracked", id: posting.id };
      }
      if (posting.contentHash === contentHash) {
        return { status: "unchanged", target: "posting", id: posting.id };
      }
      // A corrigendum moves dates and vacancy counts only; anything else the user may have corrected.
      const merged = jobInputSchema.safeParse({
        ...currentData(posting),
        ...pickCorrigendum(candidate),
      });
      if (!merged.success) return { status: "invalid", reason: "The update is not valid." };
      const result = await updateJob(tx, posting.id, merged.data, now);
      if (!result.ok) return { status: "invalid", reason: "The posting cannot be updated." };
      await tx
        .update(jobPostings)
        .set({ contentHash, updatedAt: sql`${jobPostings.updatedAt}` })
        .where(eq(jobPostings.id, posting.id));
      return { status: "updated", target: "posting", id: posting.id, changed: result.changed };
    }

    const [item] = await tx
      .select()
      .from(backlogItems)
      .where(eq(backlogItems.sourceUrl, sourceUrl));
    if (!item) {
      const [created] = await tx
        .insert(backlogItems)
        .values({ sourceType: input.sourceType, sourceUrl, contentHash, candidate })
        .returning({ id: backlogItems.id });
      return { status: "created", id: (created as { id: string }).id };
    }
    if (item.status === "rejected") {
      // Clipping a page is an explicit "I want this", unlike a scraper finding it again.
      if (input.sourceType !== "CLIPPER") {
        return { status: "ignored", reason: "rejected", id: item.id };
      }
      await tx
        .update(backlogItems)
        .set({
          sourceType: input.sourceType,
          status: "pending",
          contentHash,
          candidate,
          createdAt: now,
          updatedAt: now,
        })
        .where(eq(backlogItems.id, item.id));
      return { status: "restored", id: item.id };
    }
    if (item.contentHash === contentHash) {
      return { status: "unchanged", target: "backlog", id: item.id };
    }
    await tx
      .update(backlogItems)
      .set({ contentHash, candidate, updatedAt: now })
      .where(and(eq(backlogItems.id, item.id), eq(backlogItems.status, "pending")));
    return { status: "updated", target: "backlog", id: item.id };
  });
}

export type AcceptResult =
  | { ok: true; jobId: string; applicationId: string }
  /** The item is gone, or already rejected. */
  | { ok: false; reason: "not_found" }
  /** A job with this address is already in the tracker; accepting would make a second one. */
  | { ok: false; reason: "already_tracked"; jobId: string };

/**
 * Turns one pending item into a job: the posting, its application at DISCOVERED and the first
 * verdict are created and the intake row is deleted in one transaction, so the item is never in both
 * places and never in neither. The job keeps the item's address and hash, whatever the form says,
 * so a later unchanged clip of the same page is recognised.
 */
export async function acceptBacklogItem(
  db: Executor,
  id: string,
  data: JobData,
  now = Date.now(),
): Promise<AcceptResult> {
  return db.transaction(async (tx): Promise<AcceptResult> => {
    const [item] = await tx
      .select()
      .from(backlogItems)
      .where(and(eq(backlogItems.id, id), eq(backlogItems.status, "pending")));
    if (!item) return { ok: false, reason: "not_found" };
    const [existing] = await tx
      .select({ id: jobPostings.id })
      .from(jobPostings)
      .where(eq(jobPostings.sourceUrl, item.sourceUrl));
    if (existing) return { ok: false, reason: "already_tracked", jobId: existing.id };
    const created = await createJob(tx, { ...data, source_url: item.sourceUrl }, now, {
      sourceType: item.sourceType,
      contentHash: item.contentHash,
    });
    await tx.delete(backlogItems).where(eq(backlogItems.id, id));
    return { ok: true, ...created };
  });
}

export type BulkAcceptResult =
  | { id: string; status: "accepted"; jobId: string }
  | { id: string; status: "needs_edits"; problems: { field: string; message: string }[] }
  | { id: string; status: "already_tracked"; jobId: string }
  | { id: string; status: "not_found" };

/**
 * Accepts each item as it stands, one transaction per item: an item that cannot be accepted is
 * reported and the others still go through. An item that fails the strict job rules (a source
 * missed the organisation, say) needs an edit first.
 */
export async function acceptBacklogItems(
  db: Executor,
  ids: string[],
  now = Date.now(),
): Promise<BulkAcceptResult[]> {
  const results: BulkAcceptResult[] = [];
  for (const id of new Set(ids)) {
    const [item] = await db
      .select()
      .from(backlogItems)
      .where(and(eq(backlogItems.id, id), eq(backlogItems.status, "pending")));
    if (!item) {
      results.push({ id, status: "not_found" });
      continue;
    }
    const data = jobInputSchema.safeParse(
      toJobInput(readCandidate(item.candidate), item.sourceUrl),
    );
    if (!data.success) {
      const problems = data.error.issues.map((issue) => ({
        field: String(issue.path[0] ?? "details"),
        message: issue.message,
      }));
      results.push({ id, status: "needs_edits", problems });
      continue;
    }
    const accepted = await acceptBacklogItem(db, id, data.data, now);
    if (accepted.ok) results.push({ id, status: "accepted", jobId: accepted.jobId });
    else if (accepted.reason === "already_tracked") {
      results.push({ id, status: "already_tracked", jobId: accepted.jobId });
    } else results.push({ id, status: "not_found" });
  }
  return results;
}

/**
 * Rejects pending items. Each stays as a tombstone (address and hash kept, the details dropped) so a
 * scraper does not suggest it again. Returns how many were pending.
 */
export async function rejectBacklogItems(
  db: Executor,
  ids: string[],
  now = Date.now(),
): Promise<number> {
  if (ids.length === 0) return 0;
  const rejected = await db
    .update(backlogItems)
    .set({ status: "rejected", candidate: null, updatedAt: now })
    .where(and(inArray(backlogItems.id, ids), eq(backlogItems.status, "pending")))
    .returning({ id: backlogItems.id });
  return rejected.length;
}

export type BacklogRow = {
  id: string;
  sourceType: "SCRAPER" | "CLIPPER";
  sourceUrl: string;
  sector: "GOVERNMENT" | "PRIVATE" | null;
  organization: string | null;
  title: string | null;
  deadlineOn: string | null;
  foundAt: number;
  /** Passes the strict job rules, so a bulk Accept would go through. */
  ready: boolean;
};

/** The candidate as job form input: `reference` and `other_dates` have no job field yet. */
function toJobInput(candidate: BacklogCandidate, sourceUrl: string) {
  const { reference: _reference, other_dates: _otherDates, ...fields } = candidate;
  return { ...fields, source_url: sourceUrl };
}

/** A stored candidate that cannot be read is shown as empty and is never `ready`. */
function readCandidate(value: unknown): BacklogCandidate {
  const parsed = backlogCandidateSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}

/** Pending items, newest first. Tombstones are not listed. */
export async function listBacklog(db: Executor): Promise<BacklogRow[]> {
  const items = await db
    .select()
    .from(backlogItems)
    .where(eq(backlogItems.status, "pending"))
    .orderBy(desc(backlogItems.createdAt), desc(backlogItems.id));
  return items.map((item) => {
    const candidate = readCandidate(item.candidate);
    return {
      id: item.id,
      sourceType: item.sourceType,
      sourceUrl: item.sourceUrl,
      sector: candidate.sector_type ?? null,
      organization: candidate.organization ?? null,
      title: candidate.title ?? null,
      deadlineOn: candidate.deadline_on ?? null,
      foundAt: item.createdAt,
      ready: jobInputSchema.safeParse(toJobInput(candidate, item.sourceUrl)).success,
    };
  });
}

export async function countBacklog(db: Executor): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(backlogItems)
    .where(eq(backlogItems.status, "pending"));
  return row?.n ?? 0;
}

export type BacklogItemView = {
  id: string;
  sourceType: "SCRAPER" | "CLIPPER";
  sourceUrl: string;
  candidate: BacklogCandidate;
};

/** One pending item, for Edit then Accept. Undefined when it is gone or was rejected. */
export async function getBacklogItem(
  db: Executor,
  id: string,
): Promise<BacklogItemView | undefined> {
  const [item] = await db
    .select()
    .from(backlogItems)
    .where(and(eq(backlogItems.id, id), eq(backlogItems.status, "pending")));
  if (!item) return undefined;
  return {
    id: item.id,
    sourceType: item.sourceType,
    sourceUrl: item.sourceUrl,
    candidate: readCandidate(item.candidate),
  };
}
