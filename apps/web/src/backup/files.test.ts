import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BACKUP_NAME,
  backupFileName,
  backupsDir,
  backupTime,
  listBackups,
  listPreRestore,
  PRE_RESTORE_NAME,
  preRestoreFileName,
  prunePreRestore,
  writeBackupFile,
  writePreRestoreFile,
} from "./files";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jat-backups-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const at = (iso: string) => new Date(iso);

describe("backup names", () => {
  it("encode the UTC time down to the millisecond, and read back", () => {
    const name = backupFileName(at("2026-11-29T10:05:09.042Z"));
    expect(name).toBe("backup-20261129T100509042Z.zip");
    expect(backupTime(name)).toBe(Date.parse("2026-11-29T10:05:09.042Z"));
  });

  it("accept only names this app writes", () => {
    for (const bad of [
      "backup.zip",
      "../backup-20261129T100509042Z.zip",
      "backup-20261129T100509042Z.zip.tmp",
      ".backup-20261129T100509042Z.zip.tmp",
      "backup-20261129T100509042Z.zip/../../etc",
    ]) {
      expect(BACKUP_NAME.test(bad)).toBe(false);
      expect(backupTime(bad)).toBeUndefined();
    }
  });
});

describe("writeBackupFile", () => {
  it("writes the bytes under the dated name and leaves no temporary file", async () => {
    const file = await writeBackupFile(
      dir,
      new Uint8Array([1, 2, 3]),
      at("2026-11-29T10:00:00.000Z"),
    );
    expect(file).toEqual({
      name: "backup-20261129T100000000Z.zip",
      size: 3,
      createdAt: Date.parse("2026-11-29T10:00:00.000Z"),
    });
    expect(readdirSync(backupsDir(dir))).toEqual([file.name]);
    expect([...readFileSync(join(backupsDir(dir), file.name))]).toEqual([1, 2, 3]);
  });

  it("refuses to overwrite a backup made in the same millisecond", async () => {
    const now = at("2026-11-29T10:00:00.000Z");
    await writeBackupFile(dir, new Uint8Array([1]), now);
    await writeBackupFile(dir, new Uint8Array([2]), now);
    expect([...readFileSync(join(backupsDir(dir), backupFileName(now)))]).toEqual([2]);
  });
});

describe("listBackups", () => {
  it("is empty when the folder does not exist yet", async () => {
    expect(await listBackups(dir)).toEqual([]);
  });

  it("lists finished backups newest first, and ignores everything else", async () => {
    await writeBackupFile(dir, new Uint8Array(10), at("2026-11-01T00:00:00.000Z"));
    await writeBackupFile(dir, new Uint8Array(20), at("2026-11-20T00:00:00.000Z"));
    const folder = backupsDir(dir);
    writeFileSync(join(folder, ".backup-20261129T000000000Z.zip.tmp"), "half");
    writeFileSync(join(folder, "notes.txt"), "mine");
    writeFileSync(join(folder, "pre-migrate-20261128T124633129Z.db"), "db");
    mkdirSync(join(folder, "subfolder"));

    const list = await listBackups(dir);
    expect(list.map((f) => [f.name, f.size])).toEqual([
      ["backup-20261120T000000000Z.zip", 20],
      ["backup-20261101T000000000Z.zip", 10],
    ]);
  });
});

describe("pre-restore copies", () => {
  it("have their own name and never appear among the backups", async () => {
    const name = preRestoreFileName(at("2026-11-29T10:00:00.000Z"));
    expect(name).toBe("pre-restore-20261129T100000000Z.zip");
    expect(PRE_RESTORE_NAME.test(name)).toBe(true);
    expect(BACKUP_NAME.test(name)).toBe(false);
    expect(backupTime(name)).toBe(Date.parse("2026-11-29T10:00:00.000Z"));

    await writePreRestoreFile(dir, new Uint8Array(5), at("2026-11-29T10:00:00.000Z"));
    await writeBackupFile(dir, new Uint8Array(7), at("2026-11-29T11:00:00.000Z"));
    expect((await listBackups(dir)).map((f) => f.size)).toEqual([7]);
    expect((await listPreRestore(dir)).map((f) => f.size)).toEqual([5]);
  });

  it("keeps the newest three and never deletes a manual backup", async () => {
    for (const day of ["01", "02", "03", "04", "05"]) {
      await writePreRestoreFile(dir, new Uint8Array(1), at(`2026-11-${day}T00:00:00.000Z`));
    }
    await writeBackupFile(dir, new Uint8Array(1), at("2026-10-01T00:00:00.000Z"));

    const removed = await prunePreRestore(dir);
    expect(removed.sort()).toEqual([
      "pre-restore-20261101T000000000Z.zip",
      "pre-restore-20261102T000000000Z.zip",
    ]);
    expect((await listPreRestore(dir)).map((f) => f.name)).toEqual([
      "pre-restore-20261105T000000000Z.zip",
      "pre-restore-20261104T000000000Z.zip",
      "pre-restore-20261103T000000000Z.zip",
    ]);
    expect(await listBackups(dir)).toHaveLength(1);
    expect(await prunePreRestore(dir)).toEqual([]);
  });
});
