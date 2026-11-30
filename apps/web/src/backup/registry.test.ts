import { fileURLToPath } from "node:url";
import { getTableName, is } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";
import * as schema from "../db/schema";
import { EXPORTED, isExportableSetting, REGISTRY } from "./registry";
import { readSchemaVersion } from "./schema-version";

describe("table registry", () => {
  it("lists every table in the schema, so a new table cannot miss a backup", () => {
    const inSchema = (Object.values(schema) as unknown[])
      .filter((value) => is(value, SQLiteTable))
      .map((table) => getTableName(table as SQLiteTable))
      .sort();
    const registered = REGISTRY.map((spec) => spec.name).sort();
    expect(registered).toEqual(inSchema);
  });

  it("names each entry after its SQL table, once", () => {
    for (const spec of REGISTRY) expect(spec.name).toBe(getTableName(spec.table));
    expect(new Set(REGISTRY.map((s) => s.name)).size).toBe(REGISTRY.length);
  });

  it("says in which schema each table first exists, never later than the current one", () => {
    const folder = fileURLToPath(new URL("../../drizzle", import.meta.url));
    const current = readSchemaVersion(folder);
    for (const spec of REGISTRY) {
      expect(Number.isInteger(spec.since)).toBe(true);
      expect(spec.since).toBeGreaterThanOrEqual(1);
      expect(spec.since).toBeLessThanOrEqual(current);
    }
    // Migration 0001 is where the lookup tables came in.
    expect(REGISTRY.find((s) => s.name === "ref_regions")?.since).toBe(2);
    expect(REGISTRY.find((s) => s.name === "profile")?.since).toBe(1);
  });

  it("never exports the task queue, and says why", () => {
    const tasks = REGISTRY.find((spec) => spec.name === "tasks");
    expect(tasks).toMatchObject({ exported: false });
    expect(tasks?.reason).toBeTruthy();
    expect(EXPORTED.map((s) => s.name)).not.toContain("tasks");
  });

  it("exports only the user's own rows of the lookup tables", () => {
    for (const name of [
      "ref_categories",
      "ref_regions",
      "ref_qualification_levels",
      "ref_disciplines",
    ]) {
      const spec = REGISTRY.find((s) => s.name === name);
      expect(spec?.keep?.({ isCustom: true })).toBe(true);
      expect(spec?.keep?.({ isCustom: false })).toBe(false);
    }
  });

  it("puts every table after the ones it points at", () => {
    const order = REGISTRY.map((s) => s.name);
    const comesBefore = (a: string, b: string) => order.indexOf(a) < order.indexOf(b);
    expect(comesBefore("files", "profile")).toBe(true);
    expect(comesBefore("job_postings", "applications")).toBe(true);
    expect(comesBefore("applications", "stage_history")).toBe(true);
    expect(comesBefore("job_postings", "job_posting_history")).toBe(true);
  });
});

describe("isExportableSetting", () => {
  it("drops credentials and install-specific settings, by name pattern", () => {
    for (const key of [
      "ai_api_key",
      "byok_API-KEY",
      "extension_pairing_token",
      "passcode_hash",
      "some_new_secret",
      "login_password",
      "recovery_key_confirmed",
      "last_restore",
      "ai_byok_api_key",
      "ai_allow_cloud_pii",
      "embedding_paused",
    ]) {
      expect(isExportableSetting(key)).toBe(false);
    }
  });

  it("keeps ordinary settings", () => {
    for (const key of [
      "follow_up_thresholds",
      "theme",
      "ai_mode",
      "ai_overrides",
      "embedding_pin",
    ]) {
      expect(isExportableSetting(key)).toBe(true);
    }
  });
});
