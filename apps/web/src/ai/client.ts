import type { z } from "zod";
import type { AiConfig } from "../db/repositories/ai-config";
import { isThisComputer } from "./address";
import { EMBEDDING_DIMENSIONS } from "./embedding-text";
import { AiError, type AiErrorKind, type FailureKind, ProviderError } from "./errors";
import { AI_TASKS, type EmbedTaskName, type GenerateTaskName, type TaskSpec } from "./tasks";

export type ProviderName = "ollama" | "byok";

/** The one thing routing needs from a provider. The OpenAI SDK adapter and the test fakes both implement it. */
export type Provider = {
  chat(request: { model: string; system: string; user: string }): Promise<string>;
  embed(request: { model: string; input: string[] }): Promise<number[][]>;
};

export type Generated<T> = {
  value: T;
  /** A short label (`ollama` or `byok`), never a URL. */
  provider: ProviderName;
  model: string;
  promptVersion: string;
  warnings: string[];
};
export type Embedded = {
  vectors: number[][];
  provider: ProviderName;
  model: string;
  warnings: string[];
};

export type ClientOptions = {
  config: AiConfig;
  providers: Record<ProviderName, Provider>;
  /** Waits between retries. Tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

const RETRIES = 2; // after the first try, for timeouts, 5xx and 429
const BACKOFF_MS = 500;
const BREAKER_FAILURES = 3;
const BREAKER_COOLDOWN_MS = 60_000;

/**
 * The reply without the code fence small models like to add. Plain string checks: a pattern for
 * this can be made to backtrack for minutes.
 */
function unfenced(text: string) {
  const trimmed = text.trim();
  if (!trimmed.startsWith("```") || !trimmed.endsWith("```")) return text;
  return trimmed.slice(3, -3).replace(/^json/i, "").trim();
}

/** Pulls the JSON out of a reply. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(unfenced(text));
  } catch {
    return undefined;
  }
}

/**
 * Runs AI tasks through the providers in each task's chain (ADR 0005). Every guard (mode, consent,
 * fallback, retries, circuit breaker, output validation) lives here, so call sites cannot skip one.
 */
export class AIClient {
  private readonly breaker = new Map<ProviderName, { failures: number; openUntil: number }>();
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly options: ClientOptions) {
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
  }

  /** Runs a generative task and validates the reply against `schema`. */
  async generate<S extends z.ZodType>(
    task: GenerateTaskName,
    input: { system: string; user: string; schema: S; promptVersion: string },
  ): Promise<Generated<z.output<S>>> {
    return this.route(task, (provider, model) => async () => {
      const text = await this.options.providers[provider].chat({
        model,
        system: input.system,
        user: input.user,
      });
      const parsed = input.schema.safeParse(parseJson(text));
      if (!parsed.success) throw new ProviderError("invalid_output");
      return parsed.data as z.output<S>;
    }).then(({ value, provider, model, warnings }) => ({
      value,
      provider,
      model,
      promptVersion: input.promptVersion,
      warnings,
    }));
  }

  /**
   * Embeds texts. The model is the configured one unless the caller passes the pinned one, which
   * wins while the configuration has moved on but the stored vectors have not (ADR 0005).
   * Wrong-sized or missing vectors are never returned.
   */
  async embed(
    task: EmbedTaskName,
    texts: string[],
    options: { model?: string } = {},
  ): Promise<Embedded> {
    const { value, provider, model, warnings } = await this.route(
      task,
      (name, modelId) => async () => {
        const vectors = await this.options.providers[name].embed({ model: modelId, input: texts });
        const sound =
          vectors.length === texts.length &&
          vectors.every(
            (v) => v.length === EMBEDDING_DIMENSIONS && v.every((n) => Number.isFinite(n)),
          );
        if (!sound) throw new ProviderError("wrong_dimensions");
        return vectors;
      },
      options.model,
    );
    return { vectors: value, provider, model, warnings };
  }

  private modelFor(
    provider: ProviderName,
    kind: TaskSpec["kind"],
    embedModel?: string,
  ): string | undefined {
    const { config } = this.options;
    if (kind === "embed") return embedModel ?? config.embeddingModel;
    return provider === "ollama" ? config.extractionModel : config.byokModel;
  }

  private isConfigured(provider: ProviderName, kind: TaskSpec["kind"]): boolean {
    const { config } = this.options;
    if (provider === "ollama") return true; // always has a URL: there is a built-in default
    return Boolean(config.byokBaseUrl && config.byokApiKey && this.modelFor(provider, kind));
  }

  /**
   * The order to try: the task's own chain, except that in mode byok a text task starts with the
   * user's provider when Settings says so (the default). Embeddings keep their chain: the pinned
   * model is the one Ollama serves.
   */
  private order(task: TaskSpec): readonly ProviderName[] {
    const { config } = this.options;
    return task.kind === "generate" && config.mode === "byok" && config.textProvider === "byok"
      ? ["byok", ...task.chain.filter((p) => p !== "byok")]
      : task.chain;
  }

  /**
   * The providers a task may use right now, plus warnings for any that were left out on purpose.
   * Mode `ollama` never uses a cloud provider. A task that handles personal data skips every
   * provider that is not on this computer unless the user allowed it: the user's own provider
   * always counts as elsewhere, Ollama when its address does. A cloud provider that is not set up
   * is skipped quietly.
   */
  private candidates(task: TaskSpec): { providers: ProviderName[]; warnings: string[] } {
    const { config } = this.options;
    if (config.mode === "none") throw new AiError("disabled", "AI is turned off.");

    const warnings: string[] = [];
    const providers = this.order(task)
      .filter((p) => config.mode === "byok" || p === "ollama")
      .filter((p) => this.isConfigured(p, task.kind))
      .filter((p) => {
        const elsewhere = p === "byok" || !isThisComputer(config.ollamaBaseUrl);
        if (!(task.containsPii && elsewhere && !config.allowCloudPii)) return true;
        const name = p === "byok" ? "the byok provider" : "Ollama on another computer";
        warnings.push(
          `Personal data was not sent to ${name}: sending it off this computer is not allowed in Settings.`,
        );
        return false;
      });
    if (providers.length === 0) {
      throw new AiError(
        "consent_needed",
        "Waiting for your consent to send personal data off this computer (Settings → AI).",
        warnings,
      );
    }
    const open = providers.filter((p) => !this.isOpen(p));
    if (open.length === 0) {
      throw new AiError(
        "unavailable",
        "The AI provider failed repeatedly and is being left alone for a minute.",
        warnings,
      );
    }
    return { providers: open, warnings };
  }

  private isOpen(provider: ProviderName) {
    const state = this.breaker.get(provider);
    return state !== undefined && state.openUntil > this.now();
  }

  private recordFailure(provider: ProviderName) {
    const failures = (this.breaker.get(provider)?.failures ?? 0) + 1;
    const open = failures >= BREAKER_FAILURES;
    this.breaker.set(provider, {
      failures: open ? 0 : failures,
      openUntil: open ? this.now() + BREAKER_COOLDOWN_MS : 0,
    });
  }

  /** Timeouts, 5xx and 429 are retried with a growing pause; a reply that fails validation once. */
  private async withRetries<T>(call: () => Promise<T>): Promise<T> {
    let transient = 0;
    let invalid = 0;
    for (;;) {
      try {
        return await call();
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        if (error.kind === "transient" && transient < RETRIES) {
          await this.sleep(BACKOFF_MS * 2 ** transient++);
        } else if (error.kind === "invalid_output" && invalid++ < 1) {
          // try once more
        } else {
          throw error;
        }
      }
    }
  }

  private async route<T>(
    taskName: GenerateTaskName | EmbedTaskName,
    makeCall: (provider: ProviderName, model: string) => () => Promise<T>,
    embedModel?: string,
  ): Promise<{ value: T; provider: ProviderName; model: string; warnings: string[] }> {
    const task: TaskSpec = AI_TASKS[taskName];
    const { providers, warnings } = this.candidates(task);
    const failures: FailureKind[] = [];

    for (const provider of providers) {
      const model = this.modelFor(provider, task.kind, embedModel) as string; // set: `isConfigured` checked it
      try {
        const value = await this.withRetries(makeCall(provider, model));
        this.breaker.delete(provider);
        return { value, provider, model, warnings };
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        failures.push(error.kind);
        if (error.kind === "transient") this.recordFailure(provider);
        if (error.kind === "auth")
          warnings.push(`The ${provider} provider rejected its credentials.`);
        // The next provider would fail the same way, so stop here.
        if (error.kind === "bad_request") {
          throw new AiError("rejected", `The ${provider} provider refused the request.`, warnings);
        }
        if (error.kind === "wrong_dimensions") {
          throw new AiError(
            "wrong_dimensions",
            `The ${provider} provider returned vectors of the wrong size.`,
            warnings,
          );
        }
      }
    }
    throw this.exhausted(failures, warnings);
  }

  /** Every provider failed: say why in one error. A provider that is merely down wins, since a retry may work. */
  private exhausted(failures: FailureKind[], warnings: string[]): AiError {
    type Kind = Exclude<AiErrorKind, "consent_needed">; // decided before any provider is called
    const pick = (kind: FailureKind): Kind => {
      const map: Record<FailureKind, Kind> = {
        transient: "unavailable",
        auth: "auth",
        bad_request: "rejected",
        model_not_found: "model_unavailable",
        invalid_output: "invalid_output",
        wrong_dimensions: "wrong_dimensions",
      };
      return map[kind];
    };
    const messages: Record<Kind, string> = {
      disabled: "AI is turned off.",
      unavailable: "No AI provider could be reached. The task will be tried again later.",
      model_unavailable: "No AI provider serves the configured model.",
      rejected: "The AI provider refused the request.",
      auth: "Every AI provider rejected its credentials.",
      invalid_output: "The model's reply could not be understood.",
      wrong_dimensions: "The provider returned vectors of the wrong size.",
    };
    const kind = pick(
      failures.includes("transient") ? "transient" : (failures.at(-1) as FailureKind),
    );
    return new AiError(kind, messages[kind], warnings);
  }
}
