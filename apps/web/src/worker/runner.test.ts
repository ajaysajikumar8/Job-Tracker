import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { claimNext, enqueue } from "../db/repositories/tasks";
import { tasks } from "../db/schema";
import { createTestDb } from "../db/testing";
import { DeferTaskError, defineHandler, PermanentTaskError } from "./registry";
import { createRunner, type RunnerOptions } from "./runner";

let t: Awaited<ReturnType<typeof createTestDb>>;
let clock: number;
beforeEach(async () => {
  t = await createTestDb();
  clock = 1_000_000;
});
afterEach(() => t.cleanup());

const rows = () => t.db.select().from(tasks);
const only = async () => {
  const [first] = await rows();
  if (!first) throw new Error("expected a task row");
  return first;
};
const make = (handlers: RunnerOptions["handlers"], extra: Partial<RunnerOptions> = {}) =>
  createRunner({ db: t.db, handlers, now: () => clock, ...extra });
const add = (extra: Partial<Parameters<typeof enqueue>[1]> = {}) =>
  enqueue(t.db, { type: "demo", payload: {}, ...extra }, clock);

const ok = defineHandler({ payload: z.object({}), run: async () => {} });
const boom = (retry?: false) =>
  defineHandler({
    payload: z.object({}),
    retry,
    run: async () => {
      throw new Error("boom");
    },
  });

describe("running tasks", () => {
  it("runs a due task to done and reports an empty queue", async () => {
    await add();
    const runner = make({ demo: ok });
    expect(await runner.runOnce()).toBe(true);
    expect(await only()).toMatchObject({ status: "done", attempts: 1, lastError: null });
    expect(await runner.runOnce()).toBe(false);
  });

  it("fails a task of an unknown type without throwing", async () => {
    await add({ type: "nope" });
    await make({}).runOnce();
    expect(await only()).toMatchObject({ status: "failed" });
    expect((await only()).lastError).toContain("Unknown task type");
  });

  it("fails a bad payload at once, naming the field but never its value", async () => {
    const run = vi.fn();
    const strict = defineHandler({ payload: z.object({ n: z.number() }), run });
    await add({ payload: { n: "super-secret-key" } });
    await make({ demo: strict }).runOnce();

    const failed = await only();
    expect(failed.status).toBe("failed");
    expect(failed.lastError).toContain("n:");
    expect(failed.lastError).not.toContain("super-secret-key");
    expect(run).not.toHaveBeenCalled();
  });

  it("fails at once on a PermanentTaskError", async () => {
    const permanent = defineHandler({
      payload: z.object({}),
      run: async () => {
        throw new PermanentTaskError("cannot work");
      },
    });
    await add();
    await make({ demo: permanent }).runOnce();
    expect(await only()).toMatchObject({ status: "failed", attempts: 1, lastError: "cannot work" });
  });
});

describe("retry", () => {
  it("backs off exponentially and ends as failed after the attempt cap", async () => {
    await add();
    const runner = make(
      { demo: boom() },
      { maxAttempts: 3, backoffBaseMs: 1000, backoffMaxMs: 3000 },
    );

    await runner.runOnce();
    expect(await only()).toMatchObject({
      status: "queued",
      attempts: 1,
      runAfter: clock + 1000,
      lastError: "boom",
    });
    expect(await runner.runOnce()).toBe(false); // not due yet

    clock += 1000;
    await runner.runOnce();
    expect(await only()).toMatchObject({ status: "queued", attempts: 2, runAfter: clock + 2000 });

    clock += 2000;
    await runner.runOnce();
    expect(await only()).toMatchObject({ status: "failed", attempts: 3, lastError: "boom" });
  });

  it("caps the delay", async () => {
    await add();
    const runner = make(
      { demo: boom() },
      { maxAttempts: 9, backoffBaseMs: 1000, backoffMaxMs: 1500 },
    );
    await runner.runOnce();
    clock += 1000;
    await runner.runOnce();
    expect((await only()).runAfter).toBe(clock + 1500);
  });

  it("a non-retryable task ends as failed after one attempt", async () => {
    await add();
    await make({ demo: boom(false) }).runOnce();
    expect(await only()).toMatchObject({ status: "failed", attempts: 1 });
  });

  it("a failing task whose key was queued again is failed as superseded, not stuck", async () => {
    await add({ dedupeKey: "k" });
    const reenqueue = defineHandler({
      payload: z.object({}),
      run: async () => {
        await add({ dedupeKey: "k" }); // a profile edit during the run
        throw new Error("boom");
      },
    });
    await make({ demo: reenqueue }).runOnce();

    const all = await rows();
    expect(all.map((r) => r.status).sort()).toEqual(["failed", "queued"]);
  });
});

describe("waiting", () => {
  const waits = (retry?: false) =>
    defineHandler({
      payload: z.object({}),
      retry,
      run: async () => {
        throw new DeferTaskError("The provider is down", 60_000);
      },
    });

  it("puts a task that has to wait back in the queue for later, without using up an attempt", async () => {
    await add();
    await make({ demo: waits() }).runOnce();
    expect(await only()).toMatchObject({
      status: "queued",
      attempts: 0,
      runAfter: clock + 60_000,
      lastError: "The provider is down",
    });
  });

  it("never runs it before then, and runs it once the time has come", async () => {
    await add();
    const runner = make({ demo: waits() });
    await runner.runOnce();
    clock += 59_999;
    expect(await runner.runOnce()).toBe(false);
    clock += 1;
    expect(await runner.runOnce()).toBe(true);
  });

  it("can wait for ever: waiting is not a failure, so the attempt cap never ends it", async () => {
    await add();
    const runner = make({ demo: waits() }, { maxAttempts: 2 });
    for (let i = 0; i < 6; i++) {
      await runner.runOnce();
      clock += 60_000;
    }
    expect(await only()).toMatchObject({ status: "queued", attempts: 0 });
  });

  it("finishes the task once the work can be done", async () => {
    let down = true;
    const flaky = defineHandler({
      payload: z.object({}),
      run: async () => {
        if (down) throw new DeferTaskError("down", 1000);
      },
    });
    await add();
    const runner = make({ demo: flaky });
    await runner.runOnce();
    down = false;
    clock += 1000;
    await runner.runOnce();
    expect(await only()).toMatchObject({ status: "done", lastError: null });
  });

  it("fails a task that must never run twice instead of queueing it again", async () => {
    await add();
    await make({ demo: waits(false) }).runOnce();
    expect(await only()).toMatchObject({ status: "failed" });
  });
});

describe("stale recovery", () => {
  /** Claims a task and leaves it `running`, as a killed worker would. */
  const abandon = async (extra: Parameters<typeof add>[0] = {}) => {
    await add(extra);
    await claimNext(t.db, clock);
  };

  it("re-queues a task left running past the timeout, and a restarted worker finishes it", async () => {
    await abandon();
    const runner = make({ demo: ok }, { staleMs: 5000 });

    expect(await runner.recoverStale()).toBe(0); // not stale yet
    clock += 5001;
    expect(await runner.recoverStale()).toBe(1);
    expect(await only()).toMatchObject({ status: "queued", attempts: 1 });

    await runner.runOnce();
    expect(await only()).toMatchObject({ status: "done", attempts: 2 });
  });

  it("fails a stale task that cannot be retried, or that already used its attempts", async () => {
    await abandon();
    clock += 10;
    await make({ demo: boom(false) }, { staleMs: 5 }).recoverStale();
    expect(await only()).toMatchObject({ status: "failed" });
  });

  it("fails a stale task that used its last attempt, so a task that kills the worker cannot loop", async () => {
    await abandon();
    clock += 10;
    await make({ demo: ok }, { staleMs: 5, maxAttempts: 1 }).recoverStale();
    expect(await only()).toMatchObject({ status: "failed" });
  });

  it("drops a stale task when an identical one is already queued", async () => {
    await abandon({ dedupeKey: "k" });
    await add({ dedupeKey: "k" });
    clock += 10;
    await make({ demo: ok }, { staleMs: 5 }).recoverStale();
    expect((await rows()).map((r) => r.status).sort()).toEqual(["failed", "queued"]);
  });

  it("recovers two stale tasks that share a key without colliding with each other", async () => {
    await abandon({ dedupeKey: "k" });
    await abandon({ dedupeKey: "k" });
    clock += 10;
    expect(await make({ demo: ok }, { staleMs: 5 }).recoverStale()).toBe(2);
    expect((await rows()).map((r) => r.status).sort()).toEqual(["failed", "queued"]);
  });
});

describe("loop, shutdown and heartbeat", () => {
  it("start() works through the queue and beats while running", async () => {
    await add();
    await add();
    const heartbeat = vi.fn(async () => {});
    const runner = make({ demo: ok }, { pollMs: 10, now: Date.now, heartbeat });
    runner.start();
    await vi.waitFor(async () =>
      expect((await rows()).every((r) => r.status === "done")).toBe(true),
    );
    await runner.stop();

    expect(heartbeat).toHaveBeenCalled();
  });

  it("recovers stale tasks when it starts", async () => {
    await add();
    await claimNext(t.db, 0); // running since the epoch
    const runner = make({ demo: ok }, { pollMs: 10, now: Date.now });
    runner.start();
    await vi.waitFor(async () => expect((await only()).status).toBe("done"));
    await runner.stop();
  });

  it("a database error in the loop is logged, not fatal", async () => {
    const log = vi.fn();
    const runner = createRunner({
      db: {
        select() {
          throw new Error("SQLITE_BUSY");
        },
      } as never,
      handlers: {},
      log,
      pollMs: 5,
      heartbeatMs: 60_000,
    });
    runner.start();
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(expect.stringContaining("worker loop error")),
    );
    await runner.stop();
  });

  it("shutdown waits for the running task to finish and leaves nothing running", async () => {
    let finish!: () => void;
    const slow = defineHandler({
      payload: z.object({}),
      run: () => new Promise<void>((resolve) => (finish = resolve)),
    });
    await add();
    const runner = make({ demo: slow }, { pollMs: 10, now: Date.now, graceMs: 2000 });
    runner.start();
    await vi.waitFor(async () => expect((await only()).status).toBe("running"));

    const stopped = runner.stop();
    finish();
    await stopped;
    expect(await only()).toMatchObject({ status: "done" });
  });

  it("shutdown releases a task that outlives the grace period, returning its attempt", async () => {
    const hang = defineHandler({ payload: z.object({}), run: () => new Promise<void>(() => {}) });
    await add();
    const runner = make({ demo: hang }, { pollMs: 10, now: Date.now, graceMs: 50 });
    runner.start();
    await vi.waitFor(async () => expect((await only()).status).toBe("running"));

    await runner.stop();
    expect(await only()).toMatchObject({ status: "queued", attempts: 0 });
  });

  it("shutdown fails, not re-queues, a non-retryable task it had to interrupt", async () => {
    const hang = defineHandler({
      payload: z.object({}),
      retry: false,
      run: () => new Promise<void>(() => {}),
    });
    await add();
    const runner = make({ demo: hang }, { pollMs: 10, now: Date.now, graceMs: 50 });
    runner.start();
    await vi.waitFor(async () => expect((await only()).status).toBe("running"));

    await runner.stop();
    expect((await only()).status).toBe("failed");
  });

  it("a handler that aborts on the shutdown signal is released, not failed", async () => {
    const cooperative = defineHandler({
      payload: z.object({}),
      run: (_payload, { signal }) =>
        new Promise<void>((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    });
    await add();
    const runner = make({ demo: cooperative }, { pollMs: 10, now: Date.now });
    runner.start();
    await vi.waitFor(async () => expect((await only()).status).toBe("running"));

    await runner.stop();
    expect(await only()).toMatchObject({ status: "queued", attempts: 0, lastError: null });
  });
});

describe("secrets in a payload", () => {
  const withKey = { upload: "u.zip", key: "TOP-SECRET-KEY" };
  const secretHandler = (run: Parameters<typeof defineHandler>[0]["run"], retry?: false) =>
    defineHandler({
      payload: z.object({ upload: z.string(), key: z.string().optional() }),
      retry,
      secretFields: ["key"],
      run: run as never,
    });
  const payloadText = async () => JSON.stringify((await only()).payload);

  it("is removed after a success, keeping the rest of the payload", async () => {
    await add({ payload: withKey });
    await make({ demo: secretHandler(async () => {}) }).runOnce();
    expect(await only()).toMatchObject({ status: "done", payload: { upload: "u.zip" } });
    expect(await payloadText()).not.toContain("TOP-SECRET");
  });

  it("is removed after a failure, retried or not", async () => {
    await add({ payload: withKey });
    await make({
      demo: secretHandler(async () => {
        throw new Error("wrong key");
      }, false),
    }).runOnce();
    expect(await only()).toMatchObject({ status: "failed" });
    expect(await payloadText()).not.toContain("TOP-SECRET");
  });

  it("is removed from a task a crashed worker left running", async () => {
    await add({ payload: withKey });
    await claimNext(t.db, clock);
    clock += 10;
    expect(await payloadText()).toContain("TOP-SECRET"); // still there while the task is running
    await make({ demo: secretHandler(async () => {}, false) }, { staleMs: 5 }).recoverStale();
    expect(await only()).toMatchObject({ status: "failed" });
    expect(await payloadText()).not.toContain("TOP-SECRET");
  });

  it("is removed when shutdown interrupts the task", async () => {
    const hang = secretHandler(() => new Promise<void>(() => {}), false);
    await add({ payload: withKey });
    const runner = make({ demo: hang }, { pollMs: 10, now: Date.now, graceMs: 50 });
    runner.start();
    await vi.waitFor(async () => expect((await only()).status).toBe("running"));
    await runner.stop();
    expect(await payloadText()).not.toContain("TOP-SECRET");
  });

  it("leaves a task with no secret fields alone", async () => {
    await add({ payload: { n: 1 } });
    await make({
      demo: defineHandler({ payload: z.object({ n: z.number() }), run: async () => {} }),
    }).runOnce();
    expect((await only()).payload).toEqual({ n: 1 });
  });
});

describe("restart request", () => {
  it("calls onRestart once the task is marked done, not before", async () => {
    const seen: string[] = [];
    const onRestart = vi.fn(async () => {
      seen.push((await only()).status);
    });
    const restarts = defineHandler({
      payload: z.object({}),
      run: async (_payload, { requestRestart }) => requestRestart(),
    });
    await add();
    await make({ demo: restarts }, { onRestart }).runOnce();
    expect(onRestart).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(seen).toEqual(["done"]));
  });

  it("does not call it for a task that did not ask, or one that asked and then failed", async () => {
    const onRestart = vi.fn();
    await add();
    await make({ demo: ok }, { onRestart }).runOnce();
    const askedThenFailed = defineHandler({
      payload: z.object({}),
      retry: false,
      run: async (_payload, { requestRestart }) => {
        requestRestart();
        throw new Error("too late");
      },
    });
    await add();
    await make({ demo: askedThenFailed }, { onRestart }).runOnce();
    expect(onRestart).not.toHaveBeenCalled();
  });
});
