import type { AiConfig } from "../db/repositories/ai-config";
import type { Provider, ProviderName } from "./client";
import { EMBEDDING_DIMENSIONS } from "./embedding-text";
import { type FailureKind, ProviderError, type TransientCause } from "./errors";
import { createProviders, type Timeouts } from "./openai-provider";

export type CheckResult =
  | { ok: true; detail: string }
  | { ok: false; problem: string; kind?: FailureKind };
export type ProviderReport =
  | { provider: ProviderName; setup: string }
  | {
      provider: ProviderName;
      chat: CheckResult;
      embeddings: CheckResult;
      /** Only when your own provider lacks the embedding model: could Ollama on this computer serve it? */
      ollamaMatching?: CheckResult;
      /** Only when Settings says Ollama reads text first: does it? Otherwise nothing would have checked it. */
      ollamaReading?: CheckResult;
    };

/** A test is a person waiting at a button, so it gives up sooner than a background task. */
const TEST_TIMEOUTS: Timeouts = { chatMs: 30_000, embedMs: 15_000 };

const TRANSIENT: Record<TransientCause, string> = {
  rate_limited:
    "The provider is limiting requests (a rate limit or quota). Wait a minute and test again, or check your quota.",
  overloaded: "The provider had a server error or is overloaded. Try again in a few minutes.",
  timeout: "No answer in time. Try again, and check that the model is loaded.",
  unreachable: "Could not connect. Check the address, and that the server is running.",
  not_an_api: "It answered, but not like an OpenAI-compatible API. Check the address.",
};

type Problems = Record<FailureKind, (model: string, cause?: TransientCause) => string>;

const PROBLEMS: Problems = {
  transient: (_model, cause) => TRANSIENT[cause ?? "unreachable"],
  auth: () => "The key was rejected.",
  bad_request: () => "It refused the request.",
  model_not_found: (model) => `It does not have a model called "${model}".`,
  invalid_output: () => "It answered, but not in a usable form.",
  wrong_dimensions: () => "It answered with vectors of the wrong size.",
};

async function attempt(
  model: string,
  run: () => Promise<CheckResult>,
  problems: Problems = PROBLEMS,
): Promise<CheckResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProviderError)
      return {
        ok: false,
        problem: problems[error.kind](model, error.cause),
        kind: error.kind,
      };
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

export type MatchingNotice = { tone: "warn" | "bad"; name: string; text: string };

/**
 * What to tell the user when their own provider lacks the embedding model, given what Ollama said
 * about serving it. Embeddings are tried on Ollama first, so Ollama having it is not a failure.
 */
export function missingModelNotice(
  model: string,
  ollama: CheckResult,
  where = "on this computer",
): MatchingNotice {
  if (ollama.ok) {
    return {
      tone: "warn",
      name: "Matching: done by Ollama",
      text: `Your provider does not have "${model}". Ollama ${where} has it and does the matching instead.`,
    };
  }
  const advice =
    'Pick a "Model for matching" that your provider offers and that returns 768 values, or';
  const fix = "check that Ollama is running and has this model.";
  return ollama.kind === "model_not_found"
    ? {
        tone: "bad",
        name: "Matching: problem",
        text: `Neither your provider nor Ollama ${where} has "${model}". ${advice} add the model to Ollama.`,
      }
    : {
        tone: "bad",
        name: "Matching: problem",
        text: `Your provider does not have "${model}", and Ollama ${where} could not be used instead (${ollama.problem}) ${advice} ${fix}`,
      };
}

/** One reply to a fixed word: does the model exist, and does it answer? */
export function checkChat(provider: Provider, model: string): Promise<CheckResult> {
  return attempt(model, async () => {
    const reply = await provider.chat({
      model,
      system: 'Reply with the JSON {"ok": true}.',
      user: "ping",
    });
    return reply.trim() === "" ? unusable(model) : { ok: true, detail: `"${model}" answered.` };
  });
}

/** Tries one provider with a harmless fixed prompt: nothing from the user's data is sent. */
export async function checkProvider(
  provider: Provider,
  models: { chat: string; embedding: string },
): Promise<{ chat: CheckResult; embeddings: CheckResult }> {
  const [chat, embeddings] = await Promise.all([
    checkChat(provider, models.chat),
    checkEmbedding(provider, models.embedding),
  ]);
  return { chat, embeddings };
}

/**
 * Tests the provider the current mode uses, with the saved settings, and no other, except two small
 * Ollama checks that stand in for what would otherwise go unchecked. Mode `none` has nothing to test.
 */
export async function testAiConnection(
  config: AiConfig,
  providers: Record<ProviderName, Provider> = createProviders(config, TEST_TIMEOUTS),
): Promise<ProviderReport[]> {
  if (config.mode === "none") return [];
  if (config.mode === "ollama") {
    return [
      {
        provider: "ollama",
        ...(await checkProvider(providers.ollama, {
          chat: config.extractionModel,
          embedding: config.embeddingModel,
        })),
      },
    ];
  }
  const missing = [
    config.byokBaseUrl ? null : "an address",
    config.byokModel ? null : "a model",
    config.byokApiKey ? null : "a key",
  ].filter((part) => part !== null);
  if (missing.length > 0) return [{ provider: "byok", setup: `Set ${missing.join(", ")} first.` }];
  const own = await checkProvider(providers.byok, {
    chat: config.byokModel as string,
    embedding: config.embeddingModel,
  });
  // Embeddings are tried on Ollama first, so a provider without the model is only a problem if Ollama
  // cannot serve it either. That is checked only here, so the usual test stays one provider.
  const missingModel = !own.embeddings.ok && own.embeddings.kind === "model_not_found";
  // When Ollama is chosen to read text first, nothing else would have tried it.
  const [ollamaMatching, ollamaReading] = await Promise.all([
    missingModel ? checkEmbedding(providers.ollama, config.embeddingModel) : undefined,
    config.textProvider === "ollama"
      ? checkChat(providers.ollama, config.extractionModel)
      : undefined,
  ]);
  return [
    {
      provider: "byok",
      ...own,
      ...(ollamaMatching ? { ollamaMatching } : {}),
      ...(ollamaReading ? { ollamaReading } : {}),
    },
  ];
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
