import { eq } from "drizzle-orm";
import { isDemo } from "../../demo";
import { settings } from "../schema";
import { type AiOverrides, aiOverridesSchema } from "../validation";
import type { Executor } from "./executor";
import { getSetting, setSetting } from "./settings";

// Where the AI settings live. The names matter: the key's name contains "api_key", so backups
// leave it out, and consent is install-specific (see backup/registry.ts).
export const AI_OVERRIDES = "ai_overrides";
export const AI_BYOK_API_KEY = "ai_byok_api_key";
export const AI_ALLOW_CLOUD_PII = "ai_allow_cloud_pii";

export type AiMode = "none" | "ollama" | "byok";
export type TextProvider = "byok" | "ollama";
export type AiSource = "overridden" | "default";

/** The built-in default of each AI field. They are changed in Settings → AI only (ADR 0005). */
const DEFAULTS = {
  mode: "none",
  ollama_base_url: "http://localhost:11434/v1",
  embedding_model: "nomic-embed-text",
  extraction_model: "qwen2.5:3b",
  byok_base_url: undefined,
  byok_model: undefined,
  text_provider: "byok",
} as const;
export type AiField = keyof typeof DEFAULTS | "byok_api_key";

/** What the worker uses. It holds the API key, so it must never reach the browser. */
export type AiConfig = {
  mode: AiMode;
  ollamaBaseUrl: string;
  embeddingModel: string;
  extractionModel: string;
  byokBaseUrl: string | undefined;
  byokModel: string | undefined;
  byokApiKey: string | undefined;
  /** In mode byok, which provider reads text (skills, resumes) first. The other is the fallback. */
  textProvider: TextProvider;
  /** Consent to send personal data to a BYOK provider. Settings only. */
  allowCloudPii: boolean;
};

async function readOverrides(db: Executor): Promise<AiOverrides> {
  const parsed = aiOverridesSchema.safeParse(await getSetting(db, AI_OVERRIDES));
  return parsed.success ? parsed.data : {};
}

async function readKeyOverride(db: Executor): Promise<string | undefined> {
  const value = await getSetting(db, AI_BYOK_API_KEY);
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Resolves every AI field: the database override, else the built-in default (ADR 0005). */
async function resolve(db: Executor) {
  const overrides = await readOverrides(db);
  const fields = Object.fromEntries(
    (Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]).map((field) => {
      const override = overrides[field];
      const entry: { value: string | undefined; source: AiSource } =
        override !== undefined
          ? { value: override, source: "overridden" }
          : { value: DEFAULTS[field], source: "default" };
      return [field, entry];
    }),
  ) as Record<keyof typeof DEFAULTS, { value: string | undefined; source: AiSource }>;

  const keyOverride = await readKeyOverride(db);
  const apiKey: { value: string | undefined; source: AiSource } = keyOverride
    ? { value: keyOverride, source: "overridden" }
    : { value: undefined, source: "default" };
  return { fields, apiKey };
}

const isConsentGiven = async (db: Executor) => (await getSetting(db, AI_ALLOW_CLOUD_PII)) === true;

/** For the worker, where all AI runs. */
export async function getAiConfig(db: Executor): Promise<AiConfig> {
  const { fields, apiKey } = await resolve(db);
  return {
    mode: fields.mode.value as AiMode,
    ollamaBaseUrl: fields.ollama_base_url.value as string,
    embeddingModel: fields.embedding_model.value as string,
    extractionModel: fields.extraction_model.value as string,
    byokBaseUrl: fields.byok_base_url.value,
    byokModel: fields.byok_model.value,
    byokApiKey: apiKey.value,
    textProvider: fields.text_provider.value as TextProvider,
    allowCloudPii: await isConsentGiven(db),
  };
}

/** For Settings → AI: each field with where its value came from. The API key is only "set" or not. */
export type AiConfigView = {
  fields: Record<keyof typeof DEFAULTS, { value: string | undefined; source: AiSource }>;
  byokApiKey: { set: boolean; source: AiSource };
  allowCloudPii: boolean;
};

export async function describeAiConfig(db: Executor): Promise<AiConfigView> {
  const { fields, apiKey } = await resolve(db);
  return {
    fields,
    byokApiKey: { set: apiKey.value !== undefined, source: apiKey.source },
    allowCloudPii: await isConsentGiven(db),
  };
}

/** Saves the given fields as overrides; the others keep what they had. */
export async function saveAiOverrides(db: Executor, patch: AiOverrides, now = Date.now()) {
  const next = aiOverridesSchema.parse({ ...(await readOverrides(db)), ...patch });
  await setSetting(db, AI_OVERRIDES, next, now);
}

export async function saveByokApiKey(db: Executor, key: string, now = Date.now()) {
  const trimmed = key.trim();
  if (trimmed === "") throw new Error("The API key is empty.");
  await setSetting(db, AI_BYOK_API_KEY, trimmed, now);
}

/** Reset to default: deletes the override, so the built-in default applies again. */
export async function resetAiField(db: Executor, field: AiField, now = Date.now()) {
  if (field === "byok_api_key") {
    await db.delete(settings).where(eq(settings.key, AI_BYOK_API_KEY));
    return;
  }
  const { [field]: _removed, ...rest } = await readOverrides(db);
  await setSetting(db, AI_OVERRIDES, rest, now);
}

export function setAllowCloudPii(db: Executor, allowed: boolean, now = Date.now()) {
  return setSetting(db, AI_ALLOW_CLOUD_PII, allowed, now);
}

/** Whether stored AI results (skills, fit scores) are shown: AI is on, or this is the demo, which shows results stored in advance. */
export async function aiResultsVisible(db: Executor): Promise<boolean> {
  return isDemo() || (await getAiConfig(db)).mode !== "none";
}
