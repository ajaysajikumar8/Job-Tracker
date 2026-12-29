import { FIELDS, isJob, type LocalJob, type LocalRecord } from "./schema";

// Every rule here picks the same winner whichever side or order it is given, so devices agree.

const later = (at: number, value: unknown, otherAt: number, other: unknown) =>
  at !== otherAt ? at > otherAt : JSON.stringify(value) >= JSON.stringify(other);

function joinHistory(a: LocalJob["history"], b: LocalJob["history"]): LocalJob["history"] {
  const byId = new Map([...a, ...b].map((entry) => [entry.id, entry]));
  return [...byId.values()].sort((x, y) => x.at - y.at || x.id.localeCompare(y.id));
}

/**
 * A deletion wins over any edit, as the marker holds nothing an edit could be merged into. Only a
 * restore made after it brings the job back.
 */
function combine(a: LocalRecord, b: LocalRecord): LocalRecord {
  if (!isJob(a)) {
    if (!isJob(b)) return b.deletedAt > a.deletedAt ? b : a;
    return b.restoredAt > a.deletedAt ? b : a;
  }
  if (!isJob(b)) return a.restoredAt > b.deletedAt ? a : b;
  const next: LocalJob = { ...a, fieldsAt: { ...a.fieldsAt } };
  for (const field of FIELDS) {
    if (later(a.fieldsAt[field], a[field], b.fieldsAt[field], b[field])) continue;
    Object.assign(next, { [field]: b[field] });
    next.fieldsAt[field] = b.fieldsAt[field];
  }
  const stageOf = (job: LocalJob) => [job.stage, job.rejectionReason];
  if (!later(a.stageAt, stageOf(a), b.stageAt, stageOf(b))) {
    next.stage = b.stage;
    next.rejectionReason = b.rejectionReason;
    next.stageAt = b.stageAt;
  }
  next.history = joinHistory(a.history, b.history);
  next.sample = a.sample && b.sample;
  next.restoredAt = Math.max(a.restoredAt, b.restoredAt);
  next.updatedAt = Math.max(a.updatedAt, b.updatedAt);
  return next;
}

export type MergeResult = {
  records: LocalRecord[];
  added: number;
  updated: number;
  removed: number;
  /** Jobs in the other side that stay away because they were deleted here. */
  deletedHere: number;
};

/** Record by record. `theirs` may come from a file or another device; its sample jobs are ignored. */
export function mergeRecords(mine: LocalRecord[], theirs: LocalRecord[]): MergeResult {
  const byId = new Map(mine.map((record) => [record.id, record]));
  const count = { added: 0, updated: 0, removed: 0, deletedHere: 0 };
  for (const record of theirs) {
    if (isJob(record) && record.sample) continue;
    const held = byId.get(record.id);
    const next = held ? combine(held, record) : record;
    byId.set(record.id, next);
    if (!held) {
      if (isJob(next)) count.added += 1;
    } else if (!isJob(held)) {
      if (isJob(next)) count.added += 1;
      else if (isJob(record)) count.deletedHere += 1;
    } else if (JSON.stringify(held) !== JSON.stringify(next)) {
      if (isJob(next)) count.updated += 1;
      else count.removed += 1;
    }
  }
  const records = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  return { records, ...count };
}
