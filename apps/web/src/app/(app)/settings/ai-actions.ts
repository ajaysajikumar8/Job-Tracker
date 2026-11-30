"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { probeEmbeddingModel, testAiConnection } from "../../../ai/connection-test";
import { parseAiPatch } from "../../../ai/settings-input";
import {
  loadAiConfig,
  removeAiField,
  startEmbeddingRetry,
  startEmbedMissing,
  startReembed,
  storeAiOverrides,
  storeByokApiKey,
  storeCloudConsent,
  syncEmbeddings,
} from "../../../db/repositories/bound";
import { assertWritable } from "../../../write-guard";

export type AiActionResult = { ok: true } | { ok: false; errors: Record<string, string> };

/** Saves the AI fields the user changed. Only changed fields arrive, so the rest keep their source. */
export async function saveAiSettingsAction(input: unknown): Promise<AiActionResult> {
  assertWritable();
  const parsed = parseAiPatch(input);
  if (!parsed.ok) return parsed;
  await storeAiOverrides(parsed.patch);
  await syncEmbeddings(); // turning Ollama on queues what has no vector yet
  revalidatePath("/settings");
  return { ok: true };
}

const keySchema = z
  .string()
  .trim()
  .min(1, "Paste the key first.")
  .max(500, "That key is too long.");

/** The key is written once and never sent back to the browser. */
export async function saveByokKeyAction(key: unknown): Promise<AiActionResult> {
  assertWritable();
  const parsed = keySchema.safeParse(key);
  if (!parsed.success) {
    return {
      ok: false,
      errors: { byok_api_key: parsed.error.issues[0]?.message ?? "Invalid key." },
    };
  }
  await storeByokApiKey(parsed.data);
  revalidatePath("/settings");
  return { ok: true };
}

const fieldSchema = z.enum([
  "mode",
  "ollama_base_url",
  "embedding_model",
  "extraction_model",
  "byok_base_url",
  "byok_model",
  "text_provider",
  "byok_api_key",
]);

/** Reset to default: drops the override, so the environment value (or built-in default) applies again. */
export async function resetAiFieldAction(field: unknown): Promise<AiActionResult> {
  assertWritable();
  const parsed = fieldSchema.safeParse(field);
  if (!parsed.success) return { ok: false, errors: { form: "That setting does not exist." } };
  await removeAiField(parsed.data);
  await syncEmbeddings();
  revalidatePath("/settings");
  return { ok: true };
}

/** Consent to send personal data to a cloud provider. Settings only: no environment variable can turn it on. */
export async function setCloudConsentAction(allowed: unknown): Promise<AiActionResult> {
  assertWritable();
  const parsed = z.boolean().safeParse(allowed);
  if (!parsed.success) return { ok: false, errors: { form: "That is not a valid choice." } };
  await storeCloudConsent(parsed.data);
  revalidatePath("/settings");
  return { ok: true };
}

export type TestAiResult =
  | { ok: true; reports: Awaited<ReturnType<typeof testAiConnection>> }
  | { ok: false; error: string };

/**
 * Tries the saved settings with a fixed one-word prompt. It runs here and not in the worker because
 * a person is waiting for the answer, and nothing from their data is sent.
 */
export async function testAiConnectionAction(): Promise<TestAiResult> {
  assertWritable();
  try {
    return { ok: true, reports: await testAiConnection(await loadAiConfig()) };
  } catch {
    return { ok: false, error: "The test could not be run." };
  }
}

const embedActions = {
  reembed: startReembed,
  missing: startEmbedMissing,
  retry: startEmbeddingRetry,
} as const;

/**
 * The guarded embedding actions: `reembed` moves to the configured model and queues every row
 * again, `missing` embeds what has no vector yet (on a cloud provider that is one API call per
 * row, so the screen asks first), `retry` clears the paused state.
 */
export async function embeddingAction(which: unknown): Promise<AiActionResult> {
  assertWritable();
  const parsed = z.enum(["reembed", "missing", "retry"]).safeParse(which);
  if (!parsed.success) return { ok: false, errors: { form: "That action does not exist." } };
  if (parsed.data === "reembed") {
    // Moving every vector to a model that cannot work would orphan them all, so try it first.
    const config = await loadAiConfig();
    const probe = await probeEmbeddingModel(config, config.embeddingModel);
    if (!probe.ok) return { ok: false, errors: { form: probe.problem } };
  }
  await embedActions[parsed.data]();
  revalidatePath("/settings");
  return { ok: true };
}
