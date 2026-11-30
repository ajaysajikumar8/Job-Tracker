import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tasks } from "../schema";
import { createTestDb } from "../testing";
import { claimNext, complete, enqueue, fail, findStale, hasDueTask, requeue } from "./tasks";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const row = async (id: string) => (await t.db.select().from(tasks).where(eq(tasks.id, id)))[0];
const claimed1 = async () => {
  const claimed = await claimNext(t.db);
  if (!claimed) throw new Error("expected a claimable task");
  return claimed;
};
const task = (extra: Partial<Parameters<typeof enqueue>[1]> = {}) => ({
  type: "demo",
  payload: {},
  ...extra,
});

describe("enqueue", () => {
  it("leaves one queued row for two enqueues of the same key", async () => {
    expect(await enqueue(t.db, task({ dedupeKey: "k" }))).toBe(true);
    expect(await enqueue(t.db, task({ dedupeKey: "k" }))).toBe(false);
    expect(await t.db.select().from(tasks)).toHaveLength(1);
  });

  it("never dedupes tasks without a key", async () => {
    await enqueue(t.db, task());
    await enqueue(t.db, task());
    expect(await t.db.select().from(tasks)).toHaveLength(2);
  });

  it("a running task does not block a fresh queued one", async () => {
    await enqueue(t.db, task({ dedupeKey: "k" }));
    await claimNext(t.db);
    expect(await enqueue(t.db, task({ dedupeKey: "k" }))).toBe(true);
  });
});

describe("hasDueTask", () => {
  it("is true only for a queued task that is due", async () => {
    expect(await hasDueTask(t.db, 1000)).toBe(false);
    await enqueue(t.db, task({ runAfter: 5000 }), 1000);
    expect(await hasDueTask(t.db, 1000)).toBe(false);
    expect(await hasDueTask(t.db, 5000)).toBe(true);
    await claimNext(t.db, 5000);
    expect(await hasDueTask(t.db, 5000)).toBe(false);
  });
});

describe("claimNext", () => {
  it("takes the oldest due task, counts the attempt and skips future tasks", async () => {
    await enqueue(t.db, task({ type: "later", runAfter: 5000 }), 1000);
    await enqueue(t.db, task({ type: "due", runAfter: 900 }), 1000);

    const claimed = await claimNext(t.db, 1000);
    expect(claimed).toMatchObject({ type: "due", status: "running", attempts: 1, updatedAt: 1000 });
    expect(await claimNext(t.db, 1000)).toBeUndefined();
    expect((await claimNext(t.db, 5000))?.type).toBe("later");
  });

  it("never hands one task to two workers (two connections, one file)", async () => {
    const other = await t.openAnother();
    const total = 40;
    for (let i = 0; i < total; i++) await enqueue(t.db, task({ payload: { i } }));

    const drain = async (db: typeof t.db) => {
      const ids: string[] = [];
      for (let next = await claimNext(db); next; next = await claimNext(db)) ids.push(next.id);
      return ids;
    };
    const [a, b] = await Promise.all([drain(t.db), drain(other.db)]);

    expect(a.length + b.length).toBe(total);
    expect(new Set([...a, ...b]).size).toBe(total);
  });
});

describe("settling a claimed task", () => {
  it("complete and fail only act on the claim they were given", async () => {
    await enqueue(t.db, task());
    const claimed = await claimed1();
    const staleClaim = { id: claimed.id, attempts: claimed.attempts - 1 };

    expect(await complete(t.db, staleClaim)).toBe(false);
    expect(await fail(t.db, staleClaim, "x")).toBe(false);
    expect(await complete(t.db, claimed)).toBe(true);
    expect((await row(claimed.id))?.status).toBe("done");
    expect(await complete(t.db, claimed)).toBe(false);
  });

  it("requeue puts the task back, optionally returning the attempt", async () => {
    await enqueue(t.db, task());
    const claimed = await claimed1();

    expect(
      await requeue(t.db, claimed, { runAfter: 10, error: "boom", giveBackAttempt: true }),
    ).toBe("queued");
    expect(await row(claimed.id)).toMatchObject({
      status: "queued",
      attempts: 0,
      runAfter: 10,
      lastError: "boom",
    });
  });

  it("requeue fails the task instead of crashing when an identical one is already queued", async () => {
    await enqueue(t.db, task({ dedupeKey: "k" }));
    const claimed = await claimed1();
    await enqueue(t.db, task({ dedupeKey: "k" }));

    expect(await requeue(t.db, claimed, { runAfter: 0, error: "boom" })).toBe("superseded");
    expect(await row(claimed.id)).toMatchObject({ status: "failed" });
    expect((await row(claimed.id))?.lastError).toContain("superseded");
  });
});

describe("findStale", () => {
  it("returns only running tasks not touched since the cutoff", async () => {
    await enqueue(t.db, task({ type: "old" }), 0);
    await claimNext(t.db, 100);
    await enqueue(t.db, task({ type: "fresh" }), 0);
    await claimNext(t.db, 900);
    await enqueue(t.db, task({ type: "queued" }), 0);

    expect((await findStale(t.db, 500)).map((r) => r.type)).toEqual(["old"]);
  });
});
