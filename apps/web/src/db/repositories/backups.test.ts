import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tasks } from "../schema";
import { createTestDb } from "../testing";
import {
  BACKUP_EXPORT,
  BACKUP_RESTORE,
  getBackupTask,
  getRestoreTask,
  requestBackup,
  requestRestore,
} from "./backups";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

describe("backup export task", () => {
  it("is null until a backup is requested", async () => {
    expect(await getBackupTask(t.db)).toBeNull();
  });

  it("queues one task, however many times it is requested while one waits", async () => {
    expect(await requestBackup(t.db, 1000)).toBe(true);
    expect(await requestBackup(t.db, 2000)).toBe(false);
    expect(await t.db.select().from(tasks)).toHaveLength(1);
    expect(await getBackupTask(t.db)).toMatchObject({
      status: "queued",
      lastError: null,
      createdAt: expect.any(Number),
    });
  });

  it("allows a new request once the earlier task has ended, and reports the latest", async () => {
    await requestBackup(t.db, 1000);
    await t.db
      .update(tasks)
      .set({ status: "failed", lastError: "disk full", createdAt: 1000 })
      .where(eq(tasks.type, BACKUP_EXPORT));
    expect(await getBackupTask(t.db)).toMatchObject({ status: "failed", lastError: "disk full" });

    expect(await requestBackup(t.db, 5000)).toBe(true);
    await t.db.update(tasks).set({ createdAt: 2000 }).where(eq(tasks.status, "queued"));
    expect(await getBackupTask(t.db)).toMatchObject({ status: "queued" });
  });
});

describe("restore task", () => {
  const payload = {
    upload: "upload-00000000-0000-0000-0000-000000000000.zip",
    key: "k".repeat(64),
  };

  it("queues one restore, and refuses another while it is queued or running", async () => {
    expect(await getRestoreTask(t.db)).toBeNull();
    expect(await requestRestore(t.db, payload, 1000)).toBe("queued");
    expect(await requestRestore(t.db, payload, 2000)).toBe("busy");
    await t.db.update(tasks).set({ status: "running" }).where(eq(tasks.type, BACKUP_RESTORE));
    expect(await requestRestore(t.db, payload, 3000)).toBe("busy");
    expect((await t.db.select().from(tasks)).length).toBe(1);
  });

  it("allows a new restore once the earlier one has ended", async () => {
    await requestRestore(t.db, payload, 1000);
    await t.db
      .update(tasks)
      .set({ status: "failed", lastError: "wrong key", createdAt: 1000 })
      .where(eq(tasks.type, BACKUP_RESTORE));
    expect(await getRestoreTask(t.db)).toMatchObject({ status: "failed", lastError: "wrong key" });
    expect(await requestRestore(t.db, payload, 2000)).toBe("queued");
  });

  it("never reveals the payload, and does not mix with backup exports", async () => {
    await requestBackup(t.db, 500);
    await requestRestore(t.db, payload, 1000);
    expect(JSON.stringify(await getRestoreTask(t.db))).not.toContain("kkkk");
    expect(await getBackupTask(t.db)).toMatchObject({ status: "queued" });
    expect(await getRestoreTask(t.db)).toMatchObject({ status: "queued" });
  });
});
