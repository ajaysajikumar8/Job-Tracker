import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Database, DbKeyMismatchError, DbNotFoundError, openDatabase } from "./client";

const newKey = () => randomBytes(32).toString("hex");
const listing = (dir: string) => readdirSync(dir).sort();

let dir: string;
let path: string;
const open: Database[] = [];

async function openTracked(options: Parameters<typeof openDatabase>[0]) {
  const database = await openDatabase(options);
  open.push(database);
  return database;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jat-db-"));
  path = join(dir, "data", "app.db");
});

afterEach(() => {
  for (const { client } of open.splice(0)) client.close();
  Reflect.deleteProperty(globalThis, "__appDb");
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("openDatabase", () => {
  it("creates an encrypted database when create is true", async () => {
    await openTracked({ path, key: newKey(), create: true });
    expect(readFileSync(path).subarray(0, 15).toString("latin1")).not.toBe("SQLite format 3");
  });

  it("refuses a missing file without creating anything when create is false", async () => {
    await expect(openDatabase({ path, key: newKey(), create: false })).rejects.toBeInstanceOf(
      DbNotFoundError,
    );
    expect(readdirSync(dir)).toEqual([]);
  });

  it("rejects a wrong key with the documented message and leaves the files untouched", async () => {
    const key = newKey();
    const { client } = await openTracked({ path, key, create: true });
    await client.execute("CREATE TABLE t (id INTEGER PRIMARY KEY)");
    client.close();
    const before = listing(join(dir, "data"));

    const wrong = newKey();
    for (const create of [false, true]) {
      const attempt = openDatabase({ path, key: wrong, create });
      await expect(attempt).rejects.toBeInstanceOf(DbKeyMismatchError);
      await expect(attempt).rejects.toThrow("RECOVERY_KEY does not match this database");
      await attempt.catch((error: Error) => {
        expect(error.message).not.toContain(wrong);
        expect(error.message).not.toContain(key);
      });
    }
    expect(listing(join(dir, "data"))).toEqual(before);
  });

  it("reopens with the right key", async () => {
    const key = newKey();
    const first = await openTracked({ path, key, create: true });
    await first.client.execute("CREATE TABLE t (id INTEGER PRIMARY KEY)");
    first.client.close();
    const second = await openTracked({ path, key, create: false });
    const result = await second.client.execute("SELECT count(*) AS c FROM t");
    expect(result.rows[0]?.c).toBe(0);
  });

  it("uses WAL, and foreign keys and busy_timeout are set inside and outside a transaction", async () => {
    const { client } = await openTracked({ path, key: newKey(), create: true });
    const mode = await client.execute("PRAGMA journal_mode");
    expect(mode.rows[0]?.journal_mode).toBe("wal");

    const pragmas = async (run: (sql: string) => Promise<{ rows: unknown[] }>) => ({
      fk: (await run("PRAGMA foreign_keys")).rows[0],
      busy: (await run("PRAGMA busy_timeout")).rows[0],
    });
    const expected = { fk: { foreign_keys: 1 }, busy: { timeout: 5000 } };

    expect(await pragmas((sql) => client.execute(sql))).toMatchObject(expected);
    const tx = await client.transaction("write");
    try {
      expect(await pragmas((sql) => tx.execute(sql))).toMatchObject(expected);
    } finally {
      await tx.rollback();
    }
    expect(await pragmas((sql) => client.execute(sql))).toMatchObject(expected);
  });
});

describe("getDb", () => {
  it("returns one instance across module reloads (HMR)", async () => {
    const key = newKey();
    vi.stubEnv("DEMO_MODE", "");
    vi.stubEnv("RECOVERY_KEY", key);
    await openTracked({ path, key, create: true }).then(({ client }) => client.close());

    const first = await import("./client");
    const a = await first.getDb(path);
    open.push(a);
    vi.resetModules();
    const second = await import("./client");
    const b = await second.getDb(path);

    expect(second).not.toBe(first);
    expect(b).toBe(a);
  });

  it("opens the demo where there is no repo to find a data folder in", async () => {
    vi.stubEnv("DEMO_MODE", "1");
    vi.stubEnv("TURSO_DATABASE_URL", `file:${join(dir, "demo.db")}`);
    vi.spyOn(process, "cwd").mockReturnValue("/");
    const { getDb } = await import("./client");
    open.push(await getDb());
  });

  it("does not cache a failed open", async () => {
    vi.stubEnv("DEMO_MODE", "");
    vi.stubEnv("RECOVERY_KEY", newKey());
    const { getDb } = await import("./client");
    await expect(getDb(path)).rejects.toThrow("Database file not found");
    expect(Reflect.get(globalThis, "__appDb")).toBeUndefined();
  });
});
