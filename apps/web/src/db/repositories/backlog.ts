import { createHash } from "node:crypto";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { type DuplicatePair, findDuplicatePairs, type MatchRow } from "../../dedupe/match";
import type { TrackedField } from "../../jobs/fields";
import {
  contentDigest,
  hashCandidate,
  movedFields,
  normalizeSourceUrl,
  sameSource,
  trimCandidate,
} from "../../jobs/intake";
import { localDate } from "../../jobs/table";
import { backlogItems, jobPostings, reminderDismissals } from "../schema";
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

/**
 * What a changed source may overwrite on a tracked job (D2): the dates and vacancy count it changed
 * itself, so the user's corrections to the others survive.
 */
function pickCorrigendum(candidate: BacklogCandidate, hash: string, deadlineOn: string | null) {
  const picked: Record<string, unknown> = Object.fromEntries(
    movedFields(candidate, hash).map((field) => [field, candidate[field]]),
  );
  return withClosingTime(picked, candidate, deadlineOn);
}

/** A new last date never keeps the old date's closing time, and a time needs a date. */
function withClosingTime(
  picked: Record<string, unknown>,
  candidate: BacklogCandidate,
  deadlineOn: string | null,
) {
  if (picked.deadline_on !== undefined && picked.deadline_on !== deadlineOn) {
    picked.deadline_time = candidate.deadline_time;
  }
  if (!(picked.deadline_on ?? deadlineOn)) delete picked.deadline_time;
  return picked;
}

/**
 * The posting at this address, however its stored link is written; one that came from a source wins
 * over one typed by hand. Reads every posting's link, which is fine for one person's tracker.
 */
async function findPosting(db: Executor, sourceUrl: string) {
  const links = await db
    .select({
      id: jobPostings.id,
      sourceUrl: jobPostings.sourceUrl,
      contentHash: jobPostings.contentHash,
    })
    .from(jobPostings)
    .where(isNotNull(jobPostings.sourceUrl));
  const matches = links.filter((link) => normalizeSourceUrl(link.sourceUrl ?? "") === sourceUrl);
  const match = matches.find((link) => link.contentHash !== null) ?? matches[0];
  if (!match) return undefined;
  const [posting] = await db.select().from(jobPostings).where(eq(jobPostings.id, match.id));
  return posting;
}

/** Every address already waiting, rejected or tracked, in its compared form. */
export async function knownSourceUrls(db: Executor): Promise<Set<string>> {
  const waiting = await db.select({ url: backlogItems.sourceUrl }).from(backlogItems);
  const tracked = await db.select({ url: jobPostings.sourceUrl }).from(jobPostings);
  return new Set(
    [...waiting, ...tracked].flatMap(({ url }) => (url ? (normalizeSourceUrl(url) ?? []) : [])),
  );
}

export async function ingestToBacklog(
  db: Executor,
  input: IngestInput,
  now = Date.now(),
): Promise<IngestResult> {
  const sourceUrl = normalizeSourceUrl(input.sourceUrl);
  if (!sourceUrl)
    return { status: "invalid", reason: "The address is not a web page, or is too long." };
  const parsed = backlogCandidateSchema.safeParse(trimCandidate(input.candidate));
  if (!parsed.success) return { status: "invalid", reason: "The job details are not valid." };
  const candidate: BacklogCandidate = parsed.data;
  if (!candidate.title && !candidate.organization) {
    return { status: "invalid", reason: "There is no title or organisation." };
  }
  const contentHash = hashCandidate(candidate);

  return db.transaction(async (tx): Promise<IngestResult> => {
    // A notification already in the tracker. A posting entered by hand has no hash and is left alone.
    const posting = await findPosting(tx, sourceUrl);
    if (posting) {
      if (posting.contentHash === null) {
        return { status: "ignored", reason: "already_tracked", id: posting.id };
      }
      if (sameSource(posting.contentHash, contentHash)) {
        return { status: "unchanged", target: "posting", id: posting.id };
      }
      const merged = jobInputSchema.safeParse({
        ...currentData(posting),
        ...pickCorrigendum(candidate, posting.contentHash, posting.deadlineOn),
      });
      if (!merged.success) return { status: "invalid", reason: "The update is not valid." };
      const result = await updateJob(tx, posting.id, merged.data, now);
      if (!result.ok) return { status: "invalid", reason: "The posting cannot be updated." };
      await tx
        .update(jobPostings)
        .set({
          contentHash: hashCandidate(candidate, posting.contentHash),
          updatedAt: sql`${jobPostings.updatedAt}`,
        })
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
    // Clipping what a scraper found makes it the user's own choice, which cleanup leaves alone.
    const sourceType = input.sourceType === "CLIPPER" ? input.sourceType : item.sourceType;
    if (sameSource(item.contentHash, contentHash)) {
      if (sourceType !== item.sourceType) {
        await tx.update(backlogItems).set({ sourceType }).where(eq(backlogItems.id, item.id));
      }
      return { status: "unchanged", target: "backlog", id: item.id };
    }
    await tx
      .update(backlogItems)
      .set({
        sourceType,
        contentHash: hashCandidate(candidate, item.contentHash),
        candidate,
        updatedAt: now,
      })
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
    const existing = await findPosting(tx, item.sourceUrl);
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

const DAY_MS = 86_400_000;
const UNDATED_DAYS = 60;
const TOMBSTONE_DAYS = 180;

/**
 * Keeps what the scraper fills from growing without end (ADR 0014). A waiting item it found is
 * rejected once its last date has passed, or after 60 days when it has none; clipped items are
 * left to the user. Rejected records untouched for 180 days are deleted.
 */
export async function cleanBacklog(db: Executor, now = Date.now()) {
  const lastDate = sql`json_extract(${backlogItems.candidate}, '$.deadline_on')`;
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(backlogItems)
      .where(
        and(
          eq(backlogItems.status, "rejected"),
          lt(backlogItems.updatedAt, now - TOMBSTONE_DAYS * DAY_MS),
        ),
      )
      .returning({ id: backlogItems.id });
    const rejected = await tx
      .update(backlogItems)
      .set({ status: "rejected", candidate: null, updatedAt: now })
      .where(
        and(
          eq(backlogItems.status, "pending"),
          eq(backlogItems.sourceType, "SCRAPER"),
          or(
            lt(lastDate, localDate(new Date(now))),
            and(isNull(lastDate), lt(backlogItems.createdAt, now - UNDATED_DAYS * DAY_MS)),
          ),
        ),
      )
      .returning({ id: backlogItems.id });
    return { rejected: rejected.length, deleted: deleted.length };
  });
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

// Likely duplicates (P2-M2): worked out when asked, from pending items and recent jobs. Only "keep
// both" is stored, as a dismissal (decision D5).

const KEPT_BOTH = "duplicate_pair";
/** Older jobs belong to earlier recruitment cycles. */
const RECENT_JOBS_MS = 120 * 86_400_000;

/** What "keep both" remembers: which two rows, and what each of them said at the time. */
export type KeptPair = { subject: string; triggerKey: string };

export type DuplicateMember = MatchRow & { deadlineTime: string | null; vacancies: number | null };

/** What "Update tracked job from this" would overwrite on the job. */
export type TrackedChange = {
  field: "deadline_on" | "deadline_time" | "vacancies";
  from: string | number | null;
  to: string | number | null;
};

export type DuplicateGroup = {
  members: DuplicateMember[];
  /** `update` is empty unless the second row is a tracked job whose dates or posts the item changes. */
  pairs: (DuplicatePair & KeptPair & { update: TrackedChange[] })[];
};

type Closing = Pick<DuplicateMember, "deadlineOn" | "deadlineTime">;
type Dated = Closing & Pick<DuplicateMember, "vacancies">;

/** An update never brings a closing forward. A last date with no time closes at the end of its day. */
function closesLater({ deadline_on, deadline_time }: BacklogCandidate, job: Closing) {
  if (deadline_on === undefined) return false;
  if (job.deadlineOn === null || deadline_on > job.deadlineOn) return true;
  if (deadline_on < job.deadlineOn || job.deadlineTime === null) return false;
  return deadline_time !== undefined && deadline_time > job.deadlineTime;
}

/** The item's vacancy count, and its last date and closing time if they are later (decision D7). */
function datesFrom(candidate: BacklogCandidate, job: Closing) {
  const { deadline_on, deadline_time, vacancies } = candidate;
  const picked: Record<string, unknown> = {
    ...(vacancies !== undefined && { vacancies }),
    ...(closesLater(candidate, job) && {
      deadline_on,
      ...(deadline_time !== undefined && { deadline_time }),
    }),
  };
  return withClosingTime(picked, candidate, job.deadlineOn);
}

function changesFrom(candidate: BacklogCandidate, job: Dated): TrackedChange[] {
  const picked = datesFrom(candidate, job);
  const current = {
    deadline_on: job.deadlineOn,
    deadline_time: job.deadlineTime,
    vacancies: job.vacancies,
  };
  return (Object.keys(current) as TrackedChange["field"][])
    .filter((field) => field in picked)
    .map((field) => ({
      field,
      from: current[field],
      to: (picked[field] as TrackedChange["to"] | undefined) ?? null,
    }))
    .filter((change) => change.from !== change.to);
}

const sha256 = (values: string[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");

/** A job typed by hand has no source hash, so one is made from what it says now. */
function postingHash(job: typeof jobPostings.$inferSelect) {
  const {
    source_url: _url,
    criteria_note: _note,
    keep_criteria: _keep,
    ...said
  } = currentData(job);
  return job.contentHash ?? hashCandidate(said);
}

/**
 * The key of each pair. Both parts are digests: addresses and hashes are too long to store as they
 * are. A row is known by its address, which Accept carries over to the job.
 */
async function keyPairs<P extends DuplicatePair>(
  db: Executor,
  pairs: P[],
  rows: Map<string, MatchRow>,
  itemHashes: Map<string, string>,
) {
  const jobIds = pairs.map((pair) => pair.b).filter((id) => rows.get(id)?.kind === "posting");
  const jobs = jobIds.length
    ? await db.select().from(jobPostings).where(inArray(jobPostings.id, jobIds))
    : [];
  const hashes = new Map([
    ...itemHashes,
    ...jobs.map((job) => [job.id, postingHash(job)] as const),
  ]);
  const side = (id: string) => {
    const { kind, sourceUrl } = rows.get(id) as MatchRow;
    const address =
      kind === "backlog" ? sourceUrl : sourceUrl === null ? null : normalizeSourceUrl(sourceUrl);
    return [address ?? `job:${id}`, contentDigest(hashes.get(id) as string)] as const;
  };
  return pairs.map((pair) => {
    const sides = [side(pair.a), side(pair.b)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return {
      ...pair,
      subject: sha256(sides.map(([address]) => address)),
      triggerKey: sha256(sides.map(([, digest]) => digest)),
    };
  });
}

/** Pairs that share a row make one group, in the order of the rows. */
function group(rows: DuplicateMember[], pairs: DuplicateGroup["pairs"]): DuplicateGroup[] {
  const parent = new Map<string, string>();
  const root = (id: string): string => {
    const next = parent.get(id);
    return next === undefined ? id : root(next);
  };
  for (const { a, b } of pairs) {
    const [first, second] = [root(a), root(b)];
    if (first !== second) parent.set(second, first);
  }
  const paired = new Set(pairs.flatMap(({ a, b }) => [a, b]));
  const groups = new Map<string, DuplicateGroup>();
  for (const row of rows) {
    if (!paired.has(row.id)) continue;
    const found = groups.get(root(row.id));
    if (found) found.members.push(row);
    else groups.set(root(row.id), { members: [row], pairs: [] });
  }
  for (const pair of pairs) groups.get(root(pair.a))?.pairs.push(pair);
  return [...groups.values()];
}

/**
 * Groups of rows that look like one opening, each with at least one pending item, leaving out the
 * pairs the user chose to keep. Newest item first.
 */
export async function findDuplicateGroups(
  db: Executor,
  now = Date.now(),
): Promise<DuplicateGroup[]> {
  const items = await db
    .select()
    .from(backlogItems)
    .where(eq(backlogItems.status, "pending"))
    .orderBy(desc(backlogItems.createdAt), desc(backlogItems.id));
  if (items.length === 0) return [];
  const jobs = await db
    .select({
      id: jobPostings.id,
      organization: jobPostings.organization,
      title: jobPostings.title,
      deadlineOn: jobPostings.deadlineOn,
      deadlineTime: jobPostings.deadlineTime,
      vacancies: jobPostings.vacancies,
      sourceUrl: jobPostings.sourceUrl,
    })
    .from(jobPostings)
    .where(gte(jobPostings.createdAt, now - RECENT_JOBS_MS))
    .orderBy(desc(jobPostings.createdAt), desc(jobPostings.id));
  const candidates = new Map(items.map((item) => [item.id, readCandidate(item.candidate)]));
  const rows: DuplicateMember[] = [
    ...items.map((item) => {
      const candidate = candidates.get(item.id) as BacklogCandidate;
      return {
        id: item.id,
        kind: "backlog" as const,
        organization: candidate.organization ?? null,
        title: candidate.title ?? null,
        deadlineOn: candidate.deadline_on ?? null,
        deadlineTime: candidate.deadline_time ?? null,
        vacancies: candidate.vacancies ?? null,
        sourceUrl: item.sourceUrl,
      };
    }),
    ...jobs.map((job) => ({ ...job, kind: "posting" as const })),
  ];
  const found = findDuplicatePairs(rows);
  if (found.length === 0) return [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const keyed = await keyPairs(
    db,
    found.map((pair) => {
      const other = byId.get(pair.b) as DuplicateMember;
      const update =
        other.kind === "posting"
          ? changesFrom(candidates.get(pair.a) as BacklogCandidate, other)
          : [];
      return { ...pair, update };
    }),
    byId,
    new Map(items.map((item) => [item.id, item.contentHash])),
  );
  const kept = await db
    .select({ subject: reminderDismissals.subject, triggerKey: reminderDismissals.triggerKey })
    .from(reminderDismissals)
    .where(eq(reminderDismissals.type, KEPT_BOTH));
  const hidden = new Set(kept.map((k) => `${k.subject}:${k.triggerKey}`));
  return group(
    rows,
    keyed.filter((pair) => !hidden.has(`${pair.subject}:${pair.triggerKey}`)),
  );
}

/**
 * "Keep both" for one pair or a whole group: all or none. The keys are the ones the user was shown,
 * so a pair that has changed since comes back.
 */
export async function keepBoth(db: Executor, pairs: KeptPair[]): Promise<void> {
  if (pairs.length === 0) return;
  await db.transaction(async (tx) => {
    await tx
      .insert(reminderDismissals)
      .values(pairs.map(({ subject, triggerKey }) => ({ type: KEPT_BOTH, subject, triggerKey })))
      .onConflictDoNothing();
  });
}

export type TrackedUpdateResult = { ok: true } | { ok: false; reason: "changed" | "invalid" };

/**
 * "Update tracked job from this" (decision D7): copies the item's dates and vacancy count to the job
 * and leaves a tombstone, in one transaction. `shown` names the pair the user was looking at; if
 * either side has changed since, nothing happens.
 */
export async function updateTrackedFromItem(
  db: Executor,
  shown: { itemId: string; jobId: string; triggerKey: string },
  now = Date.now(),
): Promise<TrackedUpdateResult> {
  return db.transaction(async (tx): Promise<TrackedUpdateResult> => {
    const pair = (await findDuplicateGroups(tx, now))
      .flatMap((found) => found.pairs)
      .find((found) => found.a === shown.itemId && found.b === shown.jobId);
    if (pair?.triggerKey !== shown.triggerKey || pair.update.length === 0) {
      return { ok: false, reason: "changed" };
    }
    const [item] = await tx.select().from(backlogItems).where(eq(backlogItems.id, shown.itemId));
    const [job] = await tx.select().from(jobPostings).where(eq(jobPostings.id, shown.jobId));
    if (!item || !job) return { ok: false, reason: "changed" };
    const merged = jobInputSchema.safeParse({
      ...currentData(job),
      ...datesFrom(readCandidate(item.candidate), job),
    });
    if (!merged.success) return { ok: false, reason: "invalid" };
    const updated = await updateJob(tx, job.id, merged.data, now);
    if (!updated.ok) return { ok: false, reason: "invalid" };
    await rejectBacklogItems(tx, [item.id], now);
    return { ok: true };
  });
}
