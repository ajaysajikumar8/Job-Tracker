import OpenAI from "openai";
import type { AiConfig } from "../db/repositories/ai-config";
import type { Provider, ProviderName } from "./client";
import { EMBEDDING_DIMENSIONS } from "./embedding-text";
import { ProviderError } from "./errors";

/** Without a cap, a small model can repeat a JSON list until its context is full (minutes on a CPU). */
export const CHAT_MAX_OUTPUT_TOKENS = 400;

export type Timeouts = { chatMs: number; embedMs: number };
/** A small local model on a CPU can take a while to answer. */
const TASK_TIMEOUTS: Timeouts = { chatMs: 120_000, embedMs: 30_000 };

/** Maps an SDK failure to the routing rules. Anything that is not a provider failure is a bug and passes through. */
export function classify(error: unknown): ProviderError | undefined {
  if (error instanceof OpenAI.APIUserAbortError) return undefined;
  if (error instanceof OpenAI.APIConnectionTimeoutError)
    return new ProviderError("transient", "timeout");
  if (error instanceof OpenAI.APIConnectionError)
    return new ProviderError("transient", "unreachable");
  if (!(error instanceof OpenAI.APIError)) return undefined;
  const status = error.status;
  if (status === 401 || status === 403) return new ProviderError("auth");
  if (status === 404) return new ProviderError("model_not_found");
  if (status === 408) return new ProviderError("transient", "timeout");
  if (status === 429) return new ProviderError("transient", "rate_limited");
  if (status !== undefined && status >= 500) return new ProviderError("transient", "overloaded");
  return new ProviderError("bad_request");
}

const notAnApi = () => new ProviderError("transient", "not_an_api");

/** Runs one SDK call. A reply the SDK cannot read comes out of it as a plain parsing error. */
async function guard<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const unreadable =
      error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError;
    throw classify(error) ?? (unreadable ? notAnApi() : error);
  }
}

/**
 * An SDK client that takes nothing from the shell: it would otherwise send OpenAI's organisation,
 * project and custom headers to whatever address is configured.
 */
function createSdk(baseURL: string, apiKey: string) {
  // No option turns the custom headers off, and they are read while the client is built.
  const headers = process.env.OPENAI_CUSTOM_HEADERS;
  delete process.env.OPENAI_CUSTOM_HEADERS;
  try {
    return new OpenAI({
      baseURL,
      apiKey,
      maxRetries: 0,
      organization: null,
      project: null,
      adminAPIKey: null,
    });
  } finally {
    if (headers !== undefined) process.env.OPENAI_CUSTOM_HEADERS = headers;
  }
}

/** One OpenAI-compatible endpoint: Ollama, or the user's own provider. Retries are the client's job, so the SDK's are off. */
function openAiProvider(
  baseURL: string,
  apiKey: string,
  timeouts: Timeouts,
  /** Asks the provider for vectors of this size. Only for providers whose models can be shortened. */
  dimensions?: number,
): Provider {
  const sdk = createSdk(baseURL, apiKey);
  return {
    chat: async ({ model, system, user }) => {
      const reply = await guard(() =>
        sdk.chat.completions.create(
          {
            model,
            temperature: 0,
            max_tokens: CHAT_MAX_OUTPUT_TOKENS,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
          },
          { timeout: timeouts.chatMs },
        ),
      );
      if (!Array.isArray(reply?.choices)) throw notAnApi();
      const content: unknown = reply.choices[0]?.message?.content;
      return typeof content === "string" ? content : "";
    },
    embed: async ({ model, input }) => {
      const reply = await guard(() =>
        sdk.embeddings.create(
          { model, input, ...(dimensions === undefined ? {} : { dimensions }) },
          { timeout: timeouts.embedMs },
        ),
      );
      const items = reply?.data;
      if (!Array.isArray(items) || !items.every((item) => Array.isArray(item?.embedding)))
        throw notAnApi();
      return [...items].sort((a, b) => a.index - b.index).map((item) => item.embedding);
    },
  };
}

/**
 * The real providers for a configuration. A cloud provider is asked for 768-value vectors, since the
 * popular cloud models (OpenAI's text-embedding-3 family, for one) default to a larger size and can
 * be shortened. Ollama is not: its usual models already return 768, and it stays out of the way.
 * A cloud provider that is not set up is never called, so its adapter is inert. */
export function createProviders(
  config: AiConfig,
  timeouts: Timeouts = TASK_TIMEOUTS,
): Record<ProviderName, Provider> {
  const unset = async (): Promise<never> => {
    throw new ProviderError("bad_request");
  };
  return {
    ollama: openAiProvider(config.ollamaBaseUrl, "ollama", timeouts), // Ollama ignores the key, the SDK insists on one
    byok:
      config.byokBaseUrl && config.byokApiKey
        ? openAiProvider(config.byokBaseUrl, config.byokApiKey, timeouts, EMBEDDING_DIMENSIONS)
        : { chat: unset, embed: unset },
  };
}
