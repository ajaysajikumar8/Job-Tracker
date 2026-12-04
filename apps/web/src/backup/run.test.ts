import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createJob } from "../db/repositories/jobs";
import { createTestDb } from "../db/testing";
import { jobInputSchema } from "../db/validation";
import { backupsDir } from "./files";
import { openBackup } from "./read";
import { runBackupExport } from "./run";
import { CURRENT_SCHEMA_VERSION } from "./testing";

const KEY = "c".repeat(64);
let t: Awaited<ReturnType<typeof createTestDb>>;
let dataDir: string;
beforeEach(async () => {
  t = await createTestDb();
  dataDir = mkdtempSync(join(tmpdir(), "jat-run-"));
});
afterEach(() => {
  t.cleanup();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("runBackupExport", () => {
  it("writes a backup file that opens with the key and holds the data", async () => {
    await createJob(
      t.db,
      jobInputSchema.parse({ sector_type: "PRIVATE", organization: "Acme", title: "Dev" }),
    );
    const now = new Date("2026-11-29T10:00:00.000Z");
    const file = await runBackupExport({
      db: t.db,
      key: KEY,
      dataDir,
      appVersion: "0.1.0",
      schemaVersion: CURRENT_SCHEMA_VERSION,
      now,
    });

    expect(file.name).toBe("backup-20261129T100000000Z.zip");
    const opened = openBackup(readFileSync(join(backupsDir(dataDir), file.name)), KEY);
    expect(opened.manifest).toMatchObject({
      app_version: "0.1.0",
      schema_version: CURRENT_SCHEMA_VERSION,
      created_at: now.toISOString(),
    });
    expect(opened.tables.job_postings).toHaveLength(1);
  });

  it("writes nothing when the key is not a valid recovery key", async () => {
    await expect(
      runBackupExport({
        db: t.db,
        key: "short",
        dataDir,
        appVersion: "0.1.0",
        schemaVersion: CURRENT_SCHEMA_VERSION,
      }),
    ).rejects.toThrow(RangeError);
    expect(() => readFileSync(backupsDir(dataDir))).toThrow();
  });
});
