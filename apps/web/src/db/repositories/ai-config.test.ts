import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBackup } from "../../backup/export";
import { openBackup } from "../../backup/read";
import { CURRENT_SCHEMA_VERSION } from "../../backup/testing";
import { createTestDb } from "../testing";
import {
  AI_ALLOW_CLOUD_PII,
  AI_BYOK_API_KEY,
  AI_OVERRIDES,
  aiResultsVisible,
  describeAiConfig,
  getAiConfig,
  resetAiField,
  saveAiOverrides,
  saveByokApiKey,
  setAllowCloudPii,
} from "./ai-config";
import { getSetting, setSetting } from "./settings";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

describe("getAiConfig", () => {
  it("is off with built-in defaults when nothing is set", async () => {
    expect(await getAiConfig(t.db)).toEqual({
      mode: "none",
      ollamaBaseUrl: "http://localhost:11434/v1",
      embeddingModel: "nomic-embed-text",
      extractionModel: "qwen2.5:3b",
      byokBaseUrl: undefined,
      byokModel: undefined,
      byokApiKey: undefined,
      textProvider: "byok",
      allowCloudPii: false,
    });
  });

  it("applies each saved override on its own, and the key too", async () => {
    await saveAiOverrides(t.db, { mode: "ollama", embedding_model: "my-embed" });
    await saveByokApiKey(t.db, "  sk-DB-KEY  ");
    expect(await getAiConfig(t.db)).toMatchObject({
      mode: "ollama",
      embeddingModel: "my-embed",
      ollamaBaseUrl: "http://localhost:11434/v1", // not overridden
      byokApiKey: "sk-DB-KEY",
    });
  });

  it("adds a later override to the earlier ones", async () => {
    await saveAiOverrides(t.db, { mode: "ollama" });
    await saveAiOverrides(t.db, { extraction_model: "tiny" });
    expect(await getAiConfig(t.db)).toMatchObject({ mode: "ollama", extractionModel: "tiny" });
  });

  it("ignores stored overrides that are not usable, rather than failing", async () => {
    await setSetting(t.db, AI_OVERRIDES, { mode: "telepathy" });
    expect((await getAiConfig(t.db)).mode).toBe("none");
    await setSetting(t.db, AI_OVERRIDES, "nonsense");
    expect((await getAiConfig(t.db)).mode).toBe("none");
    await setSetting(t.db, AI_BYOK_API_KEY, 42);
    expect((await getAiConfig(t.db)).byokApiKey).toBeUndefined();
  });

  it("keeps the usable fields when another is bad or unknown, and a later save does not wipe them", async () => {
    await setSetting(t.db, AI_OVERRIDES, {
      mode: "ollama",
      extraction_model: "tiny",
      embedding_model: "",
      text_provider: "telepathy",
      from_a_newer_version: true,
    });
    expect(await getAiConfig(t.db)).toMatchObject({
      mode: "ollama",
      extractionModel: "tiny",
      embeddingModel: "nomic-embed-text",
      textProvider: "byok",
    });
    await saveAiOverrides(t.db, { byok_model: "m" });
    expect(await getSetting(t.db, AI_OVERRIDES)).toEqual({
      mode: "ollama",
      extraction_model: "tiny",
      byok_model: "m",
    });
  });

  it("takes consent from Settings, and not a value that names no server", async () => {
    expect((await getAiConfig(t.db)).allowCloudPii).toBe(false);
    await setAllowCloudPii(t.db, true);
    expect((await getAiConfig(t.db)).allowCloudPii).toBe(true);
    await setAllowCloudPii(t.db, false);
    expect((await getAiConfig(t.db)).allowCloudPii).toBe(false);
    for (const stored of ["yes", true]) {
      await setSetting(t.db, AI_ALLOW_CLOUD_PII, stored);
      expect((await getAiConfig(t.db)).allowCloudPii).toBe(false);
    }
  });
});

describe("an address saved before Settings was stricter", () => {
  it("is read as it was, so the other settings are not lost with it", async () => {
    await setSetting(t.db, AI_OVERRIDES, { mode: "ollama", ollama_base_url: "ftp://old.example" });
    await saveAiOverrides(t.db, { extraction_model: "tiny" });
    expect(await getAiConfig(t.db)).toMatchObject({
      mode: "ollama",
      ollamaBaseUrl: "ftp://old.example",
      extractionModel: "tiny",
    });
  });
});

describe("a changed address", () => {
  const consent = async () => (await getAiConfig(t.db)).allowCloudPii;
  const savedKey = async () => (await getAiConfig(t.db)).byokApiKey;
  const provider = async () => {
    await saveAiOverrides(t.db, { mode: "byok", byok_base_url: "https://first.example/v1" });
    await saveByokApiKey(t.db, "sk-FIRST");
    await setAllowCloudPii(t.db, true);
  };

  it("drops consent and the key when the provider moves to another server", async () => {
    await provider();
    await saveAiOverrides(t.db, { byok_base_url: "https://second.example/v1" });
    expect([await consent(), await savedKey()]).toEqual([false, undefined]);
    // and going back does not bring consent back
    await saveAiOverrides(t.db, { byok_base_url: "https://first.example/v1" });
    expect(await consent()).toBe(false);
  });

  it("drops both when the provider address is reset", async () => {
    await provider();
    await resetAiField(t.db, "byok_base_url");
    expect([await consent(), await savedKey()]).toEqual([false, undefined]);
  });

  it("keeps both for a change of path or of another field", async () => {
    await provider();
    await saveAiOverrides(t.db, { byok_base_url: "https://first.example/v1/", byok_model: "m" });
    await resetAiField(t.db, "byok_model");
    expect([await consent(), await savedKey()]).toEqual([true, "sk-FIRST"]);
  });

  it("keeps a key saved before there was any address, but asks for consent again", async () => {
    await saveByokApiKey(t.db, "sk-EARLY");
    await setAllowCloudPii(t.db, true);
    await saveAiOverrides(t.db, { byok_base_url: "https://first.example/v1" });
    expect([await consent(), await savedKey()]).toEqual([false, "sk-EARLY"]);
  });

  it("drops consent, not the key, when Ollama moves to another computer", async () => {
    await provider();
    await saveAiOverrides(t.db, { ollama_base_url: "http://192.168.1.20:11434/v1" });
    expect([await consent(), await savedKey()]).toEqual([false, "sk-FIRST"]);
    await setAllowCloudPii(t.db, true);
    await saveAiOverrides(t.db, { ollama_base_url: "http://192.168.1.21:11434/v1" });
    expect(await consent()).toBe(false);
  });

  it("keeps consent when Ollama moves back to this computer", async () => {
    await saveAiOverrides(t.db, { ollama_base_url: "http://192.168.1.20:11434/v1" });
    await setAllowCloudPii(t.db, true);
    await resetAiField(t.db, "ollama_base_url");
    expect(await consent()).toBe(true);
  });

  it("does not count consent for a server that arrived some other way", async () => {
    await provider();
    await setSetting(t.db, AI_OVERRIDES, { byok_base_url: "https://second.example/v1" });
    expect(await consent()).toBe(false);
  });
});

describe("saving", () => {
  it("rejects values that are not valid, saving nothing", async () => {
    await expect(saveAiOverrides(t.db, { mode: "nope" as never })).rejects.toThrow();
    await expect(saveAiOverrides(t.db, { byok_base_url: "not a url" })).rejects.toThrow();
    await expect(saveAiOverrides(t.db, { embedding_model: "   " })).rejects.toThrow();
    await expect(saveByokApiKey(t.db, "   ")).rejects.toThrow("The API key is empty.");
    expect(await getAiConfig(t.db)).toMatchObject({ mode: "none", byokApiKey: undefined });
  });
});

describe("resetAiField", () => {
  it("restores the built-in default, and only for that field", async () => {
    await saveAiOverrides(t.db, { mode: "ollama", embedding_model: "my-embed" });
    await resetAiField(t.db, "mode");
    expect(await getAiConfig(t.db)).toMatchObject({ mode: "none", embeddingModel: "my-embed" });
  });

  it("removes a saved API key", async () => {
    await saveByokApiKey(t.db, "sk-DB-KEY");
    await resetAiField(t.db, "byok_api_key");
    expect((await getAiConfig(t.db)).byokApiKey).toBeUndefined();
    await resetAiField(t.db, "byok_api_key"); // nothing to remove is fine
  });

  it("reads which provider reads text first: provider by default, then Settings", async () => {
    expect((await getAiConfig(t.db)).textProvider).toBe("byok");
    await saveAiOverrides(t.db, { text_provider: "ollama" });
    expect((await getAiConfig(t.db)).textProvider).toBe("ollama");
    const view = await describeAiConfig(t.db);
    expect(view.fields.text_provider).toEqual({ value: "ollama", source: "overridden" });
    await resetAiField(t.db, "text_provider");
    expect((await describeAiConfig(t.db)).fields.text_provider).toEqual({
      value: "byok",
      source: "default",
    });
  });

  it("rejects an unknown choice, in Settings and in a stored value", async () => {
    await expect(saveAiOverrides(t.db, { text_provider: "telepathy" as "byok" })).rejects.toThrow();
    await setSetting(t.db, AI_OVERRIDES, { text_provider: "telepathy" });
    expect((await getAiConfig(t.db)).textProvider).toBe("byok"); // unusable overrides are ignored
  });

  it("is harmless when nothing was overridden", async () => {
    await resetAiField(t.db, "mode");
    expect((await getAiConfig(t.db)).mode).toBe("none");
  });
});

describe("describeAiConfig", () => {
  it("says where each value came from", async () => {
    await saveAiOverrides(t.db, { mode: "ollama" });
    const view = await describeAiConfig(t.db);
    expect(view.fields.mode).toEqual({ value: "ollama", source: "overridden" });
    expect(view.fields.embedding_model).toEqual({ value: "nomic-embed-text", source: "default" });
    expect(view.fields.byok_model).toEqual({ value: undefined, source: "default" });
  });

  it("reports an unset key and an overridden key", async () => {
    expect((await describeAiConfig(t.db)).byokApiKey).toEqual({ set: false, source: "default" });
    await saveByokApiKey(t.db, "sk-DB-KEY");
    expect((await describeAiConfig(t.db)).byokApiKey).toEqual({ set: true, source: "overridden" });
  });

  it("never contains the API key", async () => {
    await saveByokApiKey(t.db, "sk-DB-SECRET-456");
    expect(JSON.stringify(await describeAiConfig(t.db))).not.toContain("sk-DB-SECRET-456");
  });
});

describe("backups", () => {
  it("carry the overrides but never the saved key or the consent", async () => {
    const key = randomBytes(32).toString("hex");
    await saveAiOverrides(t.db, { mode: "byok", byok_model: "gpt-x" });
    await saveByokApiKey(t.db, "sk-DB-SECRET-456");
    await setAllowCloudPii(t.db, true);
    const { bytes } = await createBackup({
      db: t.db,
      key,
      appVersion: "0.1.0",
      schemaVersion: CURRENT_SCHEMA_VERSION,
      now: new Date(),
    });
    const saved = openBackup(bytes, key).tables.settings ?? [];
    expect(saved.map((row) => (row as { key: string }).key)).toEqual([AI_OVERRIDES]);
    expect(JSON.stringify(saved)).not.toContain("sk-DB-SECRET-456");
  });
});

describe("aiResultsVisible", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is off while AI is off, on with AI on", async () => {
    expect(await aiResultsVisible(t.db)).toBe(false);
    await saveAiOverrides(t.db, { mode: "ollama" });
    expect(await aiResultsVisible(t.db)).toBe(true);
  });

  it("is on in the demo even with AI off, so stored results show", async () => {
    vi.stubEnv("DEMO_MODE", "1");
    expect(await aiResultsVisible(t.db)).toBe(true);
  });
});
