import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isExportableSetting } from "../../backup/registry";
import { createTestDb } from "../testing";
import {
  CLIP_TOKEN_HASH,
  createClipToken,
  getClipTokenCreatedAt,
  getSetting,
  revokeClipToken,
  verifyClipToken,
} from "./settings";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

describe("the clipper's pairing token", () => {
  it("verifies, and only its hash is stored", async () => {
    const token = await createClipToken(t.db, 5_000);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await verifyClipToken(t.db, token)).toBe(true);
    expect(JSON.stringify(await getSetting(t.db, CLIP_TOKEN_HASH))).not.toContain(token);
    expect(await getClipTokenCreatedAt(t.db)).toBe(5_000);
  });

  it("refuses everything before pairing, a wrong token and an empty one", async () => {
    expect(await verifyClipToken(t.db, "anything")).toBe(false);
    await createClipToken(t.db);
    expect(await verifyClipToken(t.db, "anything")).toBe(false);
    expect(await verifyClipToken(t.db, "")).toBe(false);
  });

  it("stops accepting the old token as soon as it is replaced or revoked", async () => {
    const first = await createClipToken(t.db);
    const second = await createClipToken(t.db);
    expect(await verifyClipToken(t.db, first)).toBe(false);
    expect(await verifyClipToken(t.db, second)).toBe(true);
    await revokeClipToken(t.db);
    expect(await verifyClipToken(t.db, second)).toBe(false);
    expect(await getClipTokenCreatedAt(t.db)).toBeNull();
  });

  it("never goes into a backup", () => {
    expect(isExportableSetting(CLIP_TOKEN_HASH)).toBe(false);
  });
});
