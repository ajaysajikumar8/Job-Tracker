import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeBackupFile, writePreRestoreFile } from "./files";
import { serveBackup } from "./serve";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jat-serve-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const headers = (site?: string) => new Headers(site ? { "sec-fetch-site": site } : {});

describe("serveBackup", () => {
  it("streams a backup as a download, uncached", async () => {
    const file = await writeBackupFile(dir, new Uint8Array([9, 8, 7, 6]));
    const response = await serveBackup(dir, file.name, headers("same-origin"));

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    expect(response.headers.get("Content-Length")).toBe("4");
    expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="${file.name}"`);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([9, 8, 7, 6]);
  });

  it("also serves a pre-restore copy", async () => {
    const file = await writePreRestoreFile(dir, new Uint8Array([5]));
    expect((await serveBackup(dir, file.name, headers())).status).toBe(200);
  });

  it("allows a direct visit and a click on the same site, but not another site's page", async () => {
    const file = await writeBackupFile(dir, new Uint8Array([1]));
    expect((await serveBackup(dir, file.name, headers())).status).toBe(200);
    expect((await serveBackup(dir, file.name, headers("none"))).status).toBe(200);
    for (const site of ["cross-site", "same-site"]) {
      expect((await serveBackup(dir, file.name, headers(site))).status).toBe(403);
    }
  });

  it("answers 404 for a missing backup, and for any name that is not one of ours", async () => {
    expect((await serveBackup(dir, "backup-20261129T100000000Z.zip", headers())).status).toBe(404);
    for (const name of ["../../etc/passwd", "app.db", "backup.zip", "..%2Fapp.db", ""]) {
      expect((await serveBackup(dir, name, headers())).status).toBe(404);
    }
  });
});
