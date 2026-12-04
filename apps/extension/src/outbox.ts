import type { ClipPayload } from "@jat/shared/clip";
import type { Failure, SendResult } from "./api";

// Clips the user confirmed and the app does not have yet (ADR 0007). No browser calls here: storage,
// sending, the clock and the alarm come in as `OutboxIO`. Delivered clips are removed.

export type Entry = {
  payload: ClipPayload;
  /** `attention` is not retried by itself: the user has something to fix. */
  state: "pending" | "sending" | "attention";
  attempts: number;
  nextAttemptAt: number;
  failure?: Failure;
  reason?: string;
};

export type Sent = { result: SendResult; attempts: number };

const RETRIED: readonly Failure[] = ["unreachable", "app_error"];
const FIRST_DELAY = 30_000;
const LONGEST_DELAY = 30 * 60_000;
/** If the worker is stopped mid-send, an alarm this much later wakes a fresh one. */
const SEND_WATCHDOG = 60_000;

export const entryId = (entry: Entry) => entry.payload.clip_id;
export const backoff = (attempts: number) =>
  Math.min(FIRST_DELAY * 2 ** Math.max(attempts - 1, 0), LONGEST_DELAY);

const patch = (entries: Entry[], id: string, change: (entry: Entry) => Entry) =>
  entries.map((entry) => (entryId(entry) === id ? change(entry) : entry));

/** Adds a clip; one with the same `clip_id` (an edited one) takes the old one's place. */
export function add(entries: Entry[], payload: ClipPayload, now: number): Entry[] {
  const entry: Entry = { payload, state: "pending", attempts: 0, nextAttemptAt: now };
  return entries.some((old) => entryId(old) === payload.clip_id)
    ? patch(entries, payload.clip_id, () => entry)
    : [...entries, entry];
}

/** For a freshly started worker: no send of an earlier one can still be running. */
export const recover = (entries: Entry[], now: number): Entry[] =>
  entries.map((entry) =>
    entry.state === "sending" ? { ...entry, state: "pending", nextAttemptAt: now } : entry,
  );

export const nextDue = (entries: Entry[], now: number) =>
  entries.find((entry) => entry.state === "pending" && entry.nextAttemptAt <= now);

export const markSending = (entries: Entry[], id: string): Entry[] =>
  patch(entries, id, (entry) => ({ ...entry, state: "sending", attempts: entry.attempts + 1 }));

export function settle(entries: Entry[], id: string, result: SendResult, now: number): Entry[] {
  // A clip fixed and sent again while the old version was on its way is waiting anew: keep it.
  const sent = entries.find((entry) => entryId(entry) === id && entry.state === "sending");
  if (!sent) return entries;
  if (result.kind === "delivered") return entries.filter((entry) => entry !== sent);
  const again = RETRIED.includes(result.kind);
  return patch(entries, id, (entry) => ({
    ...entry,
    state: again ? "pending" : "attention",
    nextAttemptAt: again ? now + backoff(entry.attempts) : now,
    failure: result.kind as Failure,
    reason: result.reason,
  }));
}

/** The user asking again: one clip whatever its state, or without an id every waiting one. */
export const retry = (entries: Entry[], now: number, id?: string): Entry[] =>
  entries.map((entry) => {
    const chosen = id ? entryId(entry) === id : entry.state === "pending";
    return chosen && entry.state !== "sending"
      ? { ...entry, state: "pending", nextAttemptAt: now }
      : entry;
  });

export const discard = (entries: Entry[], id: string) =>
  entries.filter((entry) => entryId(entry) !== id);

/** When to wake next, or null when nothing will happen by itself. */
export function nextAlarm(entries: Entry[], now: number): number | null {
  const times = entries.flatMap((entry) => {
    if (entry.state === "pending") return [entry.nextAttemptAt];
    return entry.state === "sending" ? [now + SEND_WATCHDOG] : [];
  });
  return times.length ? Math.min(...times) : null;
}

export type OutboxIO = {
  load(): Promise<Entry[]>;
  save(entries: Entry[]): Promise<void>;
  send(payload: ClipPayload): Promise<SendResult>;
  now(): number;
  wakeAt(at: number | null): Promise<void>;
};

/**
 * The only writer of the stored outbox. Changes run one at a time, and so do sends; a change never
 * waits for a send. Create it once per worker.
 */
export function createOutbox(io: OutboxIO) {
  const answers = new Map<string, Sent>();
  let writes: Promise<unknown> = Promise.resolve();
  let sends: Promise<unknown> = Promise.resolve();

  function change(apply: (entries: Entry[]) => Entry[]): Promise<void> {
    const done = writes.then(async () => {
      const entries = apply(await io.load());
      await io.save(entries);
      await io.wakeAt(nextAlarm(entries, io.now()));
    });
    writes = done.catch(() => {});
    return done;
  }

  async function drain() {
    for (;;) {
      let claimed: Entry | undefined;
      await change((entries) => {
        const due = nextDue(entries, io.now());
        if (!due) return entries;
        const next = markSending(entries, entryId(due));
        claimed = next.find((entry) => entryId(entry) === entryId(due));
        return next;
      });
      if (!claimed) return;
      const { payload, attempts } = claimed;
      const result = await io.send(payload).catch((): SendResult => ({ kind: "unreachable" }));
      await change((entries) => settle(entries, payload.clip_id, result, io.now()));
      answers.set(payload.clip_id, { result, attempts });
    }
  }

  function flush(): Promise<void> {
    const run = sends.then(drain);
    sends = run.catch(() => {});
    return run;
  }

  // Queued before anything else can be.
  const recovered = change((entries) => recover(entries, io.now()));

  return {
    async start() {
      await recovered;
      await flush();
    },
    flush,
    /** Stores the clip first, then tries to send it. */
    async submit(payload: ClipPayload): Promise<Sent | undefined> {
      await change((entries) => add(entries, payload, io.now()));
      await flush();
      return answers.get(payload.clip_id);
    },
    async retry(id?: string): Promise<Sent | undefined> {
      await change((entries) => retry(entries, io.now(), id));
      await flush();
      return id ? answers.get(id) : undefined;
    },
    discard: (id: string) => change((entries) => discard(entries, id)),
  };
}
