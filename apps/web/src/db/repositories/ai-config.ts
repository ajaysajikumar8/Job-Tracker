import { eq } from "drizzle-orm";
import { isDemo } from "../../demo";
import { aiEnvSchema } from "../../env";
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
export type AiSource = "environment" | "overridden" | "default";

/**
 * Settings field name, environment variable and built-in default for each AI field. A field with no
 * environment variable (`env: undefined`) is set in Settings only.
 */
const FIELDS = {
  mode: { env: "AI_MODE", fallback: "none" },
  ollama_base_url: { env: "OLLAMA_BASE_URL", fallback: "http://localhost:11434/v1" },
  embedding_model: { env: "EMBEDDING_MODEL", fallback: "nomic-embed-text" },
  extraction_model: { env: "EXTRACTION_MODEL", fallback: "qwen2.5:3b" },
  byok_base_url: { env: "BYOK_BASE_URL", fallback: undefined },
  byok_model: { env: "BYOK_MODEL", fallback: undefined },
  text_provider: { env: undefined, fallback: "byok" },
} as const;
export type AiField = keyof typeof FIELDS | "byok_api_key";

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
  /** Consent to send personal data to a BYOK provider. Settings only, never the environment. */
  allowCloudPii: boolean;
};

type EnvSource = Record<string, string | undefined>;

async function readOverrides(db: Executor): Promise<AiOverrides> {
  const parsed = aiOverridesSchema.safeParse(await getSetting(db, AI_OVERRIDES));
  return parsed.success ? parsed.data : {};
}

async function readKeyOverride(db: Executor): Promise<string | undefined> {
  const value = await getSetting(db, AI_BYOK_API_KEY);
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Resolves every AI field: the database override, else the environment, else the built-in default
 * (ADR 0005). `source` is the environment, `process.env` by default.
 */
async function resolve(db: Executor, source: EnvSource) {
  const env = aiEnvSchema.parse(source);
  const overrides = await readOverrides(db);
  const fromEnv = (name: string | undefined) => name !== undefined && (source[name] ?? "") !== "";
  const envValues: Record<keyof typeof FIELDS, string | undefined> = {
    mode: env.AI_MODE,
    ollama_base_url: env.OLLAMA_BASE_URL,
    embedding_model: env.EMBEDDING_MODEL,
    extraction_model: env.EXTRACTION_MODEL,
    byok_base_url: env.BYOK_BASE_URL,
    byok_model: env.BYOK_MODEL,
    text_provider: FIELDS.text_provider.fallback,
  };
  const fields = Object.fromEntries(
    (Object.keys(FIELDS) as (keyof typeof FIELDS)[]).map((field) => {
      const override = overrides[field];
      const entry: { value: string | undefined; source: AiSource } =
        override !== undefined
          ? { value: override, source: "overridden" }
          : {
              value: envValues[field],
              source: fromEnv(FIELDS[field].env) ? "environment" : "default",
            };
      return [field, entry];
    }),
  ) as Record<keyof typeof FIELDS, { value: string | undefined; source: AiSource }>;

  const keyOverride = await readKeyOverride(db);
  const apiKey: { value: string | undefined; source: AiSource } = keyOverride
    ? { value: keyOverride, source: "overridden" }
    : { value: env.BYOK_API_KEY, source: fromEnv("BYOK_API_KEY") ? "environment" : "default" };
  return { fields, apiKey };
}

const isConsentGiven = async (db: Executor) => (await getSetting(db, AI_ALLOW_CLOUD_PII)) === true;

/** For the worker, where all AI runs. */
export async function getAiConfig(
  db: Executor,
  source: EnvSource = process.env,
): Promise<AiConfig> {
  const { fields, apiKey } = await resolve(db, source);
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
  fields: Record<keyof typeof FIELDS, { value: string | undefined; source: AiSource }>;
  byokApiKey: { set: boolean; source: AiSource };
  allowCloudPii: boolean;
};

export async function describeAiConfig(
  db: Executor,
  source: EnvSource = process.env,
): Promise<AiConfigView> {
  const { fields, apiKey } = await resolve(db, source);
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

/** Reset to default: deletes the override, so the environment value (or the built-in default) applies again. */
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
