import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pendingPath, restoreDir } from "./restore";
import { restoreState } from "./restore-state";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jat-state-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const task = (status: string, extra: object = {}) => ({
  status,
  lastError: null,
  createdAt: 1000,
  ...extra,
});

describe("restoreState", () => {
  it("is idle when nothing was ever started", () => {
    expect(restoreState(null, dir)).toEqual({
      running: false,
      pending: false,
      stalled: false,
      failure: null,
    });
  });

  it("is running while queued or running, and stalled once it has waited too long", () => {
    expect(restoreState(task("queued"), dir, 2000)).toMatchObject({
      running: true,
      stalled: false,
    });
    expect(restoreState(task("running"), dir, 2000).running).toBe(true);
    expect(restoreState(task("queued"), dir, 1000 + 20_001).stalled).toBe(true);
  });

  it("reports why a restore failed, and nothing for one that finished", () => {
    expect(restoreState(task("failed", { lastError: "wrong key" }), dir).failure).toBe("wrong key");
    expect(restoreState(task("failed"), dir).failure).toBe("Unknown error.");
    expect(restoreState(task("done"), dir)).toMatchObject({ running: false, failure: null });
  });

  it("is pending while a staged restore waits for a restart", () => {
    mkdirSync(restoreDir(dir), { recursive: true });
    writeFileSync(pendingPath(dir), "{}");
    expect(restoreState(task("done"), dir).pending).toBe(true);
  });
});
