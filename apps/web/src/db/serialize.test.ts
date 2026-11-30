import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "./client";
import { settings } from "./schema";
import { DbLockTimeoutError, serializeClient } from "./serialize";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let dir: string;
let database: Database;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jat-lock-"));
  database = await openDatabase({
    path: join(dir, "app.db"),
    key: randomBytes(32).toString("hex"),
    create: true,
  });
  await database.client.execute(
    "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)",
  );
});

afterEach(() => {
  database.client.close();
  rmSync(dir, { recursive: true, force: true });
});

const put = (tx: Pick<Database["db"], "insert">, key: string) =>
  tx.insert(settings).values({ key, value: key });

describe("overlapping writes in one process", () => {
  it("both transactions commit, and the event loop is never blocked", async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    const started = Date.now();

    await Promise.all(
      ["a", "b"].map((name) =>
        database.db.transaction(async (tx) => {
          await put(tx, name);
          await sleep(100); // real code awaits inside transactions
        }),
      ),
    );

    clearInterval(timer);
    expect(await database.db.select().from(settings)).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(ticks).toBeGreaterThan(10);
  });

  it("a plain write outside the transaction waits for it instead of failing", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const tx = database.db.transaction(async (t) => {
      await put(t, "in-tx");
      await gate;
    });
    await sleep(30);

    let stray = false;
    const write = put(database.db, "stray").then(() => {
      stray = true;
    });
    await sleep(100);
    expect(stray).toBe(false);

    open();
    await Promise.all([tx, write]);
    expect(stray).toBe(true);
    expect(await database.db.select().from(settings)).toHaveLength(2);
  });

  it("runs waiting operations in arrival order", async () => {
    const order: number[] = [];
    await Promise.all(
      [1, 2, 3].map((n) =>
        database.db.transaction(async (tx) => {
          await sleep(20 - n * 5);
          await put(tx, String(n));
          order.push(n);
        }),
      ),
    );
    expect(order).toEqual([1, 2, 3]);
  });

  it("releases the lock when a transaction rolls back", async () => {
    await expect(
      database.db.transaction(async (tx) => {
        await put(tx, "doomed");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    await put(database.db, "after");
    const rows = await database.db.select().from(settings);
    expect(rows.map((r) => r.key)).toEqual(["after"]);
  });

  it("keeps nested transactions (savepoints) working", async () => {
    await database.db.transaction(async (tx) => {
      await put(tx, "outer");
      await tx.transaction(async (inner) => {
        await put(inner, "inner");
      });
    });
    expect(await database.db.select().from(settings).where(eq(settings.key, "inner"))).toHaveLength(
      1,
    );
  });
});

describe("serializeClient", () => {
  const rawClient = () => createClient({ url: `file:${join(dir, "plain.db")}` });

  it("fails with a clear error, and recovers, when `db` is used inside a transaction", async () => {
    const client = serializeClient(rawClient(), 200);
    const tx = await client.transaction("write");
    const started = Date.now();

    await expect(client.execute("SELECT 1")).rejects.toBeInstanceOf(DbLockTimeoutError);
    await expect(client.execute("SELECT 1")).rejects.toThrow("use the `tx` argument");
    expect(Date.now() - started).toBeLessThan(2000);

    await tx.commit();
    expect((await client.execute("SELECT 1 AS one")).rows[0]?.one).toBe(1);
    client.close();
  });

  it("releases the lock when a transaction is closed without commit", async () => {
    const client = serializeClient(rawClient(), 200);
    const tx = await client.transaction("write");
    tx.close();
    expect((await client.execute("SELECT 1 AS one")).rows[0]?.one).toBe(1);
    client.close();
  });

  it("passes other properties through", () => {
    const client = serializeClient(rawClient(), 200);
    expect(client.closed).toBe(false);
    client.close();
    expect(client.closed).toBe(true);
  });
});
