import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AiConfig } from "../db/repositories/ai-config";
import { AIClient, type Provider } from "./client";
import { EMBEDDING_DIMENSIONS } from "./embedding-text";
import { AiError, type FailureKind, ProviderError } from "./errors";

const CONFIG: AiConfig = {
  mode: "byok",
  ollamaBaseUrl: "http://localhost:11434/v1",
  embeddingModel: "embed-x",
  extractionModel: "local-x",
  byokBaseUrl: "https://cloud.test/v1",
  byokModel: "cloud-x",
  byokApiKey: "sk-SECRET-KEY",
  allowCloudPii: false,
  textProvider: "ollama",
};

const schema = z.object({ skills: z.array(z.string()) });
const GOOD = JSON.stringify({ skills: ["TypeScript"] });
const vector = (n = EMBEDDING_DIMENSIONS) => Array.from({ length: n }, (_, i) => i / n);

type Step = string | number[][] | FailureKind | Error;

/** A provider that plays back a script: each call takes the next step. A FailureKind step throws it. */
function scripted(...steps: Step[]) {
  const calls: { model: string }[] = [];
  const next = (model: string) => {
    calls.push({ model });
    const step = steps.length > 1 ? steps.shift() : steps[0];
    if (step instanceof Error) throw step;
    if (typeof step === "string" && /^(transient|auth|bad_request|model_not_found)$/.test(step)) {
      throw new ProviderError(step as FailureKind);
    }
    return step;
  };
  const provider: Provider = {
    chat: async ({ model }) => next(model) as string,
    embed: async ({ model }) => next(model) as number[][],
  };
  return { provider, calls };
}

const idle = scripted(GOOD);
function setup(
  config: Partial<AiConfig>,
  ollama: ReturnType<typeof scripted> = idle,
  byok: ReturnType<typeof scripted> = idle,
) {
  const sleeps: number[] = [];
  let time = 1_000_000;
  const client = new AIClient({
    config: { ...CONFIG, ...config },
    providers: { ollama: ollama.provider, byok: byok.provider },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: () => time,
  });
  return { client, sleeps, advance: (ms: number) => (time += ms) };
}
const extract = (client: AIClient) =>
  client.generate("skillExtraction", { system: "s", user: "u", schema, promptVersion: "v1" });

describe("mode and configuration", () => {
  it("does nothing in mode none, and calls no provider", async () => {
    const ollama = scripted(GOOD);
    const byok = scripted(GOOD);
    const { client } = setup({ mode: "none" }, ollama, byok);
    await expect(extract(client)).rejects.toMatchObject({ kind: "disabled", retryable: false });
    await expect(client.embed("embedJob", ["a"])).rejects.toMatchObject({ kind: "disabled" });
    expect(ollama.calls.length + byok.calls.length).toBe(0);
  });

  it("never uses a cloud provider in mode ollama, even one that is set up", async () => {
    const ollama = scripted("transient");
    const byok = scripted(GOOD);
    const { client } = setup({ mode: "ollama" }, ollama, byok);
    await expect(extract(client)).rejects.toMatchObject({ kind: "unavailable", retryable: true });
    expect(byok.calls).toHaveLength(0);
  });

  it("uses Ollama first in mode byok, and the cloud provider only when Ollama fails", async () => {
    const ollama = scripted(GOOD);
    const byok = scripted(GOOD);
    const first = await extract(setup({}, ollama, byok).client);
    expect(first).toMatchObject({
      provider: "ollama",
      model: "local-x",
      value: { skills: ["TypeScript"] },
    });
    expect(byok.calls).toHaveLength(0);

    const down = scripted("model_not_found");
    const next = await extract(setup({}, down, byok).client);
    expect(next).toMatchObject({ provider: "byok", model: "cloud-x" });
  });

  it("skips a cloud provider that is not fully set up, without a warning or a failure", async () => {
    for (const missing of [
      { byokApiKey: undefined },
      { byokBaseUrl: undefined },
      { byokModel: undefined },
    ]) {
      const ollama = scripted("model_not_found");
      const byok = scripted(GOOD);
      await expect(extract(setup(missing, ollama, byok).client)).rejects.toMatchObject({
        kind: "model_unavailable",
      });
      expect(byok.calls).toHaveLength(0);
    }
  });

  it("embeds with the embedding model on every provider, and needs no generative model for it", async () => {
    const ollama = scripted("transient");
    const byok = scripted([vector()]);
    const { client } = setup({ byokModel: undefined }, ollama, byok);
    const result = await client.embed("embedJob", ["a"]);
    expect(result).toMatchObject({ provider: "byok", model: "embed-x" });
    expect(ollama.calls.at(-1)?.model).toBe("embed-x");
    expect(byok.calls[0]?.model).toBe("embed-x");
  });
});

describe("a reply wrapped in a code fence", () => {
  const read = (reply: string) =>
    setup({ mode: "ollama" }, scripted(reply)).client.generate("skillExtraction", {
      system: "s",
      user: "u",
      schema,
      promptVersion: "v1",
    });

  it.each([
    `\`\`\`json\n${GOOD}\n\`\`\``,
    `\`\`\`\n${GOOD}\n\`\`\``,
    `\`\`\`JSON${GOOD}\`\`\``,
    `  \n\`\`\`json \n\u00a0${GOOD}\n\n\`\`\`  \n`,
  ])("is read: %j", async (reply) => {
    expect((await read(reply)).value).toEqual({ skills: ["TypeScript"] });
  });

  it.each([
    `\`\`\`javascript\n${GOOD}\n\`\`\``,
    `Here you are: \`\`\`json\n${GOOD}\n\`\`\``,
    `\`\`\`json\n${GOOD}`,
    "```",
    "``````",
  ])("is refused: %j", async (reply) => {
    await expect(read(reply)).rejects.toMatchObject({ kind: "invalid_output" });
  });

  it("is read in no time even when made to be slow", async () => {
    const from = Date.now();
    await expect(read(`\`\`\`${" ".repeat(4000)}x`)).rejects.toMatchObject({
      kind: "invalid_output",
    });
    expect(Date.now() - from).toBeLessThan(1500);
  });
});

describe("the personal-data guard", () => {
  const ELSEWHERE = { mode: "ollama", ollamaBaseUrl: "https://models.example/v1" } as const;
  const parse = (client: AIClient) =>
    client.generate("resumeParse", { system: "s", user: "u", schema, promptVersion: "v1" });

  it("waits, and says why, when Ollama is on another computer and consent is off", async () => {
    const ollama = scripted(GOOD);
    const { client } = setup(ELSEWHERE, ollama);
    const error = await parse(client).catch((e) => e);
    expect(error).toMatchObject({ kind: "consent_needed", retryable: true });
    expect(error.message).toContain("consent");
    expect(error.warnings).toEqual([expect.stringContaining("another computer")]);
    await expect(client.embed("embedProfile", ["resume"])).rejects.toMatchObject({
      kind: "consent_needed",
    });
    expect(ollama.calls).toHaveLength(0);
  });

  it("sends there once allowed, and job text without being asked", async () => {
    const ollama = scripted(GOOD);
    await parse(setup({ ...ELSEWHERE, allowCloudPii: true }, ollama).client);
    await setup(ELSEWHERE, ollama).client.generate("skillExtraction", {
      system: "s",
      user: "u",
      schema,
      promptVersion: "v1",
    });
    expect(ollama.calls).toHaveLength(2);
  });

  it("uses neither provider for a resume when both are elsewhere and consent is off", async () => {
    const ollama = scripted(GOOD);
    const byok = scripted(GOOD);
    const { client } = setup({ ...ELSEWHERE, mode: "byok" }, ollama, byok);
    await expect(parse(client)).rejects.toMatchObject({ kind: "consent_needed" });
    expect([...ollama.calls, ...byok.calls]).toHaveLength(0);
  });

  it("keeps a personal-data task off a cloud provider unless allowed, and says so", async () => {
    const ollama = scripted("transient");
    const byok = scripted([vector()]);
    const blocked = setup({ allowCloudPii: false }, ollama, byok);
    const error = await blocked.client.embed("embedProfile", ["resume"]).catch((e) => e);
    expect(error).toBeInstanceOf(AiError);
    expect(error.kind).toBe("unavailable");
    expect(error.warnings).toEqual([expect.stringContaining("not allowed in Settings")]);
    expect(byok.calls).toHaveLength(0);

    const allowed = setup({ allowCloudPii: true }, ollama, byok);
    expect(await allowed.client.embed("embedProfile", ["resume"])).toMatchObject({
      provider: "byok",
    });
  });

  it("applies to resume parsing too, and not to tasks without personal data", async () => {
    const ollama = scripted("transient");
    const byok = scripted(GOOD);
    const { client } = setup({}, ollama, byok);
    await expect(
      client.generate("resumeParse", { system: "s", user: "u", schema, promptVersion: "v1" }),
    ).rejects.toMatchObject({ kind: "unavailable" });
    expect(byok.calls).toHaveLength(0);
    expect((await extract(client)).provider).toBe("byok"); // a job description is not personal data
  });

  it("adds no warning when nothing was held back", async () => {
    expect((await extract(setup({}).client)).warnings).toEqual([]);
  });
});

describe("retries and fallback", () => {
  it("retries a transient failure with a growing pause, then succeeds", async () => {
    const ollama = scripted("transient", "transient", GOOD);
    const { client, sleeps } = setup({}, ollama);
    expect((await extract(client)).provider).toBe("ollama");
    expect(ollama.calls).toHaveLength(3);
    expect(sleeps).toEqual([500, 1000]);
  });

  it("falls back after the retries are used up", async () => {
    const ollama = scripted("transient");
    const { client } = setup({}, ollama);
    expect((await extract(client)).provider).toBe("byok");
    expect(ollama.calls).toHaveLength(3); // the first try and two retries
  });

  it("falls back on a rejected key, with a warning that names no key", async () => {
    const ollama = scripted("auth");
    const result = await extract(setup({}, ollama).client);
    expect(result.provider).toBe("byok");
    expect(result.warnings).toEqual(["The ollama provider rejected its credentials."]);
    expect(ollama.calls).toHaveLength(1); // not retried
  });

  it("does not fall back on a bad request, because the next provider would fail the same way", async () => {
    const ollama = scripted("bad_request");
    const byok = scripted(GOOD);
    await expect(extract(setup({}, ollama, byok).client)).rejects.toMatchObject({
      kind: "rejected",
      retryable: false,
    });
    expect(byok.calls).toHaveLength(0);
    expect(ollama.calls).toHaveLength(1);
  });

  it("treats a missing model as permanent for that provider: no retry, then the next provider", async () => {
    const ollama = scripted("model_not_found");
    const { client } = setup({}, ollama);
    expect((await extract(client)).provider).toBe("byok");
    expect(ollama.calls).toHaveLength(1);
  });

  it("reports when no provider serves the model, as permanent", async () => {
    const error = await extract(
      setup({}, scripted("model_not_found"), scripted("model_not_found")).client,
    ).catch((e) => e);
    expect(error).toMatchObject({ kind: "model_unavailable", retryable: false });
  });

  it("reports a rejected key everywhere as an auth problem, with a warning per provider", async () => {
    const error = await extract(setup({}, scripted("auth"), scripted("auth")).client).catch(
      (e) => e,
    );
    expect(error).toMatchObject({ kind: "auth", retryable: false });
    expect(error.warnings).toHaveLength(2);
  });

  it("says unavailable, so the task is retried later, when any provider was merely down", async () => {
    const error = await extract(setup({}, scripted("transient"), scripted("auth")).client).catch(
      (e) => e,
    );
    expect(error).toMatchObject({ kind: "unavailable", retryable: true });
    expect(error.warnings).toEqual(["The byok provider rejected its credentials."]);
  });

  it("lets a bug through instead of hiding it as a provider failure", async () => {
    const boom = new TypeError("boom");
    await expect(extract(setup({}, scripted(boom)).client)).rejects.toBe(boom);
  });
});

describe("structured output", () => {
  it("accepts JSON wrapped in a code fence", async () => {
    const result = await extract(setup({}, scripted(`\`\`\`json\n${GOOD}\n\`\`\``)).client);
    expect(result.value).toEqual({ skills: ["TypeScript"] });
  });

  it("carries the prompt version into the result", async () => {
    expect((await extract(setup({}).client)).promptVersion).toBe("v1");
  });

  it("retries bad output once on the same provider", async () => {
    const ollama = scripted("not json at all", GOOD);
    const { client } = setup({}, ollama);
    expect((await extract(client)).provider).toBe("ollama");
    expect(ollama.calls).toHaveLength(2);
  });

  it("moves to the next provider after bad output twice", async () => {
    const ollama = scripted(JSON.stringify({ skills: "wrong shape" }));
    const result = await extract(setup({}, ollama).client);
    expect(result.provider).toBe("byok");
    expect(ollama.calls).toHaveLength(2);
  });

  it("is a handled failure, never a crash, when every provider keeps replying badly", async () => {
    const error = await extract(setup({}, scripted("{"), scripted("")).client).catch((e) => e);
    expect(error).toBeInstanceOf(AiError);
    expect(error).toMatchObject({ kind: "invalid_output", retryable: false });
  });
});

describe("embeddings", () => {
  it("returns one vector per text, with provenance", async () => {
    const result = await setup({}, scripted([vector(), vector()])).client.embed("embedJob", [
      "a",
      "b",
    ]);
    expect(result).toMatchObject({ provider: "ollama", model: "embed-x" });
    expect(result.vectors).toHaveLength(2);
  });

  it("uses the model it is told to, which is how the pinned model beats the configured one", async () => {
    const ollama = scripted([vector()]);
    await setup({}, ollama).client.embed("embedJob", ["a"], { model: "pinned-model" });
    expect(ollama.calls[0]?.model).toBe("pinned-model");
    const byok = scripted([vector()]);
    const result = await setup({}, scripted("transient"), byok).client.embed("embedJob", ["a"], {
      model: "pinned-model",
    });
    expect(result).toMatchObject({ provider: "byok", model: "pinned-model" });
    expect(byok.calls[0]?.model).toBe("pinned-model");
  });

  it("rejects a vector of the wrong size, and does not try another provider", async () => {
    const byok = scripted([vector()]);
    const error = await setup({}, scripted([vector(512)]), byok)
      .client.embed("embedJob", ["a"])
      .catch((e) => e);
    expect(error).toMatchObject({ kind: "wrong_dimensions", retryable: false });
    expect(byok.calls).toHaveLength(0);
  });

  it("rejects a reply with the wrong number of vectors, or a non-number in one", async () => {
    for (const reply of [
      [vector()],
      [vector(), vector(), vector()],
      [[...vector().slice(1), Number.NaN]],
    ]) {
      await expect(
        setup({}, scripted(reply)).client.embed("embedJob", ["a", "b"]),
      ).rejects.toMatchObject({
        kind: "wrong_dimensions",
      });
    }
  });
});

describe("circuit breaker", () => {
  it("leaves a provider alone for a minute after three failures in a row, then tries it again", async () => {
    const ollama = scripted("transient");
    const byok = scripted(GOOD);
    const { client, advance } = setup({}, ollama, byok);

    for (let i = 0; i < 3; i++) await extract(client); // each: Ollama fails, byok answers
    expect(ollama.calls).toHaveLength(9); // 3 tasks x (1 try + 2 retries)

    await extract(client);
    expect(ollama.calls).toHaveLength(9); // skipped: it did not add its timeouts again

    advance(60_001);
    await extract(client);
    expect(ollama.calls).toHaveLength(12); // given another chance
  });

  it("starts counting again after a success", async () => {
    // Three transient steps, one good answer, then transient for ever.
    const ollama = scripted("transient", "transient", "transient", GOOD, "transient");
    const { client } = setup({}, ollama);
    await extract(client); // fails after 3 calls: one failure counted
    await extract(client); // succeeds on its first call: the count goes back to zero
    await extract(client); // fails (3 calls)
    await extract(client); // fails (3 calls): two failures since the success, so still not resting
    expect(ollama.calls).toHaveLength(10);
    await extract(client); // without the reset this would be the third failure and Ollama would be skipped
    expect(ollama.calls).toHaveLength(13);
  });

  it("says unavailable when every usable provider is resting", async () => {
    const { client } = setup({ mode: "ollama" }, scripted("transient"));
    for (let i = 0; i < 3; i++) await extract(client).catch(() => {});
    const error = await extract(client).catch((e) => e);
    expect(error).toMatchObject({ kind: "unavailable", retryable: true });
  });
});

describe("what the errors say", () => {
  it("never contains the API key or a URL", async () => {
    const errors = [
      await extract(setup({}, scripted("auth"), scripted("auth")).client).catch((e) => e),
      await extract(setup({}, scripted("transient"), scripted("model_not_found")).client).catch(
        (e) => e,
      ),
      await extract(setup({ mode: "none" }).client).catch((e) => e),
    ];
    const text = JSON.stringify(errors.map((e) => [e.message, e.warnings]));
    expect(text).not.toContain("sk-SECRET-KEY");
    expect(text).not.toMatch(/https?:\/\//);
  });
});

it("builds on setTimeout when no sleep is given", async () => {
  vi.useFakeTimers();
  try {
    const ollama = scripted("transient", GOOD);
    const client = new AIClient({
      config: CONFIG,
      providers: { ollama: ollama.provider, byok: idle.provider },
    });
    const pending = extract(client);
    await vi.advanceTimersByTimeAsync(500);
    expect((await pending).provider).toBe("ollama");
  } finally {
    vi.useRealTimers();
  }
});

describe("which provider reads text first (mode byok)", () => {
  const resume = (client: AIClient) =>
    client.generate("resumeParse", { system: "s", user: "u", schema, promptVersion: "v1" });

  it("starts with your provider when Settings says so, and never wakes Ollama", async () => {
    const ollama = scripted(GOOD);
    const byok = scripted(GOOD);
    const result = await extract(setup({ textProvider: "byok" }, ollama, byok).client);
    expect(result).toMatchObject({ provider: "byok", model: "cloud-x" });
    expect(ollama.calls).toHaveLength(0);
  });

  it("starts with Ollama when Settings says so", async () => {
    const ollama = scripted(GOOD);
    const byok = scripted(GOOD);
    const result = await extract(setup({ textProvider: "ollama" }, ollama, byok).client);
    expect(result).toMatchObject({ provider: "ollama", model: "local-x" });
    expect(byok.calls).toHaveLength(0);
  });

  it("falls back to Ollama when your provider keeps failing, in either order", async () => {
    const byok = scripted("transient");
    const ollama = scripted(GOOD);
    const result = await extract(setup({ textProvider: "byok" }, ollama, byok).client);
    expect(result).toMatchObject({ provider: "ollama", model: "local-x" });
    expect(byok.calls).toHaveLength(3); // the first try and two retries
  });

  it("falls back to Ollama when your provider lacks the model or rejects the key", async () => {
    for (const failure of ["model_not_found", "auth"] as const) {
      const result = await extract(
        setup({ textProvider: "byok" }, scripted(GOOD), scripted(failure)).client,
      );
      expect(result.provider).toBe("ollama");
    }
  });

  it("does not hide a refused request behind the other provider", async () => {
    const ollama = scripted(GOOD);
    await expect(
      extract(setup({ textProvider: "byok" }, ollama, scripted("bad_request")).client),
    ).rejects.toMatchObject({ kind: "rejected" });
    expect(ollama.calls).toHaveLength(0);
  });

  it("uses only Ollama when your provider is not fully set up, with no warning", async () => {
    for (const missing of [
      { byokApiKey: undefined },
      { byokBaseUrl: undefined },
      { byokModel: undefined },
    ]) {
      const ollama = scripted(GOOD);
      const byok = scripted(GOOD);
      const result = await extract(
        setup({ textProvider: "byok", ...missing }, ollama, byok).client,
      );
      expect(result).toMatchObject({ provider: "ollama", warnings: [] });
      expect(byok.calls).toHaveLength(0);
    }
  });

  it("still keeps a resume off your provider without consent: Ollama reads it, and it says why", async () => {
    const ollama = scripted(GOOD);
    const byok = scripted(GOOD);
    const result = await resume(setup({ textProvider: "byok" }, ollama, byok).client);
    expect(result.provider).toBe("ollama");
    expect(result.warnings).toEqual([expect.stringContaining("not allowed in Settings")]);
    expect(byok.calls).toHaveLength(0);
  });

  it("sends a resume to your provider first only with consent", async () => {
    const ollama = scripted(GOOD);
    const byok = scripted(GOOD);
    const client = setup({ textProvider: "byok", allowCloudPii: true }, ollama, byok).client;
    expect((await resume(client)).provider).toBe("byok");
    expect(ollama.calls).toHaveLength(0);
  });

  it("leaves a resume unread, not sent, when consent is off and Ollama is down", async () => {
    const byok = scripted(GOOD);
    await expect(
      resume(setup({ textProvider: "byok" }, scripted("transient"), byok).client),
    ).rejects.toMatchObject({ kind: "unavailable", retryable: true });
    expect(byok.calls).toHaveLength(0);
  });

  it("leaves matching alone: embeddings still start with Ollama's pinned model", async () => {
    const ollama = scripted([vector()]);
    const byok = scripted([vector()]);
    const result = await setup({ textProvider: "byok" }, ollama, byok).client.embed("embedJob", [
      "a",
    ]);
    expect(result).toMatchObject({ provider: "ollama", model: "embed-x" });
    expect(byok.calls).toHaveLength(0);
  });

  it("ignores the setting in mode ollama", async () => {
    const ollama = scripted(GOOD);
    const byok = scripted(GOOD);
    const result = await extract(
      setup({ mode: "ollama", textProvider: "byok" }, ollama, byok).client,
    );
    expect(result.provider).toBe("ollama");
    expect(byok.calls).toHaveLength(0);
  });
});
