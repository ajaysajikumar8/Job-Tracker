import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HEARTBEAT_STALE_MS, isHeartbeatFresh, otherWorker, touchHeartbeat } from "./heartbeat";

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

describe("another worker", () => {
  const beat = (pid: string) => writeFileSync(path, pid);

  it("is found when its pid is alive and its beat is fresh", async () => {
    beat("4242");
    expect(await otherWorker(path, Date.now(), () => true)).toBe(4242);
  });

  it("is not found when there is no file, the beat is stale, the pid is dead or it is our own", async () => {
    expect(await otherWorker(path, Date.now(), () => true)).toBeNull();
    beat("4242");
    expect(await otherWorker(path, Date.now() + HEARTBEAT_STALE_MS + 1000, () => true)).toBeNull();
    expect(await otherWorker(path, Date.now(), () => false)).toBeNull();
    beat(String(process.pid));
    expect(await otherWorker(path, Date.now(), () => true)).toBeNull();
  });

  it("lets through a beat written before pids were kept, which cannot be told apart", async () => {
    beat("");
    expect(await otherWorker(path, Date.now(), () => true)).toBeNull();
  });

  it("a worker's own touch names a live process, which is how a second one finds it", async () => {
    await touchHeartbeat(path);
    expect(await otherWorker(path)).toBeNull();
    const elsewhere = process.pid + 1;
    beat(String(elsewhere));
    expect(await otherWorker(path, Date.now(), (pid) => pid === elsewhere)).toBe(elsewhere);
  });
});
