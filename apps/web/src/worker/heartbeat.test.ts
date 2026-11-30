import { mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HEARTBEAT_STALE_MS, isHeartbeatFresh, touchHeartbeat } from "./heartbeat";

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jat-beat-"));
  path = join(dir, "worker.heartbeat");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("heartbeat file", () => {
  it("is stale when the worker never wrote it", async () => {
    expect(await isHeartbeatFresh(path)).toBe(false);
  });

  it("is fresh after a touch and stale once it is older than the limit", async () => {
    await touchHeartbeat(path);
    const now = Date.now();
    expect(await isHeartbeatFresh(path, now)).toBe(true);
    expect(await isHeartbeatFresh(path, now + HEARTBEAT_STALE_MS + 1000)).toBe(false);
  });

  it("a second touch refreshes an old file", async () => {
    await touchHeartbeat(path);
    const old = new Date(Date.now() - 5 * HEARTBEAT_STALE_MS);
    utimesSync(path, old, old);
    expect(await isHeartbeatFresh(path)).toBe(false);

    await touchHeartbeat(path);
    expect(await isHeartbeatFresh(path)).toBe(true);
  });
});
