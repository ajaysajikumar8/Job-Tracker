import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bootstrapDatabase } from "../db/bootstrap";
import { type Database, openDatabase } from "../db/client";
import { isRecoveryKeyConfirmed } from "../db/repositories/settings";
import { FIXTURE_KEY, fixturePath } from "./fixtures";
import { openBackup } from "./read";
import { pendingPath, restoreDir, stageRestore } from "./restore";
import { readSchemaVersion } from "./schema-version";

// A backup made by an earlier release must always restore (ADR 0008). The fixtures are committed
// backups, one per schema version, made by scripts/make-backup-fixtures.ts. Adding a migration makes
// the first test fail until its fixture exists, and every fixture is restored on every run.

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
const current = readSchemaVersion(migrationsFolder);
const versions = Array.from({ length: current }, (_, i) => i + 1);
const RUNNING_KEY = randomBytes(32).toString("hex");

describe("committed backup fixtures", () => {
  it("exist for every schema version, so a new migration needs its fixture", () => {
    const missing = versions.filter((v) => !existsSync(fixturePath(v)));
    expect(missing, `run: pnpm exec tsx scripts/make-backup-fixtures.ts`).toEqual([]);
  });

  it.each(versions)(
    "schema-%i.zip opens with the fixture key and says which version it is",
    (version) => {
      const opened = openBackup(readFileSync(fixturePath(version)), FIXTURE_KEY);
      expect(opened.manifest.schema_version).toBe(version);
      expect(opened.tables.profile).toHaveLength(1);
      expect(opened.files.size).toBe(1);
    },
  );

  it("do not contain anything that looks like a real person's data", () => {
    for (const version of versions) {
      const raw = readFileSync(fixturePath(version));
      expect(raw.includes(Buffer.from("FIXTURE-RESUME-MARKER"))).toBe(false); // encrypted, as any backup is
    }
    const opened = openBackup(readFileSync(fixturePath(current)), FIXTURE_KEY);
    const text = JSON.stringify(opened.tables);
    expect(text).toContain("Fixture");
    expect(text).not.toMatch(/@(gmail|yahoo|outlook)\./);
  });
});

describe.each(versions)("restoring the schema-%i fixture", (version) => {
  let dataDir: string;
  let target: Database;
  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "jat-fixture-restore-"));
    await bootstrapDatabase({ dataDir, key: RUNNING_KEY, migrationsFolder });
    target = await openDatabase({ path: join(dataDir, "app.db"), key: RUNNING_KEY, create: false });
  });
  afterEach(() => {
    target.client.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("brings everything across into the current schema", async () => {
    const name = `upload-${randomUUID()}.zip`;
    mkdirSync(restoreDir(dataDir), { recursive: true });
    writeFileSync(join(restoreDir(dataDir), name), readFileSync(fixturePath(version)));
    await stageRestore({
      db: target.db,
      dataDir,
      upload: name,
      backupKey: FIXTURE_KEY,
      runningKey: RUNNING_KEY,
      appVersion: "0.1.0",
      schemaVersion: current,
      migrationsFolder,
      scrubKey: async () => {},
    });
    expect(existsSync(pendingPath(dataDir))).toBe(true);

    target.client.close();
    const { notices } = await bootstrapDatabase({ dataDir, key: RUNNING_KEY, migrationsFolder });
    expect(notices).toEqual([]);
    target = await openDatabase({ path: join(dataDir, "app.db"), key: RUNNING_KEY, create: false });

    const rows = async (query: string) =>
      (await target.client.execute(query)).rows.map((r) => ({ ...r }));
    const count = async (table: string) =>
      Number((await rows(`select count(*) as n from ${table}`))[0]?.n);

    // The same invented tracker, whichever version made it.
    expect(await count("profile")).toBe(1);
    expect(await count("job_postings")).toBe(4);
    expect(await count("applications")).toBe(4);
    expect(await count("stage_history")).toBe(8);
    expect(await count("files")).toBe(1);
    expect((await rows("select content from files"))[0]?.content).toBeInstanceOf(ArrayBuffer);
    expect(
      Buffer.from((await rows("select content from files"))[0]?.content as ArrayBuffer).toString(),
    ).toContain("FIXTURE-RESUME-MARKER");
    expect(await rows("select manual_demographics as d from profile")).toEqual([
      { d: expect.stringContaining("1992-03-04") },
    ]);
    // A three-attempt re-apply chain, self-reference included.
    expect(await count("job_postings where reposted_from_job_id is not null")).toBe(2);
    expect((await rows("select key from settings where key = 'follow_up_thresholds'")).length).toBe(
      1,
    );
    expect(await count("reminder_dismissals")).toBe(1);
    // Focus skills came with schema 6.
    expect(await count("profile where focus_skills is not null")).toBe(version >= 6 ? 1 : 0);
    // The syllabus came with schema 7: a root, its topic, one log row and a job linked to the root.
    expect(await count("syllabus_nodes")).toBe(version >= 7 ? 2 : 0);
    expect(await count("revision_log")).toBe(version >= 7 ? 1 : 0);
    expect(
      await count(
        "job_postings where syllabus_root_id in (select id from syllabus_nodes where parent_id is null)",
      ),
    ).toBe(version >= 7 ? 1 : 0);
    // Vacancies by category came with schema 8.
    expect(await count("job_postings where vacancy_breakdown is not null")).toBe(
      version >= 8 ? 1 : 0,
    );
    // The lookup tables came with schema 2; seeding fills the seeded rows either way.
    expect(await count("ref_categories where is_custom = 1")).toBe(version >= 2 ? 1 : 0);
    expect(await count("ref_regions")).toBeGreaterThan(20);
    // Everything that came later is in place, empty where the old version had nothing to say.
    expect(await count("__drizzle_migrations")).toBe(current);
    expect(await count("applications where previous_eligibility_status is not null")).toBe(0);
    // This install confirms its own key; a backup never decides that.
    expect(await isRecoveryKeyConfirmed(target.db)).toBe(false);
  });
});
