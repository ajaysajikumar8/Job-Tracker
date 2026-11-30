import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBackup } from "../../backup/export";
import { openBackup } from "../../backup/read";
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
import { setSetting } from "./settings";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const ENV_KEY = "sk-ENV-SECRET-123";
const env = {
  AI_MODE: "byok",
  OLLAMA_BASE_URL: "http://ollama.test/v1",
  EMBEDDING_MODEL: "env-embed",
  BYOK_BASE_URL: "https://byok.test/v1",
  BYOK_API_KEY: ENV_KEY,
  BYOK_MODEL: "env-model",
};

describe("getAiConfig", () => {
  it("is off with built-in defaults when nothing is set", async () => {
    expect(await getAiConfig(t.db, {})).toEqual({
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

  it("reads the environment, treating empty values as unset", async () => {
    const config = await getAiConfig(t.db, { ...env, EXTRACTION_MODEL: "", BYOK_MODEL: "" });
    expect(config).toMatchObject({
      mode: "byok",
      ollamaBaseUrl: "http://ollama.test/v1",
      embeddingModel: "env-embed",
      extractionModel: "qwen2.5:3b",
      byokBaseUrl: "https://byok.test/v1",
      byokApiKey: ENV_KEY,
      byokModel: undefined,
    });
  });

  it("lets an override beat the environment, field by field", async () => {
    await saveAiOverrides(t.db, { mode: "ollama", embedding_model: "my-embed" });
    await saveByokApiKey(t.db, "  sk-DB-KEY  ");
    const config = await getAiConfig(t.db, env);
    expect(config).toMatchObject({
      mode: "ollama",
      embeddingModel: "my-embed",
      ollamaBaseUrl: "http://ollama.test/v1", // not overridden
      byokBaseUrl: "https://byok.test/v1",
      byokApiKey: "sk-DB-KEY",
    });
  });

  it("adds a later override to the earlier ones", async () => {
    await saveAiOverrides(t.db, { mode: "ollama" });
    await saveAiOverrides(t.db, { extraction_model: "tiny" });
    expect(await getAiConfig(t.db, {})).toMatchObject({ mode: "ollama", extractionModel: "tiny" });
  });

  it("ignores stored overrides that are not usable, rather than failing", async () => {
    await setSetting(t.db, AI_OVERRIDES, { mode: "telepathy" });
    expect((await getAiConfig(t.db, env)).mode).toBe("byok");
    await setSetting(t.db, AI_OVERRIDES, "nonsense");
    expect((await getAiConfig(t.db, env)).mode).toBe("byok");
    await setSetting(t.db, AI_BYOK_API_KEY, 42);
    expect((await getAiConfig(t.db, env)).byokApiKey).toBe(ENV_KEY);
  });

  it("takes consent from Settings only, never the environment", async () => {
    expect((await getAiConfig(t.db, { ...env, AI_ALLOW_CLOUD_PII: "1" })).allowCloudPii).toBe(
      false,
    );
    await setAllowCloudPii(t.db, true);
    expect((await getAiConfig(t.db, {})).allowCloudPii).toBe(true);
    await setAllowCloudPii(t.db, false);
    expect((await getAiConfig(t.db, {})).allowCloudPii).toBe(false);
    await setSetting(t.db, AI_ALLOW_CLOUD_PII, "yes");
    expect((await getAiConfig(t.db, {})).allowCloudPii).toBe(false); // only a real true counts
  });
});

describe("saving", () => {
  it("rejects values that are not valid, saving nothing", async () => {
    await expect(saveAiOverrides(t.db, { mode: "nope" as never })).rejects.toThrow();
    await expect(saveAiOverrides(t.db, { byok_base_url: "not a url" })).rejects.toThrow();
    await expect(saveAiOverrides(t.db, { embedding_model: "   " })).rejects.toThrow();
    await expect(saveByokApiKey(t.db, "   ")).rejects.toThrow("The API key is empty.");
    expect(await getAiConfig(t.db, {})).toMatchObject({ mode: "none", byokApiKey: undefined });
  });
});

describe("resetAiField", () => {
  it("restores the environment value, and only for that field", async () => {
    await saveAiOverrides(t.db, { mode: "none", embedding_model: "my-embed" });
    await resetAiField(t.db, "mode");
    expect(await getAiConfig(t.db, env)).toMatchObject({
      mode: "byok",
      embeddingModel: "my-embed",
    });
  });

  it("falls back to the built-in default when the environment sets nothing", async () => {
    await saveAiOverrides(t.db, { embedding_model: "my-embed" });
    await resetAiField(t.db, "embedding_model");
    expect((await getAiConfig(t.db, {})).embeddingModel).toBe("nomic-embed-text");
  });

  it("removes a saved API key so the environment's applies again", async () => {
    await saveByokApiKey(t.db, "sk-DB-KEY");
    await resetAiField(t.db, "byok_api_key");
    expect((await getAiConfig(t.db, env)).byokApiKey).toBe(ENV_KEY);
    await resetAiField(t.db, "byok_api_key"); // nothing to remove is fine
  });

  it("reads which provider reads text first: provider by default, environment, then Settings", async () => {
    expect((await getAiConfig(t.db, {})).textProvider).toBe("byok");
    expect((await getAiConfig(t.db, { TEXT_PROVIDER: "ollama" })).textProvider).toBe("ollama");
    expect((await getAiConfig(t.db, { TEXT_PROVIDER: "" })).textProvider).toBe("byok");
    await saveAiOverrides(t.db, { text_provider: "ollama" });
    expect((await getAiConfig(t.db, { TEXT_PROVIDER: "byok" })).textProvider).toBe("ollama");
    const view = await describeAiConfig(t.db, { TEXT_PROVIDER: "byok" });
    expect(view.fields.text_provider).toEqual({ value: "ollama", source: "overridden" });
    await resetAiField(t.db, "text_provider");
    expect((await describeAiConfig(t.db, {})).fields.text_provider).toEqual({
      value: "byok",
      source: "default",
    });
  });

  it("rejects an unknown choice, in Settings and in a stored value", async () => {
    await expect(saveAiOverrides(t.db, { text_provider: "telepathy" as "byok" })).rejects.toThrow();
    await setSetting(t.db, AI_OVERRIDES, { text_provider: "telepathy" });
    expect((await getAiConfig(t.db, {})).textProvider).toBe("byok"); // unusable overrides are ignored
  });

  it("is harmless when nothing was overridden", async () => {
    await resetAiField(t.db, "mode");
    expect((await getAiConfig(t.db, env)).mode).toBe("byok");
  });
});

describe("describeAiConfig", () => {
  it("says where each value came from", async () => {
    await saveAiOverrides(t.db, { mode: "ollama" });
    const view = await describeAiConfig(t.db, env);
    expect(view.fields.mode).toEqual({ value: "ollama", source: "overridden" });
    expect(view.fields.embedding_model).toEqual({ value: "env-embed", source: "environment" });
    expect(view.fields.extraction_model).toEqual({ value: "qwen2.5:3b", source: "default" });
    expect(view.fields.byok_model).toEqual({ value: "env-model", source: "environment" });
    expect(view.byokApiKey).toEqual({ set: true, source: "environment" });
  });

  it("reports an unset key and an overridden key", async () => {
    expect((await describeAiConfig(t.db, {})).byokApiKey).toEqual({
      set: false,
      source: "default",
    });
    await saveByokApiKey(t.db, "sk-DB-KEY");
    expect((await describeAiConfig(t.db, {})).byokApiKey).toEqual({
      set: true,
      source: "overridden",
    });
  });

  it("never contains the API key, from the environment or from Settings", async () => {
    await saveByokApiKey(t.db, "sk-DB-SECRET-456");
    const text = JSON.stringify(await describeAiConfig(t.db, env));
    expect(text).not.toContain("sk-DB-SECRET-456");
    expect(text).not.toContain(ENV_KEY);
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
      schemaVersion: 3,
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
