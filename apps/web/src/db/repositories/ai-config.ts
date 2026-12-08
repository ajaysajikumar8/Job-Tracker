import { eq } from "drizzle-orm";
import { isThisComputer, serverOf } from "../../ai/address";
import { isDemo } from "../../demo";
import { settings } from "../schema";
import {
  type AiConsent,
  type AiOverrides,
  aiConsentSchema,
  aiOverridesSchema,
} from "../validation";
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
  /** Consent to send personal data off this computer, to the addresses as they are now. Settings only. */
  allowCloudPii: boolean;
};

/**
 * Each stored field is checked on its own: a bad or unknown one is ignored and its default applies,
 * so one damaged value never resets the rest (or is saved back over them).
 */
async function readOverrides(db: Executor): Promise<AiOverrides> {
  const stored = await getSetting(db, AI_OVERRIDES);
  if (typeof stored !== "object" || stored === null) return {};
  return Object.fromEntries(
    Object.entries(aiOverridesSchema.shape).flatMap(([field, schema]) => {
      const parsed = schema.safeParse((stored as Record<string, unknown>)[field]);
      return parsed.success && parsed.data !== undefined ? [[field, parsed.data]] : [];
    }),
  );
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

/** The servers outside this computer that personal data could go to, as the settings stand. */
function outsideServers(overrides: AiOverrides): AiConsent {
  const byok = overrides.byok_base_url;
  const ollama = overrides.ollama_base_url ?? DEFAULTS.ollama_base_url;
  return {
    byok: byok ? serverOf(byok) : null,
    ollama: isThisComputer(ollama) ? null : serverOf(ollama),
  };
}

/** Consent counts only while every outside server is one it was given for, however it got there. */
async function isConsentGiven(db: Executor) {
  const given = aiConsentSchema.safeParse(await getSetting(db, AI_ALLOW_CLOUD_PII));
  if (!given.success) return false;
  const current = outsideServers(await readOverrides(db));
  return (["byok", "ollama"] as const).every(
    (name) => current[name] === null || current[name] === given.data[name],
  );
}

const remove = (db: Executor, key: string) => db.delete(settings).where(eq(settings.key, key));

/**
 * Saves new overrides. Consent was given for particular servers and the key belongs to one
 * provider, so moving to another drops them in the same transaction (ADR 0005).
 */
async function changeOverrides(
  db: Executor,
  change: (current: AiOverrides) => AiOverrides,
  now: number,
) {
  await db.transaction(async (tx) => {
    const current = await readOverrides(tx);
    const next = aiOverridesSchema.parse(change(current));
    const before = outsideServers(current);
    const after = outsideServers(next);
    const providerMoved = before.byok !== after.byok;
    const ollamaMovedOut = after.ollama !== null && after.ollama !== before.ollama;
    // A key saved before there was any address has not been anyone else's yet.
    if (providerMoved && before.byok !== null) await remove(tx, AI_BYOK_API_KEY);
    if (providerMoved || ollamaMovedOut) await remove(tx, AI_ALLOW_CLOUD_PII);
    await setSetting(tx, AI_OVERRIDES, next, now);
  });
}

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
  await changeOverrides(db, (current) => ({ ...current, ...patch }), now);
}

export async function saveByokApiKey(db: Executor, key: string, now = Date.now()) {
  const trimmed = key.trim();
  if (trimmed === "") throw new Error("The API key is empty.");
  await setSetting(db, AI_BYOK_API_KEY, trimmed, now);
}

/** Reset to default: deletes the override, so the built-in default applies again. */
export async function resetAiField(db: Executor, field: AiField, now = Date.now()) {
  if (field === "byok_api_key") {
    await remove(db, AI_BYOK_API_KEY);
    return;
  }
  await changeOverrides(db, ({ [field]: _removed, ...rest }) => rest, now);
}

export async function setAllowCloudPii(db: Executor, allowed: boolean, now = Date.now()) {
  const value = allowed ? outsideServers(await readOverrides(db)) : false;
  await setSetting(db, AI_ALLOW_CLOUD_PII, value, now);
}

/** Whether stored AI results (skills, fit scores) are shown: AI is on, or this is the demo, which shows results stored in advance. */
export async function aiResultsVisible(db: Executor): Promise<boolean> {
  return isDemo() || (await getAiConfig(db)).mode !== "none";
}
