import { z } from "zod";
import { type AiOverrides, aiOverridesSchema } from "../db/validation";

export type AiPatchResult =
  | { ok: true; patch: AiOverrides }
  | { ok: false; errors: Record<string, string> };

const URL_FIELDS = new Set(["ollama_base_url", "byok_base_url"]);

const webAddress = z.url({ protocol: /^https?$/ }).optional();
/** What Settings accepts. Stored values are read less strictly, so one old address cannot discard the rest. */
const inputSchema = aiOverridesSchema.extend({
  ollama_base_url: webAddress,
  byok_base_url: webAddress,
});

/**
 * Checks what Settings → AI sends. Only the fields the user changed arrive, so a field that was
 * never touched stays at its default. Messages say what to do, in plain words.
 */
export function parseAiPatch(input: unknown): AiPatchResult {
  const parsed = inputSchema.safeParse(input);
  if (parsed.success) return { ok: true, patch: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const field = String(issue.path[0] ?? "");
    if (field === "" || errors[field]) continue;
    errors[field] = URL_FIELDS.has(field)
      ? "Enter a full address, starting with http:// or https://."
      : field === "mode"
        ? "Choose off, Ollama or your own provider."
        : field === "text_provider"
          ? "Choose your provider or Ollama."
          : "Enter a model name, or use Reset to go back to the default.";
  }
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: false, errors: { form: "Those settings are not valid." } };
}
