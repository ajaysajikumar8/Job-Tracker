import type { AiConfig } from "../db/repositories/ai-config";
import type { Provider, ProviderName } from "./client";
import { EMBEDDING_DIMENSIONS } from "./embedding-text";
import { type FailureKind, ProviderError } from "./errors";
import { createProviders, type Timeouts } from "./openai-provider";

export type CheckResult = { ok: true; detail: string } | { ok: false; problem: string };
export type ProviderReport =
  | { provider: ProviderName; setup: string }
  | { provider: ProviderName; chat: CheckResult; embeddings: CheckResult };

/** A test is a person waiting at a button, so it gives up sooner than a background task. */
const TEST_TIMEOUTS: Timeouts = { chatMs: 30_000, embedMs: 15_000 };

const PROBLEMS: Record<FailureKind, (model: string) => string> = {
  transient: () => "No answer. Check that it is running at that address and the model is loaded.",
  auth: () => "The key was rejected.",
  bad_request: () => "It refused the request.",
  model_not_found: (model) => `It does not have a model called "${model}".`,
  invalid_output: () => "It answered, but not in a usable form.",
  wrong_dimensions: () => "It answered with vectors of the wrong size.",
};

async function attempt(
  model: string,
  run: () => Promise<CheckResult>,
  problems: Record<FailureKind, (model: string) => string> = PROBLEMS,
): Promise<CheckResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProviderError) return { ok: false, problem: problems[error.kind](model) };
    throw error;
  }
}

const unusable = (model: string): CheckResult => ({
  ok: false,
  problem: PROBLEMS.invalid_output(model),
});

/** One embedding of a fixed word: does the model exist, and does it return exactly the size this app stores? */
/** Said when an embedding request is refused: the likeliest cause is the size setting this app sends to cloud providers. */
const EMBEDDING_PROBLEMS = {
  ...PROBLEMS,
  bad_request: () =>
    "It refused the request. Some providers do not accept the size setting this app sends for embeddings: try another embedding model.",
};

export function checkEmbedding(provider: Provider, model: string): Promise<CheckResult> {
  return attempt(
    model,
    async () => {
      const [vector] = await provider.embed({ model, input: ["ping"] });
      if (!vector || vector.length === 0) return unusable(model);
      if (vector.length !== EMBEDDING_DIMENSIONS) {
        return {
          ok: false,
          problem: `"${model}" returns ${vector.length} values per text. This app needs exactly ${EMBEDDING_DIMENSIONS}: pick another embedding model.`,
        };
      }
      return { ok: true, detail: `"${model}" returns ${EMBEDDING_DIMENSIONS} values, as needed.` };
    },
    EMBEDDING_PROBLEMS,
  );
}

/** Tries one provider with a harmless fixed prompt: nothing from the user's data is sent. */
export async function checkProvider(
  provider: Provider,
  models: { chat: string; embedding: string },
): Promise<{ chat: CheckResult; embeddings: CheckResult }> {
  const [chat, embeddings] = await Promise.all([
    attempt(models.chat, async () => {
      const reply = await provider.chat({
        model: models.chat,
        system: 'Reply with the JSON {"ok": true}.',
        user: "ping",
      });
      return reply.trim() === ""
        ? unusable(models.chat)
        : { ok: true, detail: `"${models.chat}" answered.` };
    }),
    checkEmbedding(provider, models.embedding),
  ]);
  return { chat, embeddings };
}

/** Tests every provider the current mode would use, with the saved settings. Mode `none` has nothing to test. */
export async function testAiConnection(
  config: AiConfig,
  providers: Record<ProviderName, Provider> = createProviders(config, TEST_TIMEOUTS),
): Promise<ProviderReport[]> {
  if (config.mode === "none") return [];
  const reports: ProviderReport[] = [
    {
      provider: "ollama",
      ...(await checkProvider(providers.ollama, {
        chat: config.extractionModel,
        embedding: config.embeddingModel,
      })),
    },
  ];
  if (config.mode === "byok") {
    const missing = [
      config.byokBaseUrl ? null : "an address",
      config.byokModel ? null : "a model",
      config.byokApiKey ? null : "a key",
    ].filter((part) => part !== null);
    reports.push(
      missing.length > 0
        ? { provider: "byok", setup: `Set ${missing.join(", ")} first.` }
        : {
            provider: "byok",
            ...(await checkProvider(providers.byok, {
              chat: config.byokModel as string,
              embedding: config.embeddingModel,
            })),
          },
    );
  }
  return reports;
}

/**
 * Before a re-embed: can any provider the mode would use serve this model at the right size? A
 * model that cannot would leave every vector orphaned, so the re-embed is refused with the reason.
 */
export async function probeEmbeddingModel(
  config: AiConfig,
  model: string,
  providers: Record<ProviderName, Provider> = createProviders(config, TEST_TIMEOUTS),
): Promise<CheckResult> {
  const usable: ProviderName[] =
    config.mode === "byok" && config.byokBaseUrl && config.byokApiKey
      ? ["ollama", "byok"]
      : ["ollama"];
  let first: CheckResult | undefined;
  for (const name of usable) {
    const result = await checkEmbedding(providers[name], model);
    if (result.ok) return result;
    first ??= result;
  }
  return first as CheckResult;
}
