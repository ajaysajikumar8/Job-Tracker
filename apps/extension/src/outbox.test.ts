import type { ClipPayload } from "@jat/shared/clip";
import { describe, expect, it } from "vitest";
import type { SendResult } from "./api";
import { backoff, createOutbox, type Entry, nextAlarm } from "./outbox";

const clip = (id: string, title = "Clerk"): ClipPayload => ({
  clip_id: id,
  source_url: "https://jobs.example.test/1",
  candidate: { title },
});
const delivered: SendResult = { kind: "delivered", status: "created" };

/** Storage, clock, alarm and app, all in memory; `answers` are used up in order. */
function world(answers: (SendResult | Promise<SendResult>)[] = [], stored: Entry[] = []) {
  const state = {
    stored,
    time: 1_000_000,
    alarm: null as number | null,
    sent: [] as string[],
    answers,
  };
  const io = {
    load: async () => structuredClone(state.stored),
    save: async (entries: Entry[]) => {
      state.stored = structuredClone(entries);
    },
    send: async (payload: ClipPayload) => {
      state.sent.push(payload.candidate.title ?? "");
      return state.answers.shift() ?? delivered;
    },
    now: () => state.time,
    wakeAt: async (at: number | null) => {
      state.alarm = at;
    },
  };
  return { state, io };
}

describe("the outbox", () => {
  it("sends at once and keeps nothing once delivered", async () => {
    const { state, io } = world();
    const sent = await createOutbox(io).submit(clip("a"));
    expect(sent).toEqual({ result: delivered, attempts: 1 });
    expect(state.stored).toEqual([]);
    expect(state.alarm).toBeNull();
  });

  it("stores the clip before sending it", async () => {
    const { state, io } = world();
    let atSend: Entry[] = [];
    const outbox = createOutbox({
      ...io,
      send: async () => {
        atSend = state.stored;
        return delivered;
      },
    });
    await outbox.submit(clip("a"));
    expect(atSend).toMatchObject([{ state: "sending", attempts: 1 }]);
    expect(state.alarm).toBeNull();
  });

  it("keeps a clip while the app is off, waits longer each time, and delivers it once", async () => {
    const off: SendResult = { kind: "unreachable" };
    const { state, io } = world([off, off]);
    const outbox = createOutbox(io);
    await outbox.submit(clip("a"));
    expect(state.stored).toMatchObject([{ state: "pending", failure: "unreachable" }]);
    expect(state.alarm).toBe(state.time + 30_000);

    await outbox.flush(); // not due yet
    expect(state.sent).toHaveLength(1);

    state.time += 30_000;
    await outbox.flush();
    expect(state.alarm).toBe(state.time + 60_000);

    state.time += 60_000;
    await outbox.flush();
    await outbox.flush();
    expect(state.sent).toHaveLength(3);
    expect(state.stored).toEqual([]);
  });

  it("never waits longer than half an hour", () => {
    expect(backoff(1)).toBe(30_000);
    expect(backoff(50)).toBe(30 * 60_000);
  });

  it.each(["wrong_code", "wrong_origin", "demo", "too_large", "invalid", "not_the_app"] as const)(
    "leaves a clip answered %s for the user, and does not retry it",
    async (kind) => {
      const { state, io } = world([{ kind }]);
      const outbox = createOutbox(io);
      await outbox.submit(clip("a"));
      expect(state.stored).toMatchObject([{ state: "attention", failure: kind }]);
      expect(state.alarm).toBeNull();
      state.time += 3_600_000;
      await outbox.flush();
      await outbox.retry(); // "Retry now" is for waiting clips only
      expect(state.sent).toHaveLength(1);
      await outbox.retry("a");
      expect(state.stored).toEqual([]);
    },
  );

  it("sends again a clip whose worker was stopped mid-send", async () => {
    const stuck: Entry = { payload: clip("a"), state: "sending", attempts: 1, nextAttemptAt: 0 };
    const { state, io } = world([{ kind: "delivered", status: "unchanged" }], [stuck]);
    expect(nextAlarm([stuck], state.time)).toBe(state.time + 60_000);
    const outbox = createOutbox(io);
    await outbox.start();
    expect(state.sent).toHaveLength(1);
    expect(state.stored).toEqual([]);
  });

  it("recovers before a clip that arrives while the worker starts", async () => {
    const stuck: Entry = {
      payload: clip("a", "old"),
      state: "sending",
      attempts: 1,
      nextAttemptAt: 0,
    };
    const { state, io } = world([], [stuck]);
    const outbox = createOutbox(io);
    await Promise.all([outbox.start(), outbox.submit(clip("b", "new"))]);
    expect(state.sent).toEqual(["old", "new"]);
    expect(state.stored).toEqual([]);
  });

  it("loses nothing and sends nothing twice when clips and flushes overlap", async () => {
    let release: (result: SendResult) => void = () => {};
    const slow = new Promise<SendResult>((resolve) => {
      release = resolve;
    });
    const { state, io } = world([slow]);
    const outbox = createOutbox(io);
    const first = outbox.submit(clip("a", "one"));
    const others = [outbox.submit(clip("b", "two")), outbox.flush(), outbox.flush()];
    await new Promise((resolve) => setTimeout(resolve, 5));
    // The second clip is already stored while the first is still on its way.
    expect(state.stored.map((entry) => entry.state)).toEqual(["sending", "pending"]);
    release(delivered);
    await Promise.all([first, ...others]);
    expect(state.sent).toEqual(["one", "two"]);
    expect(state.stored).toEqual([]);
  });

  it("keeps a new version sent while the old one was still on its way", async () => {
    let release: (result: SendResult) => void = () => {};
    const slow = new Promise<SendResult>((resolve) => {
      release = resolve;
    });
    const { state, io } = world([slow]);
    const outbox = createOutbox(io);
    const first = outbox.submit(clip("a", "old"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = outbox.submit(clip("a", "new"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    release(delivered);
    await Promise.all([first, second]);
    expect(state.sent).toEqual(["old", "new"]);
    expect(state.stored).toEqual([]);
  });

  it("replaces a clip that was fixed and sent again, and can discard one", async () => {
    const { state, io } = world([{ kind: "invalid" }, { kind: "invalid" }]);
    const outbox = createOutbox(io);
    await outbox.submit(clip("a", "bad"));
    await outbox.submit(clip("a", "better"));
    expect(state.stored).toMatchObject([
      { attempts: 1, payload: { candidate: { title: "better" } } },
    ]);
    await outbox.discard("a");
    expect(state.stored).toEqual([]);
  });

  it("treats a send that throws as an unreachable app", async () => {
    const { state, io } = world();
    await createOutbox({ ...io, send: () => Promise.reject(new Error("boom")) }).submit(clip("a"));
    expect(state.stored).toMatchObject([{ state: "pending", failure: "unreachable" }]);
  });
});
