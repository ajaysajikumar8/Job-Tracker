import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_BACKLOG, DEMO_JOBS } from "./demo-data";
import { makeDemoDb } from "./make-demo-db";

let dir: string;
let path: string;
let summary: Awaited<ReturnType<typeof makeDemoDb>>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "jat-demo-db-"));
  path = join(dir, "nested", "demo.db");
  summary = await makeDemoDb({ out: path, today: new Date("2026-11-30T09:00:00.000Z") });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("makeDemoDb", () => {
  it("writes one plain SQLite file holding the whole demo tracker", () => {
    expect(summary.rows).toEqual({
      profile: 1,
      job_postings: DEMO_JOBS.length,
      applications: DEMO_JOBS.length,
      stage_history: expect.any(Number),
      backlog_items: DEMO_BACKLOG.length,
    });
    expect(readdirSync(join(dir, "nested"))).toEqual(["demo.db"]);
  });

  it("can be opened with no key, and leaves no background work queued", async () => {
    const client = createClient({ url: `file:${path}` });
    try {
      const tasks = await client.execute("SELECT count(*) FROM tasks");
      expect(Number(tasks.rows[0]?.[0])).toBe(0);
      const regions = await client.execute("SELECT count(*) FROM ref_regions");
      expect(Number(regions.rows[0]?.[0])).toBeGreaterThan(20);
    } finally {
      client.close();
    }
  });

  it("holds no personal data of the author", async () => {
    const client = createClient({ url: `file:${path}` });
    try {
      const settings = await client.execute("SELECT key FROM settings");
      // None at all: no confirmed key, saved credential or preference of a real install.
      expect(settings.rows.map((r) => String(r[0]))).toEqual([]);
      const files = await client.execute("SELECT count(*) FROM files");
      expect(Number(files.rows[0]?.[0])).toBe(0);
    } finally {
      client.close();
    }
  });

  it("refuses to replace an existing file unless forced", async () => {
    writeFileSync(join(dir, "keep.db"), "not a database");
    await expect(makeDemoDb({ out: join(dir, "keep.db") })).rejects.toThrow(/already exists/);
    expect(existsSync(join(dir, "keep.db"))).toBe(true);
    await expect(makeDemoDb({ out: join(dir, "keep.db"), force: true })).resolves.toBeDefined();
  });
});
