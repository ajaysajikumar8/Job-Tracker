import { canTransition, type Stage } from "../jobs/lifecycle";
import { sampleJobs } from "./sample";
import {
  checkRoom,
  FIELDS,
  type FieldTimes,
  isJob,
  type JobFields,
  jobFieldsSchema,
  type LocalJob,
  type LocalRecord,
  type LocalState,
  type REASONS,
} from "./schema";

// Every change to the browser edition's data, as pure functions from one state to the next.

export const emptyState = (): LocalState => ({
  version: 1,
  seeded: false,
  records: [],
  recoveryKey: null,
  changes: 0,
  exportedChanges: 0,
  lastExportAt: null,
});

const allFields = (at: number) =>
  Object.fromEntries(FIELDS.map((field) => [field, at])) as FieldTimes;

export function addJob(
  state: LocalState,
  fields: JobFields,
  now: number,
  id: string = crypto.randomUUID(),
): LocalState {
  const job: LocalJob = {
    ...jobFieldsSchema.parse(fields),
    id,
    fieldsAt: allFields(now),
    stage: "DISCOVERED",
    rejectionReason: null,
    history: [{ id: crypto.randomUUID(), from: null, to: "DISCOVERED", at: now }],
    updatedAt: now,
    restoredAt: 0,
    stageAt: now,
    sample: false,
  };
  const records = [...state.records, job];
  checkRoom(records);
  return { ...state, records, changes: state.changes + 1 };
}

/** Strictly later than the last change, so a slow clock cannot make an edit lose to what it edited. */
const stamp = (previous: number, now: number) => Math.max(now, previous + 1);

function change(
  state: LocalState,
  id: string,
  apply: (job: LocalJob) => LocalRecord | null,
): LocalState {
  const job = state.records.find((record) => record.id === id);
  if (!job || !isJob(job)) throw new Error("This job is no longer here.");
  const next = apply(job);
  if (next === job) return state;
  // A sample job is not the user's own until edited, so it is nothing to back up.
  const own = next ? !(isJob(next) && next.sample) && !(job.sample && !isJob(next)) : false;
  return {
    ...state,
    records: state.records.flatMap((record) => (record.id === id ? (next ?? []) : record)),
    changes: state.changes + (own ? 1 : 0),
  };
}

const fieldsOf = (job: LocalJob) =>
  Object.fromEntries(FIELDS.map((field) => [field, job[field]])) as JobFields;

/** Writes the fields given and stamps only those whose value differs. */
function write(job: LocalJob, changes: Partial<JobFields>, now: number): LocalJob {
  const parsed = jobFieldsSchema.parse({ ...fieldsOf(job), ...changes });
  const changed = FIELDS.filter((field) => parsed[field] !== job[field]);
  if (changed.length === 0) return job;
  const fieldsAt = { ...job.fieldsAt };
  for (const field of changed) fieldsAt[field] = stamp(fieldsAt[field], now);
  const updatedAt = Math.max(job.updatedAt, ...changed.map((field) => fieldsAt[field]));
  return { ...job, ...parsed, fieldsAt, updatedAt };
}

/**
 * Writes only the fields given, so a form opened earlier cannot undo what another tab changed since.
 * An edited sample job becomes the user's own.
 */
export const editJob = (state: LocalState, id: string, changes: Partial<JobFields>, now: number) =>
  change(state, id, (job) => {
    const next = write(job, changes, now);
    return next === job ? job : { ...next, sample: false };
  });

export const moveJob = (
  state: LocalState,
  id: string,
  to: Stage,
  reason: (typeof REASONS)[number] | null,
  now: number,
) =>
  change(state, id, (job) => {
    if (!canTransition(job.stage, to)) throw new Error("That move is not allowed.");
    if (to === "REJECTED" && !reason) throw new Error("Choose why it ended.");
    const at = stamp(job.stageAt, now);
    return {
      ...job,
      stage: to,
      rejectionReason: to === "REJECTED" ? reason : null,
      history: [...job.history, { id: crypto.randomUUID(), from: job.stage, to, at }],
      stageAt: at,
      updatedAt: Math.max(job.updatedAt, at),
    };
  });

export const followedUp = (state: LocalState, id: string, now: number) =>
  change(state, id, (job) => write(job, { followUpOn: null }, now));

export const deleteJob = (state: LocalState, id: string, now: number) =>
  change(state, id, (job) => {
    // A sample job exists nowhere else, so nothing needs telling.
    if (job.sample) return null;
    const at = stamp(job.updatedAt, now);
    return { id, updatedAt: at, deletedAt: at };
  });

/** "Replace everything": the file's records take this device's place. */
export function restore(state: LocalState, records: LocalRecord[], now: number): LocalState {
  checkRoom(records);
  const held = new Map(state.records.map((record) => [record.id, record]));
  return {
    ...state,
    records: records.map((record) => {
      if (!isJob(record)) return record;
      // Later than a deletion made here, even if this clock is behind the one that made it.
      const after = Math.max(record.updatedAt, held.get(record.id)?.updatedAt ?? 0);
      return { ...record, restoredAt: stamp(after, now) };
    }),
  };
}

/** Fills a device that has never opened the app. */
export const seed = (state: LocalState, now: number): LocalState =>
  state.seeded
    ? state
    : { ...state, seeded: true, records: [...state.records, ...sampleJobs(now)] };

export const clearSample = (state: LocalState): LocalState => ({
  ...state,
  records: state.records.filter((record) => !(isJob(record) && record.sample)),
});

export function resetSample(state: LocalState, now: number): LocalState {
  const next = seed({ ...clearSample(state), seeded: false }, now);
  checkRoom(next.records);
  return next;
}
